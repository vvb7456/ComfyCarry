import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { VERSION as PI_RUNTIME_VERSION } from "@earendil-works/pi-coding-agent";
import { CatalogService, getDefaultThinkingLevel } from "./catalog.js";
import { resolveEffectiveThinkingLevel } from "./thinking.js";
import {
  bootstrapConfigFromFlask,
  loadRuntimeEnv,
  normalizeAgentConfig,
  type RuntimeEnv,
} from "./config.js";
import { readUserAgentsMd, writeUserAgentsMd } from "./agents-md.js";
import { clipLogText, getAgentLogger, initLogging } from "./logger.js";
import { getPromptsInfo, isManagedCloudEnvironment } from "./prompts.js";
import { RunManager } from "./run-manager.js";
import { SessionStore } from "./session-store.js";
import { getToolsMetadata, isToolEnabledForMode } from "./tools/metadata.js";
import type {
  AgentDefaultThinking,
  AgentMode,
  AgentThinkingLevel,
  CustomEndpointApi,
  FetchCustomModelsRequest,
  NavigateTreeAction,
  SubmitMessageBody,
} from "./types.js";

declare const __PI_VERSION__: string | undefined;

const PI_VERSION =
  typeof __PI_VERSION__ === "string" && __PI_VERSION__
    ? __PI_VERSION__
    : PI_RUNTIME_VERSION && PI_RUNTIME_VERSION !== "0.0.0"
      ? PI_RUNTIME_VERSION
      : "unknown";

const MAX_BODY_BYTES = 25 * 1024 * 1024; // Allow multi-image base64 payloads

const serverLog = getAgentLogger("server");
const httpLog = getAgentLogger("http");

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) {
    if (!res.writableEnded && !res.destroyed) res.end();
    return;
  }
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error("Request body too large"), { statusCode: 413 });
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { statusCode: 400 });
  }
}

function verifyInternalToken(req: IncomingMessage, expectedToken: string): boolean {
  if (!expectedToken) return true;
  const headerVal = req.headers["x-agent-internal-token"];
  const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal || "";
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function matchPath(pathname: string, pattern: RegExp): string[] | null {
  const m = pattern.exec(pathname);
  if (!m) return null;
  return m.slice(1).map((s) => decodeURIComponent(s));
}

export async function startAgentServer(customEnv?: Partial<RuntimeEnv>) {
  initLogging();
  const env: RuntimeEnv = { ...loadRuntimeEnv(), ...customEnv };
  const catalog = new CatalogService(env);
  await catalog.init();

  const store = new SessionStore(env);
  store.init();

  const managedCloud = isManagedCloudEnvironment();
  const runManager = new RunManager(env, catalog, store, managedCloud);
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const bootstrapAbort = new AbortController();

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || "GET").toUpperCase();
      const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = url.pathname.replace(/\/+$/, "") || "/";

      // Health endpoint does not require internal token
      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          running: true,
          started_at: startedAt,
          uptime_ms: Math.max(0, Date.now() - startedAtMs),
          sessions_count: store.getSessionCount(),
          active_runs: runManager.getActiveRunCount(),
          pi_version: PI_VERSION,
          node_version: process.version,
          configured_providers: catalog.getConfiguredProviderCount(),
        });
        return;
      }

      if (!verifyInternalToken(req, env.internalToken)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized internal token" });
        return;
      }

      // === Config hot-reload ===
      if (method === "POST" && pathname === "/internal/config/reload") {
        const body = await readJsonBody<Record<string, unknown>>(req);
        const rawCfg =
          body && typeof body === "object" && "config" in body && body.config && typeof body.config === "object"
            ? body.config
            : body;
        // Abort startup bootstrap before awaiting applyConfig so an in-flight bootstrap cannot enqueue stale config behind reload.
        bootstrapAbort.abort();
        await catalog.applyConfig(normalizeAgentConfig(rawCfg));
        runManager.refreshActiveSessionsConfig();
        serverLog.info`config reloaded providers=${catalog.getConfiguredProviderCount()}`;
        sendJson(res, 200, { ok: true });
        return;
      }

      // === System prompts metadata (read-only built-in preview) ===
      if (method === "GET" && pathname === "/prompts") {
        const cfg = catalog.getConfig();
        const info = getPromptsInfo(env.bundleDir, env.dataDir, env.workspaceRoot, managedCloud, {
          native: isToolEnabledForMode("read_skill", "native", cfg),
          bash: isToolEnabledForMode("read_skill", "bash", cfg),
        });
        sendJson(res, 200, { ok: true, ...info });
        return;
      }

      // === User AGENTS.md (persistent workspace/user instructions) ===
      if (method === "GET" && pathname === "/agents-md") {
        const info = readUserAgentsMd(env.dataDir, env.workspaceRoot);
        sendJson(res, 200, { ok: true, ...info });
        return;
      }

      if (method === "PUT" && pathname === "/agents-md") {
        const body = await readJsonBody<{ content?: unknown }>(req);
        if (typeof body.content !== "string") {
          sendJson(res, 400, { ok: false, error: "content must be a string" });
          return;
        }
        const saved = writeUserAgentsMd(env.dataDir, body.content, env.workspaceRoot);
        if (!saved.ok) {
          sendJson(res, saved.status, { ok: false, error: saved.error });
          return;
        }
        runManager.refreshActiveSessionsConfig();
        sendJson(res, 200, { ok: true, ...saved.info });
        return;
      }

      // === Tools metadata & per-mode toggle states ===
      if (method === "GET" && pathname === "/tools") {
        sendJson(res, 200, { ok: true, tools: getToolsMetadata(catalog.getConfig()) });
        return;
      }

      // === Models catalog ===
      if (method === "GET" && pathname === "/models") {
        const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
        const includeNoTools =
          url.searchParams.get("include_no_tools") === "1" ||
          url.searchParams.get("include_no_tools") === "true";
        if (refresh) {
          await catalog.refreshFromModelsDev();
        }
        sendJson(res, 200, catalog.getCatalog({ includeNoTools }));
        return;
      }

      // === Fetch models from custom endpoint ===
      if (method === "POST" && pathname === "/custom-models/fetch") {
        const body = await readJsonBody<FetchCustomModelsRequest>(req);
        const result = await catalog.fetchCustomModels(body);
        if (!result.ok) {
          sendJson(res, result.status, {
            ok: false,
            error: result.error,
            ...(result.error_key ? { error_key: result.error_key } : {}),
          });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      // === Model connectivity test ===
      if (method === "POST" && pathname === "/test") {
        const body = await readJsonBody<{
          provider?: string;
          model?: string;
          api_key?: string;
          base_url?: string;
          service_account_json?: string;
          extra?: Record<string, string>;
          api?: CustomEndpointApi;
          custom_endpoint?: Record<string, unknown>;
        }>(req);
        const result = await catalog.testConnection(body);
        const { status: testStatus, ...publicResult } = result;
        sendJson(res, result.ok ? 200 : (testStatus ?? 502), publicResult);
        return;
      }

      // === Sessions list / create ===
      if (method === "GET" && pathname === "/sessions") {
        const sessions = store.listSessions((id) => runManager.getSessionStatus(id));
        sendJson(res, 200, { sessions });
        return;
      }

      if (method === "POST" && pathname === "/sessions") {
        const body = await readJsonBody<{
          title?: string;
          mode?: AgentMode;
          provider?: string;
          model?: string;
          thinking?: AgentDefaultThinking;
        }>(req);
        const resolvedModel = catalog.resolveDefaultModelMeta(body.provider, body.model);
        const { meta } = store.createSession(catalog.getConfig(), body, resolvedModel);
        const detail = runManager.getSessionDetail(meta.id);
        sendJson(res, 201, { ok: true, session: detail || meta });
        return;
      }

      // === Session detail / update / delete ===
      const sessionMatch = matchPath(pathname, /^\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        const [sessionId] = sessionMatch;
        if (method === "GET") {
          const connId = (url.searchParams.get("conn_id") || "").trim() || undefined;
          const detail = runManager.getSessionDetail(sessionId, connId);
          if (!detail) {
            sendJson(res, 404, { ok: false, error: "会话不存在" });
            return;
          }
          sendJson(res, 200, { ok: true, session: detail });
          return;
        }
        if (method === "PATCH") {
          const body = await readJsonBody<{
            title?: string;
            mode?: AgentMode;
            provider?: string;
            model?: string;
            thinking?: AgentDefaultThinking;
          }>(req);
          const existing = store.getMeta(sessionId);
          if (!existing) {
            sendJson(res, 404, { ok: false, error: "会话不存在" });
            return;
          }
          const { thinking: rawThinking, ...restBody } = body;
          const nextProvider =
            typeof restBody.provider === "string" ? restBody.provider.trim() : existing.provider;
          const nextModel =
            typeof restBody.model === "string" ? restBody.model.trim() : existing.model;
          const modelChanged =
            (restBody.provider !== undefined && nextProvider !== existing.provider) ||
            (restBody.model !== undefined && nextModel !== existing.model);

          let resolvedThinking: AgentThinkingLevel | undefined;
          if (rawThinking !== undefined || modelChanged) {
            const targetModel = catalog.resolveDefaultModelMeta(nextProvider, nextModel);
            if (rawThinking === "" || rawThinking === "auto") {
              resolvedThinking = getDefaultThinkingLevel(targetModel);
            } else {
              resolvedThinking = resolveEffectiveThinkingLevel({
                requested: rawThinking,
                configDefault: catalog.getConfig().default_thinking,
                model: targetModel,
              });
            }
          }
          const hasCustomTitle = typeof restBody.title === "string" && restBody.title.trim().length > 0;
          const updated = store.updateMeta(sessionId, {
            ...restBody,
            ...(hasCustomTitle ? { title_customized: true } : {}),
            ...(resolvedThinking !== undefined ? { thinking: resolvedThinking } : {}),
          });
          if (!updated) {
            sendJson(res, 404, { ok: false, error: "会话不存在" });
            return;
          }
          if (hasCustomTitle) {
            runManager.cancelTitleGeneration(sessionId);
            runManager.appendSessionInfo(sessionId, updated.title);
          }
          sendJson(res, 200, { ok: true, session: runManager.getSessionDetail(sessionId) || updated });
          return;
        }
        if (method === "DELETE") {
          await runManager.disposeSession(sessionId);
          const removed = store.deleteSession(sessionId);
          if (!removed) {
            sendJson(res, 404, { ok: false, error: "会话不存在" });
            return;
          }
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // === Session tree ===
      const treeMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/tree$/);
      if (treeMatch && method === "GET") {
        const [sessionId] = treeMatch;
        const tree = runManager.getSessionTree(sessionId);
        if (!tree) {
          sendJson(res, 404, { ok: false, error: "会话不存在" });
          return;
        }
        sendJson(res, 200, tree);
        return;
      }

      // === Session tree navigation ===
      const navMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/navigate$/);
      if (navMatch && method === "POST") {
        const [sessionId] = navMatch;
        const body = await readJsonBody<{
          target_id?: string;
          abort_running?: boolean;
          action?: NavigateTreeAction;
        }>(req);
        if (!body.target_id) {
          sendJson(res, 400, { ok: false, error: "缺少 target_id" });
          return;
        }
        const action: NavigateTreeAction = body.action === "edit_user" ? "edit_user" : "switch_branch";
        const navRes = await runManager.navigateTree(
          sessionId,
          body.target_id,
          body.abort_running !== false,
          action
        );
        if (!navRes.ok) {
          sendJson(res, navRes.status, {
            ok: false,
            ...(navRes.code ? { code: navRes.code } : {}),
            error: navRes.error,
          });
          return;
        }
        sendJson(res, 200, navRes);
        return;
      }

      // === Manual context compaction (async) ===
      const compactMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/compact$/);
      if (compactMatch && method === "POST") {
        const [sessionId] = compactMatch;
        const body = await readJsonBody<{ custom_instructions?: string }>(req);
        const compactRes = await runManager.compactSession(sessionId, body.custom_instructions);
        if (!compactRes.ok) {
          sendJson(res, compactRes.status, {
            ok: false,
            ...(compactRes.code ? { code: compactRes.code } : {}),
            error: compactRes.error,
          });
          return;
        }
        sendJson(res, compactRes.status, {
          ok: true,
          session_id: compactRes.session_id,
          status: compactRes.session_status,
        });
        return;
      }

      // === Clear steering / follow-up queue ===
      const queueClearMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/queue$/);
      if (queueClearMatch && method === "DELETE") {
        const [sessionId] = queueClearMatch;
        const clearRes = runManager.clearQueue(sessionId);
        if (!clearRes.ok) {
          sendJson(res, clearRes.status, { ok: false, error: clearRes.error });
          return;
        }
        sendJson(res, 200, { ok: true, queued: clearRes.queued });
        return;
      }

      // === Remove or promote a single queued item ===
      const queueRemoveMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/queue\/([^/]+)$/);
      if (queueRemoveMatch && method === "DELETE") {
        const [sessionId, itemId] = queueRemoveMatch;
        const removeRes = await runManager.removeQueueItem(sessionId, itemId);
        if (!removeRes.ok) {
          sendJson(res, removeRes.status, { ok: false, error: removeRes.error });
          return;
        }
        sendJson(res, 200, { ok: true, removed: removeRes.removed, queued: removeRes.queued });
        return;
      }

      const queuePromoteMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/queue\/([^/]+)\/promote$/);
      if (queuePromoteMatch && method === "POST") {
        const [sessionId, itemId] = queuePromoteMatch;
        const promoteRes = await runManager.promoteQueueItem(sessionId, itemId);
        if (!promoteRes.ok) {
          sendJson(res, promoteRes.status, { ok: false, error: promoteRes.error });
          return;
        }
        sendJson(res, 200, { ok: true, queued: promoteRes.queued });
        return;
      }

      // === Background tasks for a session ===
      const sessionTasksMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/tasks$/);
      if (sessionTasksMatch && method === "GET") {
        const [sessionId] = sessionTasksMatch;
        const statusParam = (url.searchParams.get("status") || "").trim().toLowerCase();
        const tasks = runManager.listSessionTasks(sessionId, {
          runningOnly: statusParam === "running",
        });
        sendJson(res, 200, { ok: true, tasks });
        return;
      }

      // === Live status of a single background task ===
      const taskStatusMatch = matchPath(pathname, /^\/tasks\/([^/]+)$/);
      if (taskStatusMatch && method === "GET") {
        const [taskId] = taskStatusMatch;
        const task = await runManager.getTaskLiveStatus(taskId);
        if (!task) {
          sendJson(res, 404, { ok: false, error: "后台任务不存在" });
          return;
        }
        sendJson(res, 200, { ok: true, task });
        return;
      }

      // === Cancel a running background task ===
      const taskCancelMatch = matchPath(pathname, /^\/tasks\/([^/]+)\/cancel$/);
      if (taskCancelMatch && method === "POST") {
        const [taskId] = taskCancelMatch;
        const cancelRes = await runManager.cancelBackgroundTask(taskId);
        if (!cancelRes.ok) {
          sendJson(res, cancelRes.status || 502, { ok: false, error: cancelRes.error || "取消后台任务失败" });
          return;
        }
        sendJson(res, 200, { ok: true, task: cancelRes.task });
        return;
      }

      // === Unified persistent SSE event stream ===
      if (pathname === "/events" && method === "GET") {
        runManager.subscribeEventsStream(res);
        return;
      }

      // === Unified submit message (start run / queue steer or followUp / retry) ===
      const messagesMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/messages$/);
      if (messagesMatch && method === "POST") {
        const [sessionId] = messagesMatch;
        const body = await readJsonBody<SubmitMessageBody>(req);
        const submitRes = await runManager.submitMessage(sessionId, body);
        if (!submitRes.ok) {
          sendJson(res, submitRes.status, {
            ok: false,
            ...(submitRes.code ? { code: submitRes.code } : {}),
            error: submitRes.error || "提交消息失败",
          });
          return;
        }
        sendJson(res, submitRes.status, {
          ok: true,
          status: submitRes.result_status,
          ...(submitRes.behavior ? { behavior: submitRes.behavior } : {}),
          ...(submitRes.run_id ? { run_id: submitRes.run_id } : {}),
          session_id: submitRes.session_id || sessionId,
          ...(submitRes.queued ? { queued: submitRes.queued } : {}),
        });
        return;
      }

      // === Attach active session ownership onto the unified SSE connection ===
      const attachMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/attach$/);
      if (attachMatch && method === "POST") {
        const [sessionId] = attachMatch;
        const body = await readJsonBody<{ conn_id?: string; after_seq?: number; takeover?: boolean }>(req);
        const afterSeq = Math.max(0, Number(body.after_seq || 0) || 0);
        const attachRes = runManager.attachSession(
          sessionId,
          body.conn_id || "",
          afterSeq,
          Boolean(body.takeover)
        );
        if (!attachRes.ok) {
          sendJson(res, attachRes.status, {
            ok: false,
            ...(attachRes.code ? { code: attachRes.code } : {}),
            error: attachRes.error || "认领会话失败",
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          status: attachRes.session_status,
          attached: Boolean(attachRes.attached),
          ...(attachRes.run_id ? { run_id: attachRes.run_id } : {}),
          last_seq: attachRes.last_seq ?? 0,
          ...(attachRes.resync_required ? { resync_required: true } : {}),
        });
        return;
      }

      // === Abort run / compaction ===
      const abortMatch = matchPath(pathname, /^\/sessions\/([^/]+)\/abort$/);
      if (abortMatch && method === "POST") {
        const [sessionId] = abortMatch;
        const abortRes = await runManager.abort(sessionId);
        if (!abortRes.ok) {
          sendJson(res, abortRes.status, { ok: false, error: abortRes.error || "停止失败" });
          return;
        }
        sendJson(res, 200, { ok: true, aborted: abortRes.aborted });
        return;
      }

      // === Frontend UI tool result callback ===
      const toolResultMatch = matchPath(pathname, /^\/tool-results\/([^/]+)$/);
      if (toolResultMatch && method === "POST") {
        const [callId] = toolResultMatch;
        const body = await readJsonBody<{
          ok?: boolean;
          result?: unknown;
          error?: string;
        }>(req);
        const resObj = runManager.submitToolResult(callId, body);
        const { status: resStatus, ...resBody } = resObj;
        sendJson(res, resStatus, resBody);
        return;
      }

      // === Confirmation decision callback ===
      const confirmMatch = matchPath(pathname, /^\/confirmations\/([^/]+)$/);
      if (confirmMatch && method === "POST") {
        const [callId] = confirmMatch;
        const body = await readJsonBody<{
          decision?: "allow" | "allow_always" | "deny";
          reason?: string;
        }>(req);
        const resObj = runManager.submitConfirmation(callId, body);
        const { status: resStatus, ...resBody } = resObj;
        sendJson(res, resStatus, resBody);
        return;
      }

      // === User question answer callback ===
      const questionMatch = matchPath(pathname, /^\/questions\/([^/]+)$/);
      if (questionMatch && method === "POST") {
        const [callId] = questionMatch;
        const body = await readJsonBody<{
          selected?: string[];
          custom_text?: string;
          cancelled?: boolean;
        }>(req);
        const resObj = runManager.submitQuestionAnswer(callId, body);
        const { status: resStatus, ...resBody } = resObj;
        sendJson(res, resStatus, resBody);
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const status =
        typeof err === "object" && err !== null && "statusCode" in err
          ? Number((err as { statusCode: number }).statusCode) || 500
          : 500;
      const message = err instanceof Error ? err.message : String(err);
      const reqMethod = (req.method || "GET").toUpperCase();
      const reqPath = (req.url || "/").split("?")[0];
      if (status >= 500) {
        httpLog.error`${reqMethod} ${reqPath} status=${status} error=${clipLogText(message)}`;
      } else if (status >= 400 && status !== 404) {
        httpLog.warning`${reqMethod} ${reqPath} status=${status} error=${clipLogText(message)}`;
      }
      sendJson(res, status, { ok: false, error: message });
    }
  });

  // Disable request/socket timeouts for long-running SSE streams
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 65_000;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(env.port, env.host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : env.port;
  serverLog.info`listening on http://${env.host}:${actualPort} (pi=${PI_VERSION}, node=${process.version}, dataDir=${env.dataDir})`;

  // Non-blocking async config bootstrap from Flask
  void bootstrapConfigFromFlask(
    env,
    async (cfg) => {
      if (bootstrapAbort.signal.aborted) return;
      await catalog.applyConfig(cfg);
      runManager.refreshActiveSessionsConfig();
      serverLog.info`bootstrapped config from Flask providers=${catalog.getConfiguredProviderCount()}`;
    },
    bootstrapAbort.signal
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    bootstrapAbort.abort();
    const closePromise = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections?.();
    await Promise.race([
      runManager.shutdownAll(),
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 1500);
        t.unref();
      }),
    ]);
    server.closeAllConnections?.();
    await Promise.race([
      closePromise,
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 300);
        t.unref();
      }),
    ]);
  };

  const handleExitSignal = () => {
    const forceExit = setTimeout(() => process.exit(0), 1500);
    forceExit.unref();
    void shutdown().finally(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.once("SIGTERM", handleExitSignal);
  process.once("SIGINT", handleExitSignal);

  return { server, port: actualPort, shutdown };
}

// Direct CLI entrypoint
startAgentServer().catch((err) => {
  initLogging();
  serverLog.error`fatal startup error: ${err instanceof Error ? err.stack || err.message : String(err)}`;
  process.exit(1);
});
