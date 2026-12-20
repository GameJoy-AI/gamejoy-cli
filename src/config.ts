import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface GameJoyCliConfig {
  base_url: string;
  token?: string;
  key_kind?: "cli_user_token" | "project_api_key";
  key_id?: string;
  key_prefix?: string;
  project_id?: string;
  project_name?: string;
  user_email?: string;
  user_display_name?: string;
}

export const DEFAULT_BASE_URL = "https://gamejoy.ai";

export function resolveConfigPath(): string {
  const custom = process.env.GAMEJOY_CONFIG_PATH?.trim();
  if (custom) return custom;
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const root = xdg || join(homedir(), ".config");
  return join(root, "gamejoy", "config.json");
}

export function loadConfig(): GameJoyCliConfig {
  const configPath = resolveConfigPath();
  let fileData: Partial<GameJoyCliConfig> = {};
  if (existsSync(configPath)) {
    try {
      const raw = readFileSync(configPath, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        fileData = parsed as Partial<GameJoyCliConfig>;
      }
    } catch {
      fileData = {};
    }
  }
  const envUrl = process.env.GAMEJOY_API_URL?.trim();
  const envKey = process.env.GAMEJOY_API_KEY?.trim();
  const envProject = process.env.GAMEJOY_PROJECT_ID?.trim();
  const token = envKey || fileData.token;
  return {
    base_url: (envUrl || fileData.base_url || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    token,
    key_kind: token?.startsWith("gk_cli_")
      ? "cli_user_token"
      : token?.startsWith("gk_live_")
        ? "project_api_key"
        : fileData.key_kind,
    key_id: fileData.key_id,
    key_prefix: fileData.key_prefix,
    project_id: envProject || fileData.project_id,
    project_name: fileData.project_name,
    user_email: fileData.user_email,
    user_display_name: fileData.user_display_name,
  };
}

export function saveConfig(next: GameJoyCliConfig): string {
  const configPath = resolveConfigPath();
  mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
  const normalized: GameJoyCliConfig = {
    ...next,
    base_url: (next.base_url || DEFAULT_BASE_URL).replace(/\/+$/, ""),
  };
  writeFileSync(configPath, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(configPath, 0o600);
  } catch {
    // Windows 等不支持 POSIX 权限位时忽略
  }
  return configPath;
}

export function clearConfig(): boolean {
  const configPath = resolveConfigPath();
  if (!existsSync(configPath)) return false;
  unlinkSync(configPath);
  return true;
}
