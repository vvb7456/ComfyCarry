import type { RuntimeEnv } from "./config.js";

export interface FlaskJsonResponse<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
}

export class FlaskClient {
  private readonly baseUrl: string;
  private readonly internalToken: string;

  constructor(env: RuntimeEnv) {
    this.baseUrl = env.flaskBaseUrl;
    this.internalToken = env.internalToken;
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...extra,
    };
    if (this.internalToken) {
      headers["X-Agent-Internal-Token"] = this.internalToken;
    }
    return headers;
  }

  async requestJson<T = unknown>(
    method: string,
    endpointPath: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined | null>;
      body?: unknown;
      timeoutMs?: number;
      signal?: AbortSignal;
    }
  ): Promise<FlaskJsonResponse<T>> {
    const url = new URL(endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`, this.baseUrl);
    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const headers = this.buildHeaders(
      options?.body !== undefined ? { "Content-Type": "application/json" } : undefined
    );
    const timeoutSignal = AbortSignal.timeout(options?.timeoutMs ?? 20_000);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const resp = await fetch(url, {
      method,
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    });

    const text = await resp.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    return {
      ok: resp.ok,
      status: resp.status,
      data: parsed as T,
    };
  }

  async requestBinary(
    endpointPath: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined | null>;
      timeoutMs?: number;
      maxBytes?: number;
      signal?: AbortSignal;
    }
  ): Promise<{ ok: boolean; status: number; contentType: string; buffer: Buffer; error?: string }> {
    const url = new URL(endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`, this.baseUrl);
    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const timeoutSignal = AbortSignal.timeout(options?.timeoutMs ?? 20_000);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const resp = await fetch(url, {
      method: "GET",
      headers: this.buildHeaders({ Accept: "*/*" }),
      signal,
    });
    const contentType = (resp.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      return { ok: false, status: resp.status, contentType, buffer: Buffer.alloc(0), error: errText || `HTTP ${resp.status}` };
    }
    const maxBytes = options?.maxBytes ?? 10 * 1024 * 1024;
    const contentLength = Number(resp.headers.get("content-length") || "0");
    if (contentLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        contentType,
        buffer: Buffer.alloc(0),
        error: `Media size (${contentLength} bytes) exceeds limit (${maxBytes} bytes)`,
      };
    }
    const ab = await resp.arrayBuffer();
    const buffer = Buffer.from(ab);
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        contentType,
        buffer: Buffer.alloc(0),
        error: `Media size (${buffer.byteLength} bytes) exceeds limit (${maxBytes} bytes)`,
      };
    }
    return { ok: true, status: resp.status, contentType, buffer };
  }
}

export function truncateHeadTail(text: string, maxChars = 16_000): string {
  if (text.length <= maxChars) return text;
  const headLen = Math.floor(maxChars * 0.65);
  const tailLen = Math.floor(maxChars * 0.3);
  const omitted = text.length - headLen - tailLen;
  return `${text.slice(0, headLen)}\n\n... [truncated ${omitted} chars; request a narrower range or page to view more] ...\n\n${text.slice(text.length - tailLen)}`;
}

export function stripHtml(html: unknown, maxLen = 600): string {
  if (typeof html !== "string" || !html) return "";
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}...` : plain;
}

export function sanitizeUrlTokens(value: string): string {
  try {
    const u = new URL(value);
    for (const key of ["token", "api_key", "apikey", "key", "secret", "password", "auth"]) {
      if (u.searchParams.has(key)) {
        u.searchParams.set(key, "***");
      }
    }
    return u.toString();
  } catch {
    return value.replace(/([?&](?:token|api_key|apikey|key|secret|password|auth)=)[^&#\s]+/gi, "$1***");
  }
}

const SECRET_KEYS = new Set([
  "api_key",
  "civitai_key",
  "api_token",
  "token",
  "password",
  "secret",
  "client_secret",
  "access_token",
  "refresh_token",
]);

export function redactSecretsDeep(input: unknown): unknown {
  if (typeof input === "string") {
    return /^https?:\/\//i.test(input) ? sanitizeUrlTokens(input) : input;
  }
  if (Array.isArray(input)) {
    return input.map((v) => redactSecretsDeep(v));
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if (SECRET_KEYS.has(lk)) {
        continue;
      }
      out[k] = redactSecretsDeep(v);
    }
    return out;
  }
  return input;
}
