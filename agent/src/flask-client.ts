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

  async requestFormData<T = unknown>(
    endpointPath: string,
    form: FormData,
    options?: {
      timeoutMs?: number;
      signal?: AbortSignal;
    }
  ): Promise<FlaskJsonResponse<T>> {
    const url = new URL(endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`, this.baseUrl);
    const headers = this.buildHeaders();
    const timeoutSignal = AbortSignal.timeout(options?.timeoutMs ?? 25_000);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: form,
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
  const rawHeadLen = Math.floor(maxChars * 0.65);
  const rawTailLen = Math.floor(maxChars * 0.3);

  let headEnd = rawHeadLen;
  const headNl = text.lastIndexOf("\n", rawHeadLen);
  if (headNl >= Math.floor(rawHeadLen * 0.5)) {
    headEnd = headNl;
  }

  let tailStart = text.length - rawTailLen;
  const tailNl = text.indexOf("\n", tailStart);
  if (tailNl !== -1 && text.length - (tailNl + 1) >= Math.floor(rawTailLen * 0.5)) {
    tailStart = tailNl + 1;
  }

  if (tailStart <= headEnd) {
    headEnd = rawHeadLen;
    tailStart = text.length - rawTailLen;
  }

  const omitted = tailStart - headEnd;
  return `${text.slice(0, headEnd)}\n\n... [truncated ${omitted} chars; request a narrower range or page to view more] ...\n\n${text.slice(tailStart)}`;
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
