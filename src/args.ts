import { CliError, EXIT_USAGE } from "./output.js";

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean | string[]>;
}

const BOOLEAN_FLAGS = new Set([
  "json",
  "human",
  "help",
  "h",
  "version",
  "v",
  "wait",
  "quote-only",
  "no-canvas",
  "canvas",
  "no-browser",
  "loop",
  "no-loop",
  "auto-ground",
  "no-auto-ground",
  "remove-bg",
  "no-remove-bg",
  "mirror",
  "no-mirror",
  "pose-guide",
  "no-pose-guide",
  "quiet",
  "q",
  "all",
  "defringe",
  "contiguous",
  "use",
  "include-archived",
  "no-style-profile",
  "use-style-profile",
  "dry-run",
  "force",
  "resume",
  "check",
  "with-instructions",
]);

const SHORT_ALIASES: Record<string, string> = {
  o: "out",
  p: "project",
  f: "file",
  n: "name",
  q: "quiet",
  h: "help",
  v: "version",
};

export function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  const setFlag = (key: string, value: string | boolean) => {
    const existing = flags[key];
    if (existing === undefined) {
      flags[key] = value;
      return;
    }
    if (typeof value === "boolean") {
      flags[key] = value;
      return;
    }
    if (Array.isArray(existing)) {
      existing.push(value);
    } else if (typeof existing === "string") {
      flags[key] = [existing, value];
    } else {
      flags[key] = value;
    }
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 2) {
        const key = token.slice(2, eq);
        const val = token.slice(eq + 1);
        if (val === "true" && BOOLEAN_FLAGS.has(key)) {
          setFlag(key, true);
        } else if (val === "false" && BOOLEAN_FLAGS.has(key)) {
          setFlag(key, false);
        } else {
          setFlag(key, val);
        }
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        setFlag(key, true);
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        setFlag(key, true);
      } else {
        setFlag(key, next);
        i += 1;
      }
      continue;
    }
    if (token.startsWith("-") && token.length === 2) {
      const shortKey = token.slice(1);
      const key = SHORT_ALIASES[shortKey] || shortKey;
      if (BOOLEAN_FLAGS.has(key) || BOOLEAN_FLAGS.has(shortKey)) {
        setFlag(key, true);
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined) {
        throw new CliError(`选项 -${shortKey} 缺少参数值。`, {
          code: "INVALID_ARGUMENTS",
          exitCode: EXIT_USAGE,
        });
      }
      setFlag(key, next);
      i += 1;
      continue;
    }
    positionals.push(token);
  }

  return { positionals, flags };
}

export function flagString(flags: ParsedArgs["flags"], key: string): string | undefined {
  const value = flags[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) return value[value.length - 1];
  return undefined;
}

export function flagStrings(flags: ParsedArgs["flags"], key: string): string[] {
  const value = flags[key];
  if (typeof value === "string") {
    return value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value
      .flatMap((v) => v.split(","))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function flagNumber(flags: ParsedArgs["flags"], key: string): number | undefined {
  const raw = flagString(flags, key);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new CliError(`选项 --${key} 必须是有效数字（收到：${raw}）。`, {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }
  return num;
}

export function flagInt(flags: ParsedArgs["flags"], key: string): number | undefined {
  const num = flagNumber(flags, key);
  if (num === undefined) return undefined;
  if (!Number.isInteger(num)) {
    throw new CliError(`选项 --${key} 必须是整数（收到：${num}）。`, {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }
  return num;
}

export function flagBool(flags: ParsedArgs["flags"], key: string, defaultValue = false): boolean {
  const value = flags[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value === "true" || value === "1") return true;
    if (value === "false" || value === "0") return false;
  }
  return defaultValue;
}

export function flagJson<T = Record<string, unknown>>(
  flags: ParsedArgs["flags"],
  key: string,
): T | undefined {
  const raw = flagString(flags, key);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new CliError(
      `选项 --${key} 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
      { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
    );
  }
}

export function requireString(value: string | undefined, label: string): string {
  const trimmed = (value || "").trim();
  if (!trimmed) {
    throw new CliError(`缺少必需参数：${label}`, {
      code: "MISSING_ARGUMENT",
      exitCode: EXIT_USAGE,
    });
  }
  return trimmed;
}
