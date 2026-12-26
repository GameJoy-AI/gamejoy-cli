import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";

export const PROJECT_CONFIG_FILENAME = ".gamejoy.json";
export const MANIFEST_FILENAME = "gamejoy-manifest.json";

export interface LocalProjectConfig {
  project_id?: string;
  project_name?: string;
  engine?: "unity" | "godot" | "cocos" | "web" | "generic";
  asset_dir?: string;
  use_style_profile?: boolean;
  default_no_canvas?: boolean;
  base_url?: string;
}

export interface FoundLocalProjectConfig {
  path: string;
  dir: string;
  config: LocalProjectConfig;
}

export interface ManifestEntry {
  key: string;
  asset_id: string;
  local_path: string;
  checksum_sha256?: string;
  kind?: string;
  mime_type?: string;
  size_bytes?: number;
  job_id?: string;
  group_title?: string | null;
  source?: "pull" | "batch";
  updated_at: string;
}

export interface GameJoyManifest {
  version: 1;
  project_id: string;
  updated_at: string;
  items: Record<string, ManifestEntry>;
}

/**
 * 从当前目录向上查找最近的 `.gamejoy.json`，实现多游戏仓库项目隔离且绝不写入密钥。
 */
export function findLocalProjectConfig(startDir: string = process.cwd()): FoundLocalProjectConfig | null {
  let current = resolve(startDir);
  const root = parse(current).root;
  while (true) {
    const candidate = join(current, PROJECT_CONFIG_FILENAME);
    if (existsSync(candidate)) {
      try {
        const parsed = JSON.parse(readFileSync(candidate, "utf-8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          const clean: LocalProjectConfig = {
            ...(typeof obj.project_id === "string" && obj.project_id.trim()
              ? { project_id: obj.project_id.trim() }
              : {}),
            ...(typeof obj.project_name === "string" && obj.project_name.trim()
              ? { project_name: obj.project_name.trim() }
              : {}),
            ...(typeof obj.engine === "string" &&
            ["unity", "godot", "cocos", "web", "generic"].includes(obj.engine)
              ? { engine: obj.engine as LocalProjectConfig["engine"] }
              : {}),
            ...(typeof obj.asset_dir === "string" && obj.asset_dir.trim()
              ? { asset_dir: obj.asset_dir.trim() }
              : {}),
            ...(typeof obj.use_style_profile === "boolean"
              ? { use_style_profile: obj.use_style_profile }
              : {}),
            ...(typeof obj.default_no_canvas === "boolean"
              ? { default_no_canvas: obj.default_no_canvas }
              : {}),
            ...(typeof obj.base_url === "string" && obj.base_url.trim()
              ? { base_url: obj.base_url.trim().replace(/\/+$/, "") }
              : {}),
          };
          return { path: candidate, dir: current, config: clean };
        }
      } catch {
        return null;
      }
    }
    if (current === root) {
      return null;
    }
    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function saveLocalProjectConfig(dir: string, config: LocalProjectConfig): string {
  const target = join(resolve(dir), PROJECT_CONFIG_FILENAME);
  mkdirSync(dirname(target), { recursive: true });
  // 严格只保留非敏感项目元数据，确保 `.gamejoy.json` 可安全提交 Git。
  const safe: LocalProjectConfig = {
    ...(config.project_id ? { project_id: config.project_id } : {}),
    ...(config.project_name ? { project_name: config.project_name } : {}),
    ...(config.engine ? { engine: config.engine } : {}),
    ...(config.asset_dir ? { asset_dir: config.asset_dir } : {}),
    ...(config.use_style_profile !== undefined
      ? { use_style_profile: Boolean(config.use_style_profile) }
      : {}),
    ...(config.default_no_canvas !== undefined
      ? { default_no_canvas: Boolean(config.default_no_canvas) }
      : {}),
    ...(config.base_url ? { base_url: config.base_url.replace(/\/+$/, "") } : {}),
  };
  writeFileSync(target, `${JSON.stringify(safe, null, 2)}\n`, "utf-8");
  return target;
}

export function loadManifest(manifestPath: string, projectId: string): GameJoyManifest {
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf-8"));
      if (parsed && typeof parsed === "object" && parsed.items && typeof parsed.items === "object") {
        return {
          version: 1,
          project_id: String(parsed.project_id || projectId),
          updated_at: String(parsed.updated_at || new Date().toISOString()),
          items: parsed.items as Record<string, ManifestEntry>,
        };
      }
    } catch {
      // 损坏清单不阻塞新同步，重建空清单
    }
  }
  return {
    version: 1,
    project_id: projectId,
    updated_at: new Date().toISOString(),
    items: {},
  };
}

export function saveManifest(manifestPath: string, manifest: GameJoyManifest): void {
  mkdirSync(dirname(manifestPath), { recursive: true });
  manifest.updated_at = new Date().toISOString();
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
}
