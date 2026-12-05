/**
 * Dangerous shell command detector modeled after OpenAI Codex CLI
 * (`is_dangerous_command.rs`) and Destructive Command Guard (`dcg` Core Packs).
 *
 * Ordinary commands pass through silently; only genuinely irreversible or
 * high-impact destructive operations trigger permission confirmation.
 */

interface CommandSegment {
  tokens: string[];
  pipedFromPrev: boolean;
}

const FORK_BOMB_RE = /:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:[^}]*\}/;

const SHELL_NAMES = new Set(["sh", "bash", "zsh", "dash", "ash", "ksh"]);
const PIPE_EXEC_TARGETS = new Set([
  ...SHELL_NAMES,
  "python",
  "python3",
  "node",
  "perl",
  "ruby",
]);

const SYSTEM_CRITICAL_PATHS = new Set([
  "/",
  "/etc",
  "/usr",
  "/var",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/root",
  "/home",
  "/workspace",
]);

const SUDO_OPTS_WITH_ARG = new Set(["-u", "-g", "-C", "-p", "-r", "-t", "-U", "-h", "-T"]);
const ENV_OPTS_WITH_ARG = new Set(["-u", "-C", "-S", "--unset", "--chdir", "--split-string"]);
const GIT_GLOBAL_OPTS_WITH_ARG = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);

function baseName(cmd: string): string {
  const idx = cmd.lastIndexOf("/");
  return idx >= 0 ? cmd.slice(idx + 1) : cmd;
}

function isEnvAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/**
 * Extract command substitutions (`$(...)` and `` `...` ``) outside single quotes
 * so nested destructive commands cannot hide inside arguments.
 */
function extractSubstitutions(input: string): string[] {
  const subs: string[] = [];
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "\\" && !inSingle) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle) continue;

    if (ch === "$" && input[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      let subSingle = false;
      let subDouble = false;
      while (j < input.length && depth > 0) {
        const c = input[j];
        if (c === "\\" && !subSingle) {
          j += 2;
          continue;
        }
        if (c === "'" && !subDouble) subSingle = !subSingle;
        else if (c === '"' && !subSingle) subDouble = !subDouble;
        else if (!subSingle && !subDouble) {
          if (c === "(") depth++;
          else if (c === ")") depth--;
        }
        j++;
      }
      if (depth === 0) {
        const inner = input.slice(i + 2, j - 1).trim();
        if (inner) subs.push(inner);
        i = j - 1;
      }
      continue;
    }

    if (ch === "`") {
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === "\\") {
          j += 2;
          continue;
        }
        if (input[j] === "`") break;
        j++;
      }
      if (j < input.length) {
        const inner = input.slice(i + 1, j).trim();
        if (inner) subs.push(inner);
        i = j;
      }
    }
  }
  return subs;
}

/**
 * Quote-aware shell splitter that breaks a command line on top-level control
 * operators (`&&`, `||`, `;`, `|`, `|&`, `&`, newline) while preserving quoted
 * arguments as plain data tokens so strings like `git commit -m "rm -rf"` do
 * not trigger false positives.
 */
function splitCommandSegments(input: string): CommandSegment[] {
  const segments: CommandSegment[] = [];
  let tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let pipedFromPrev = false;
  let inSingle = false;
  let inDouble = false;

  const pushToken = () => {
    if (hasToken) {
      tokens.push(current);
      current = "";
      hasToken = false;
    }
  };

  const pushSegment = (nextIsPipe: boolean) => {
    pushToken();
    if (tokens.length > 0) {
      segments.push({ tokens, pipedFromPrev });
      tokens = [];
    }
    pipedFromPrev = nextIsPipe;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (inDouble) {
      if (ch === "\\") {
        const next = input[i + 1];
        if (next !== undefined) {
          current += next;
          i++;
        }
      } else if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    // Comment outside quotes runs until newline
    if (ch === "#" && !hasToken) {
      while (i < input.length && input[i] !== "\n") i++;
      pushSegment(false);
      continue;
    }

    if (ch === "\\") {
      const next = input[i + 1];
      if (next === "\n") {
        i++;
        continue;
      }
      if (next !== undefined) {
        current += next;
        hasToken = true;
        i++;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }

    if (ch === "\n" || ch === ";") {
      pushSegment(false);
      continue;
    }

    if (ch === "&") {
      if (input[i + 1] === "&") i++;
      pushSegment(false);
      continue;
    }

    if (ch === "|") {
      if (input[i + 1] === "|") {
        i++;
        pushSegment(false);
      } else if (input[i + 1] === "&") {
        i++;
        pushSegment(true);
      } else {
        pushSegment(true);
      }
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r") {
      pushToken();
      continue;
    }

    current += ch;
    hasToken = true;
  }

  pushSegment(false);
  return segments;
}

/**
 * Strip benign command wrappers (`env`, `sudo`, `command`, `builtin`, `nohup`,
 * `time`, `nice`, `timeout`) and leading `KEY=VAL` assignments to expose the
 * underlying executable and its arguments.
 */
function unwrapCommand(rawTokens: string[]): string[] {
  let tokens = [...rawTokens];
  let guard = 0;

  while (tokens.length > 0 && guard < 12) {
    guard++;
    while (tokens.length > 0 && isEnvAssignment(tokens[0])) {
      tokens.shift();
    }
    if (tokens.length === 0) break;

    const cmd = baseName(tokens[0]);

    if (cmd === "sudo") {
      let i = 1;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t === "--") {
          i++;
          break;
        }
        if (SUDO_OPTS_WITH_ARG.has(t)) {
          i += 2;
          continue;
        }
        if (t.startsWith("-")) {
          i++;
          continue;
        }
        if (isEnvAssignment(t)) {
          i++;
          continue;
        }
        break;
      }
      tokens = tokens.slice(i);
      continue;
    }

    if (cmd === "env") {
      let i = 1;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t === "--") {
          i++;
          break;
        }
        if (ENV_OPTS_WITH_ARG.has(t)) {
          i += 2;
          continue;
        }
        if (t.startsWith("-") || isEnvAssignment(t)) {
          i++;
          continue;
        }
        break;
      }
      tokens = tokens.slice(i);
      continue;
    }

    if (cmd === "command" || cmd === "builtin" || cmd === "nohup" || cmd === "time") {
      let i = 1;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        if (tokens[i] === "--") {
          i++;
          break;
        }
        i++;
      }
      tokens = tokens.slice(i);
      continue;
    }

    if (cmd === "nice") {
      let i = 1;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        if (tokens[i] === "-n") {
          i += 2;
          continue;
        }
        i++;
      }
      tokens = tokens.slice(i);
      continue;
    }

    if (cmd === "timeout") {
      let i = 1;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        if (tokens[i] === "-k" || tokens[i] === "-s" || tokens[i] === "--signal" || tokens[i] === "--kill-after") {
          i += 2;
          continue;
        }
        i++;
      }
      // Skip duration argument
      if (i < tokens.length) i++;
      tokens = tokens.slice(i);
      continue;
    }

    break;
  }

  return tokens;
}

function isTempPath(rawPath: string): boolean {
  const p = rawPath.trim();
  if (!p) return false;
  if (p.includes("..")) return false;
  if (p === "/tmp" || p === "/tmp/" || p === "/var/tmp" || p === "/var/tmp/") {
    // Deleting the temp root itself is destructive; only children are exempt
    return false;
  }
  return (
    p.startsWith("/tmp/") ||
    p.startsWith("/var/tmp/") ||
    p.startsWith("$TMPDIR/") ||
    p.startsWith("${TMPDIR}/")
  );
}

function normalizePathToken(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "/") return "/";
  return trimmed.replace(/\/+$/, "");
}

function isDangerousRm(args: string[]): boolean {
  let hasRecursiveOrForce = false;
  let endOfOpts = false;
  const targets: string[] = [];

  for (const arg of args) {
    if (!endOfOpts && arg === "--") {
      endOfOpts = true;
      continue;
    }
    if (!endOfOpts && arg.startsWith("--")) {
      if (arg === "--recursive" || arg === "--force") {
        hasRecursiveOrForce = true;
      }
      continue;
    }
    if (!endOfOpts && arg.startsWith("-") && arg.length > 1) {
      const flags = arg.slice(1);
      if (/[rRf]/.test(flags)) {
        hasRecursiveOrForce = true;
      }
      continue;
    }
    targets.push(arg);
  }

  if (!hasRecursiveOrForce || targets.length === 0) {
    return false;
  }

  // Exempt pure temp directory cleanups (dcg core.filesystem convention)
  if (targets.every((t) => isTempPath(t))) {
    return false;
  }

  return true;
}

function isDangerousFind(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-delete") return true;
    if ((a === "-exec" || a === "-execdir") && i + 1 < args.length) {
      const execTarget = baseName(args[i + 1]);
      if (execTarget === "rm" || execTarget === "shred") {
        return true;
      }
    }
  }
  return false;
}

function isDangerousGit(args: string[]): boolean {
  let i = 0;
  while (i < args.length) {
    const t = args[i];
    if (GIT_GLOBAL_OPTS_WITH_ARG.has(t)) {
      i += 2;
      continue;
    }
    if (t.startsWith("-")) {
      i++;
      continue;
    }
    break;
  }

  const sub = args[i];
  if (!sub) return false;
  const rest = args.slice(i + 1);

  if (sub === "reset") {
    return rest.some((a) => a === "--hard" || a === "--merge");
  }

  if (sub === "clean") {
    let hasForce = false;
    let isDryRun = false;
    for (const a of rest) {
      if (a === "--") break;
      if (a === "--dry-run") isDryRun = true;
      else if (a === "--force") hasForce = true;
      else if (a.startsWith("-") && !a.startsWith("--")) {
        if (a.includes("n")) isDryRun = true;
        if (a.includes("f")) hasForce = true;
      }
    }
    return hasForce && !isDryRun;
  }

  if (sub === "push") {
    for (const a of rest) {
      if (a === "--") break;
      if (a === "--force") return true;
      if (a.startsWith("--force-with-lease") || a.startsWith("--force-if-includes")) continue;
      if (a.startsWith("-") && !a.startsWith("--") && a.includes("f")) return true;
    }
    return false;
  }

  if (sub === "branch") {
    return rest.some(
      (a) => a === "-D" || (a.startsWith("-") && !a.startsWith("--") && a.includes("D"))
    );
  }

  if (sub === "stash") {
    const action = rest.find((a) => !a.startsWith("-"));
    return action === "drop" || action === "clear";
  }

  return false;
}

function isDangerousChmodOrChown(cmd: "chmod" | "chown", args: string[]): boolean {
  let recursive = false;
  let endOfOpts = false;
  const positionals: string[] = [];

  for (const arg of args) {
    if (!endOfOpts && arg === "--") {
      endOfOpts = true;
      continue;
    }
    if (!endOfOpts && arg.startsWith("--")) {
      if (arg === "--recursive") recursive = true;
      continue;
    }
    if (!endOfOpts && arg.startsWith("-") && arg.length > 1) {
      if (arg.includes("R")) recursive = true;
      continue;
    }
    positionals.push(arg);
  }

  if (cmd === "chmod") {
    const mode = positionals[0] || "";
    if (/^(0*777|a\+rwx|a=rwx|ugo=rwx)$/.test(mode)) {
      return true;
    }
  }

  if (recursive) {
    const paths = positionals.slice(1);
    if (paths.some((p) => SYSTEM_CRITICAL_PATHS.has(normalizePathToken(p)))) {
      return true;
    }
  }

  return false;
}

function isDangerousDd(args: string[]): boolean {
  return args.some((a) => {
    if (!a.startsWith("of=")) return false;
    const target = a.slice(3).trim();
    if (target === "/dev/null" || target === "/dev/zero" || target === "/dev/stdout" || target === "/dev/stderr") {
      return false;
    }
    return target.startsWith("/dev/");
  });
}

const PM2_DESTRUCTIVE_ACTIONS = new Set([
  "stop",
  "restart",
  "reload",
  "delete",
  "del",
  "kill",
  "gracefulreload",
  "scale",
]);

const PROTECTED_SERVICE_RE = /^(dashboard|comfycarry|pi-agent|agent|all|0)$/i;
const PROTECTED_PROC_PATTERN_RE =
  /(^|[\s/._-])(dashboard|comfycarry|gunicorn|server\.mjs|pi-agent|pm2|node)($|[\s/._-])/i;

function isDangerousPm2(args: string[]): boolean {
  const positionals = args.filter((a) => !a.startsWith("-"));
  const action = (positionals[0] || "").toLowerCase();
  if (!PM2_DESTRUCTIVE_ACTIONS.has(action)) return false;
  // `pm2 kill` terminates the entire PM2 daemon including dashboard & agent.
  if (action === "kill") return true;
  const targets = positionals.slice(1);
  return targets.some((t) => PROTECTED_SERVICE_RE.test(t.trim()));
}

function isDangerousKill(cmd: "kill" | "killall" | "pkill", args: string[]): boolean {
  const selfPid = String(process.pid);
  const parentPid = String(process.ppid);
  const targets: string[] = [];
  let skipNext = false;
  for (const a of args) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (a === "--") continue;
    if (a === "-s" || a === "--signal" || a === "-u" || a === "-g" || a === "-G" || a === "-t") {
      skipNext = true;
      continue;
    }
    if (cmd === "kill" && a === "-1") {
      return true;
    }
    if (a.startsWith("-")) continue;
    targets.push(a);
  }
  if (cmd === "kill") {
    return targets.some((t) => {
      const clean = t.trim();
      return clean === "1" || clean === "-1" || clean === "0" || clean === selfPid || clean === parentPid;
    });
  }
  return targets.some((t) => PROTECTED_PROC_PATTERN_RE.test(t.trim()));
}

function isDangerousServiceControl(cmd: "systemctl" | "service" | "supervisorctl", args: string[]): boolean {
  const positionals = args.filter((a) => !a.startsWith("-")).map((a) => a.toLowerCase());
  if (positionals.length < 2) return false;
  const destructive = new Set(["stop", "restart", "reload", "kill", "disable"]);
  if (cmd === "service") {
    return PROTECTED_SERVICE_RE.test(positionals[0]) && destructive.has(positionals[1]);
  }
  return destructive.has(positionals[0]) && positionals.slice(1).some((t) => PROTECTED_SERVICE_RE.test(t));
}

function checkSingleSegment(tokens: string[], depth: number): boolean {
  const unwrapped = unwrapCommand(tokens);
  if (unwrapped.length === 0) return false;

  const cmd = baseName(unwrapped[0]);
  const args = unwrapped.slice(1);

  // Unwrap nested shell invocation: bash -c "...", sh -lc "..."
  if (SHELL_NAMES.has(cmd) && depth < 4) {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "--") break;
      if (a === "-c" || (a.startsWith("-") && !a.startsWith("--") && a.includes("c"))) {
        const script = args[i + 1];
        if (script && isDangerousCommandInternal(script, depth + 1)) {
          return true;
        }
        break;
      }
    }
  }

  if (cmd === "rm") return isDangerousRm(args);
  if (cmd === "find") return isDangerousFind(args);
  if (cmd === "shred") return true;
  if (cmd === "git") return isDangerousGit(args);
  if (cmd === "chmod" || cmd === "chown") return isDangerousChmodOrChown(cmd, args);
  if (cmd === "dd") return isDangerousDd(args);
  if (cmd === "pm2") return isDangerousPm2(args);
  if (cmd === "kill" || cmd === "killall" || cmd === "pkill") return isDangerousKill(cmd, args);
  if (cmd === "systemctl" || cmd === "service" || cmd === "supervisorctl") {
    return isDangerousServiceControl(cmd, args);
  }
  if (cmd === "mkfs" || cmd.startsWith("mkfs.") || cmd === "wipefs" || cmd === "fdisk" || cmd === "parted" || cmd === "sfdisk") {
    return true;
  }

  return false;
}

function isDangerousCommandInternal(command: string, depth: number): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;

  if (FORK_BOMB_RE.test(trimmed)) {
    return true;
  }

  if (depth < 4) {
    for (const sub of extractSubstitutions(trimmed)) {
      if (isDangerousCommandInternal(sub, depth + 1)) {
        return true;
      }
    }
  }

  const segments = splitCommandSegments(trimmed);
  let prevBaseCmd = "";

  for (const seg of segments) {
    const unwrapped = unwrapCommand(seg.tokens);
    const curBaseCmd = unwrapped.length > 0 ? baseName(unwrapped[0]) : "";

    // Remote script pipe execution: curl ... | bash, wget ... | sh
    if (
      seg.pipedFromPrev &&
      (prevBaseCmd === "curl" || prevBaseCmd === "wget") &&
      PIPE_EXEC_TARGETS.has(curBaseCmd)
    ) {
      return true;
    }

    if (checkSingleSegment(seg.tokens, depth)) {
      return true;
    }

    prevBaseCmd = curBaseCmd;
  }

  return false;
}

export function isDangerousCommand(command: string): boolean {
  return isDangerousCommandInternal(command, 0);
}
