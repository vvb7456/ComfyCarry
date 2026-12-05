import {
  configureSync,
  getConsoleSink,
  getLogger,
  getTextFormatter,
  isLogLevel,
  type LogLevel,
  type Logger,
} from "@logtape/logtape";

let configured = false;

function resolveLowestLevel(): LogLevel {
  const raw = (process.env.AGENT_LOG_LEVEL || "").trim().toLowerCase();
  if (raw === "warn") return "warning";
  if (isLogLevel(raw)) return raw;
  return "info";
}

export function initLogging(): void {
  if (configured) return;
  configured = true;
  const lowestLevel = resolveLowestLevel();
  configureSync({
    reset: true,
    sinks: {
      console: getConsoleSink({
        formatter: getTextFormatter({
          timestamp: "date-time",
          timeZone: null,
          level: "FULL",
          category: ":",
          value: "bare",
        }),
      }),
    },
    loggers: [
      { category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["console"] },
      { category: ["agent"], lowestLevel, sinks: ["console"] },
    ],
  });
}

export function getAgentLogger(...subcategories: string[]): Logger {
  return getLogger(["agent", ...subcategories]);
}

export function shortSessionId(sessionId: string): string {
  return sessionId ? sessionId.slice(0, 8) : "-";
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms";
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export function clipLogText(text: string, maxLen = 180): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 3)}...`;
}
