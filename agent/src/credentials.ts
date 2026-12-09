import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ApiKeyCredential,
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import type { AgentProviderCredential } from "./types.js";

export const GOOGLE_VERTEX_SA_FILENAME = "google-vertex-sa.json";

export type ParsedServiceAccountResult =
  | { valid: true; project_id?: string; normalized: string }
  | { valid: false; error: string };

export function parseGoogleServiceAccountJson(raw: string): ParsedServiceAccountResult {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { valid: false, error: "Google Vertex 服务账号 JSON 不能为空" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { valid: false, error: "Google Vertex 服务账号 JSON 格式无效" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, error: "Google Vertex 服务账号 JSON 必须是对象" };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.type !== "service_account") {
    return {
      valid: false,
      error: 'Google Vertex 服务账号 JSON 缺少有效字段 "type": "service_account"',
    };
  }
  const projectId =
    typeof obj.project_id === "string" && obj.project_id.trim()
      ? obj.project_id.trim()
      : undefined;
  return {
    valid: true,
    project_id: projectId,
    normalized: trimmed,
  };
}

export function getGoogleVertexServiceAccountPath(dataDir: string): string {
  return path.join(dataDir, "credentials", GOOGLE_VERTEX_SA_FILENAME);
}

export interface SyncedServiceAccountFile {
  filePath?: string;
  projectId?: string;
  error?: string;
}

/**
 * Validate and atomically write `${dataDir}/credentials/google-vertex-sa.json` (mode 0o600),
 * or remove it when `rawJson` is cleared.
 */
export function syncGoogleVertexServiceAccountFile(
  dataDir: string,
  rawJson?: string
): SyncedServiceAccountFile {
  const targetPath = getGoogleVertexServiceAccountPath(dataDir);
  const trimmed = (rawJson || "").trim();
  if (!trimmed) {
    try {
      fs.rmSync(targetPath, { force: true });
    } catch {
      // ignore
    }
    return {};
  }

  const parsed = parseGoogleServiceAccountJson(trimmed);
  if (!parsed.valid) {
    return { error: parsed.error };
  }

  // Keep credentials.ts free of relative runtime imports (directly imported by Node native TS tests)
  // and enforce umask-independent 0o700/0o600 permissions for secret service account keys.
  const credDir = path.dirname(targetPath);
  fs.mkdirSync(credDir, { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, parsed.normalized, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, targetPath);

  return {
    filePath: targetPath,
    projectId: parsed.project_id,
  };
}

export function writeTempGoogleVertexServiceAccountFile(
  dataDir: string,
  rawJson: string
): { filePath: string; projectId?: string; cleanup: () => void } | { error: string } {
  const parsed = parseGoogleServiceAccountJson(rawJson);
  if (!parsed.valid) {
    return { error: parsed.error };
  }
  const credDir = path.join(dataDir, "credentials");
  fs.mkdirSync(credDir, { recursive: true, mode: 0o700 });
  const filePath = path.join(
    credDir,
    `google-vertex-sa-test-${crypto.randomUUID()}.json`
  );
  fs.writeFileSync(filePath, parsed.normalized, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(filePath, 0o600);
  return {
    filePath,
    projectId: parsed.project_id,
    cleanup: () => {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        // ignore
      }
    },
  };
}

export function hasProviderCredential(
  providerId: string,
  cred?: AgentProviderCredential
): boolean {
  if (!cred) return false;
  const extra = cred.extra;
  if (providerId === "amazon-bedrock") {
    const authMode = (extra?.auth_mode || "").trim().toLowerCase();
    if (authMode === "iam") {
      return Boolean(
        (extra?.AWS_ACCESS_KEY_ID && extra?.AWS_SECRET_ACCESS_KEY) || extra?.AWS_PROFILE
      );
    }
  }
  if (cred.api_key || cred.base_url) return true;
  if (
    cred.service_account_json &&
    parseGoogleServiceAccountJson(cred.service_account_json).valid
  ) {
    return true;
  }
  if (extra) {
    if (providerId === "amazon-bedrock") {
      if ((extra.AWS_ACCESS_KEY_ID && extra.AWS_SECRET_ACCESS_KEY) || extra.AWS_PROFILE) {
        return true;
      }
    }
    if (providerId === "google-vertex") {
      if (
        extra.GOOGLE_APPLICATION_CREDENTIALS &&
        extra.GOOGLE_CLOUD_PROJECT &&
        extra.GOOGLE_CLOUD_LOCATION
      ) {
        return true;
      }
    }
  }
  return false;
}

export interface BuiltProviderCredential {
  credential?: ApiKeyCredential;
  /**
   * AWS IAM env vars needed in process.env / options.env because pi-ai's
   * amazon-bedrock provider resolves AK/SK via ctx.env() rather than stored credential.env.
   */
  bedrockIamEnv?: Record<string, string>;
}

export function buildProviderCredential(
  providerId: string,
  cred?: AgentProviderCredential,
  saInfo?: { filePath?: string; projectId?: string }
): BuiltProviderCredential {
  if (!cred) return {};
  const extra = cred.extra || {};
  const authMode = (extra.auth_mode || "").trim().toLowerCase();

  if (providerId === "google-vertex") {
    const preferApiKey = authMode === "api_key" && Boolean(cred.api_key);
    if (!preferApiKey && saInfo?.filePath) {
      const project = (extra.GOOGLE_CLOUD_PROJECT || saInfo.projectId || "").trim();
      const location = (extra.GOOGLE_CLOUD_LOCATION || "global").trim() || "global";
      const env: Record<string, string> = {
        GOOGLE_APPLICATION_CREDENTIALS: saInfo.filePath,
        GOOGLE_CLOUD_LOCATION: location,
        ...(project ? { GOOGLE_CLOUD_PROJECT: project } : {}),
      };
      return {
        credential: {
          type: "api_key",
          env,
        },
      };
    }
    if (cred.api_key) {
      return {
        credential: {
          type: "api_key",
          key: cred.api_key,
        },
      };
    }
    if (extra.GOOGLE_APPLICATION_CREDENTIALS || (extra.GOOGLE_CLOUD_PROJECT && extra.GOOGLE_CLOUD_LOCATION)) {
      const env: Record<string, string> = {};
      if (extra.GOOGLE_APPLICATION_CREDENTIALS) {
        env.GOOGLE_APPLICATION_CREDENTIALS = extra.GOOGLE_APPLICATION_CREDENTIALS;
      }
      if (extra.GOOGLE_CLOUD_PROJECT) {
        env.GOOGLE_CLOUD_PROJECT = extra.GOOGLE_CLOUD_PROJECT;
      }
      if (extra.GOOGLE_CLOUD_LOCATION) {
        env.GOOGLE_CLOUD_LOCATION = extra.GOOGLE_CLOUD_LOCATION;
      }
      return {
        credential: {
          type: "api_key",
          env,
        },
      };
    }
    return {};
  }

  if (providerId === "cloudflare-workers-ai" || providerId === "cloudflare-ai-gateway") {
    const env: Record<string, string> = {};
    if (extra.CLOUDFLARE_ACCOUNT_ID) {
      env.CLOUDFLARE_ACCOUNT_ID = extra.CLOUDFLARE_ACCOUNT_ID;
    }
    if (providerId === "cloudflare-ai-gateway" && extra.CLOUDFLARE_GATEWAY_ID) {
      env.CLOUDFLARE_GATEWAY_ID = extra.CLOUDFLARE_GATEWAY_ID;
    }
    if (cred.api_key || Object.keys(env).length > 0) {
      return {
        credential: {
          type: "api_key",
          ...(cred.api_key ? { key: cred.api_key } : {}),
          ...(Object.keys(env).length > 0 ? { env } : {}),
        },
      };
    }
    return {};
  }

  if (providerId === "amazon-bedrock") {
    const region = (extra.AWS_REGION || "us-east-1").trim() || "us-east-1";
    const accessKeyId = (extra.AWS_ACCESS_KEY_ID || "").trim();
    const secretAccessKey = (extra.AWS_SECRET_ACCESS_KEY || "").trim();
    const sessionToken = (extra.AWS_SESSION_TOKEN || "").trim();
    const profile = (extra.AWS_PROFILE || "").trim();

    if (cred.api_key && authMode !== "iam") {
      return {
        credential: {
          type: "api_key",
          key: cred.api_key,
          env: { AWS_REGION: region },
        },
      };
    }
    if (accessKeyId && secretAccessKey) {
      const bedrockIamEnv: Record<string, string> = {
        AWS_ACCESS_KEY_ID: accessKeyId,
        AWS_SECRET_ACCESS_KEY: secretAccessKey,
        AWS_REGION: region,
        ...(sessionToken ? { AWS_SESSION_TOKEN: sessionToken } : {}),
      };
      return {
        credential: {
          type: "api_key",
          env: { ...bedrockIamEnv },
        },
        bedrockIamEnv,
      };
    }
    if (profile) {
      return {
        credential: {
          type: "api_key",
          env: { AWS_PROFILE: profile, AWS_REGION: region },
        },
      };
    }
    return {};
  }

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(extra)) {
    if (k === "auth_mode" || !v) continue;
    env[k] = v;
  }
  if (cred.api_key || Object.keys(env).length > 0) {
    return {
      credential: {
        type: "api_key",
        ...(cred.api_key ? { key: cred.api_key } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
      },
    };
  }
  return {};
}

function cloneCredential(cred: Credential): Credential {
  if (cred.type === "api_key") {
    return {
      type: "api_key",
      ...(cred.key !== undefined ? { key: cred.key } : {}),
      ...(cred.env ? { env: { ...cred.env } } : {}),
    };
  }
  return { ...cred };
}

/**
 * In-memory CredentialStore injected into pi-coding-agent's ModelRuntime so
 * provider-scoped env (Vertex SA ADC, Cloudflare Account/Gateway ID, Bedrock Region)
 * is passed natively without mutating external auth.json files.
 */
export class AgentMemoryCredentialStore implements CredentialStore {
  private readonly entries = new Map<string, Credential>();
  private readonly locks = new Map<string, Promise<unknown>>();

  setCredential(providerId: string, cred: Credential | undefined): void {
    if (!cred) {
      this.entries.delete(providerId);
    } else {
      this.entries.set(providerId, cloneCredential(cred));
    }
  }

  replaceAll(next: Map<string, Credential>): void {
    this.entries.clear();
    for (const [pid, cred] of next.entries()) {
      this.entries.set(pid, cloneCredential(cred));
    }
  }

  getCredentialSync(providerId: string): Credential | undefined {
    const found = this.entries.get(providerId);
    return found ? cloneCredential(found) : undefined;
  }

  async read(
    providerId: string,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    return this.getCredentialSync(providerId);
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    return Array.from(this.entries.entries()).map(([providerId, cred]) => ({
      providerId,
      type: cred.type,
    }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    const prev = this.locks.get(providerId) ?? Promise.resolve();
    const nextOp = prev
      .catch(() => {})
      .then(async () => {
        options?.signal?.throwIfAborted();
        const current = this.getCredentialSync(providerId);
        const updated = await fn(current);
        if (updated !== undefined) {
          this.entries.set(providerId, cloneCredential(updated));
        }
        return this.getCredentialSync(providerId);
      });
    this.locks.set(providerId, nextOp);
    try {
      return await nextOp;
    } finally {
      if (this.locks.get(providerId) === nextOp) {
        this.locks.delete(providerId);
      }
    }
  }

  async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    options?.signal?.throwIfAborted();
    const prev = this.locks.get(providerId) ?? Promise.resolve();
    const nextOp = prev
      .catch(() => {})
      .then(() => {
        options?.signal?.throwIfAborted();
        this.entries.delete(providerId);
      });
    this.locks.set(providerId, nextOp);
    try {
      await nextOp;
    } finally {
      if (this.locks.get(providerId) === nextOp) {
        this.locks.delete(providerId);
      }
    }
  }
}
