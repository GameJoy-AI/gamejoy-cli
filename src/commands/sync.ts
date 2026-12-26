import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { flagBool, flagString, type ParsedArgs } from "../args.js";
import { DEFAULT_BASE_URL } from "../config.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, logStderr, writeOutput } from "../output.js";
import {
  findLocalProjectConfig,
  loadManifest,
  MANIFEST_FILENAME,
  saveLocalProjectConfig,
  saveManifest,
  type LocalProjectConfig,
} from "../project_local.js";

const VALID_ENGINES = new Set(["unity", "godot", "cocos", "web", "generic"]);
const VALID_CANVAS_TYPES = new Set(["asset", "sequence", "map", "sprite_stack", "vfx"]);

const DEFAULT_ASSET_DIR_BY_ENGINE: Record<string, string> = {
  unity: "Assets/GameJoy",
  godot: "assets/gamejoy",
  cocos: "assets/gamejoy",
  web: "public/assets/gamejoy",
  generic: "assets/gamejoy",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "model/gltf-binary": ".glb",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "application/zip": ".zip",
};

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\.{2,}/g, "_")
    .trim();
  return cleaned || fallback;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export async function handleInitCommand(
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const engineRaw = (flagString(parsed.flags, "engine") || "generic").trim().toLowerCase();
  if (!VALID_ENGINES.has(engineRaw)) {
    throw new CliError(`不支持的 --engine：${engineRaw}（可选：unity / godot / cocos / web / generic）`, {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }
  const engine = engineRaw as NonNullable<LocalProjectConfig["engine"]>;
  const whoami = await client.requestJson<Record<string, unknown>>("/api/v1/whoami");
  const project = (whoami.project || {}) as Record<string, unknown>;
  const projectId = String(project.id || "").trim();
  const projectName = String(project.name || "").trim();
  if (!projectId) {
    throw new CliError("无法解析当前项目 ID，请先登录或传入 --project <project_id>。", {
      code: "PROJECT_ID_MISSING",
      exitCode: EXIT_USAGE,
    });
  }

  const assetDir = flagString(parsed.flags, "asset-dir") || DEFAULT_ASSET_DIR_BY_ENGINE[engine];
  const useStyleProfile = flagBool(parsed.flags, "use-style-profile", false);
  const defaultNoCanvas = flagBool(parsed.flags, "no-canvas", false);
  const explicitUrl = flagString(parsed.flags, "url");

  const config: LocalProjectConfig = {
    project_id: projectId,
    project_name: projectName || undefined,
    engine,
    asset_dir: assetDir,
    use_style_profile: useStyleProfile,
    default_no_canvas: defaultNoCanvas,
    ...(explicitUrl || client.baseUrl !== DEFAULT_BASE_URL ? { base_url: client.baseUrl } : {}),
  };

  const targetDir = process.cwd();
  const configPath = saveLocalProjectConfig(targetDir, config);

  let instructionsPath: string | undefined;
  let instructionsRevision: number | undefined;
  if (flagBool(parsed.flags, "with-instructions", false)) {
    const agentSettings = await client.requestJson<Record<string, unknown>>("/api/v1/agent-settings");
    const content = String(agentSettings.content || "");
    instructionsRevision = Number(agentSettings.revision ?? 0);
    const out = resolve(targetDir, flagString(parsed.flags, "instructions-out") || "AGENTS.md");
    writeFileSync(out, content, "utf-8");
    instructionsPath = out;
  }

  writeOutput(
    {
      ok: true,
      config_path: configPath,
      config,
      project,
      ...(instructionsPath
        ? { instructions_path: instructionsPath, instructions_revision: instructionsRevision }
        : {}),
    },
    {
      json: jsonMode,
      formatHuman: () => {
        const lines = [
          `已初始化项目绑定：${configPath}`,
          `项目：${projectName || projectId} (${projectId})`,
          `引擎模板：${engine} · 默认素材目录：${assetDir}`,
          `默认挂载风格档案：${useStyleProfile ? "是" : "否"} · 默认画布投影：${defaultNoCanvas ? "否" : "是"}`,
        ];
        if (instructionsPath) {
          lines.push(`已同步项目指令 (rev ${instructionsRevision ?? 0}) -> ${instructionsPath}`);
        }
        return lines.join("\n");
      },
    },
  );
}

export async function handleCanvasCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub && sub !== "list") {
    throw new CliError(`未知 canvas 子命令：${sub}（仅支持 list）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }
  const targetType = flagString(parsed.flags, "type")?.trim();
  if (targetType && !VALID_CANVAS_TYPES.has(targetType)) {
    throw new CliError(
      `不支持的 --type：${targetType}（可选：asset / sequence / map / sprite_stack / vfx）`,
      { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
    );
  }
  const data = await client.requestJson<{
    project_id: string;
    groups: Array<Record<string, unknown>>;
    nodes: Array<Record<string, unknown>>;
    total_nodes: number;
  }>("/api/v1/canvas", {
    query: {
      group: flagString(parsed.flags, "group"),
      target_type: targetType,
    },
  });
  writeOutput(data, {
    json: jsonMode,
    formatHuman: () => {
      const lines = [
        `画布分组（${data.groups.length}）：${data.groups.map((g) => String(g.title)).join(" / ") || "(无)"}`,
        `匹配节点（${data.total_nodes}）：`,
      ];
      for (const n of data.nodes) {
        const groupBadge = n.group_title ? `[${n.group_title}] ` : "";
        lines.push(`  - ${groupBadge}(${n.target_type}) ${n.target_id}  ${n.name || "-"}`);
      }
      if (!data.nodes.length) lines.push("  (暂无匹配节点)");
      return lines.join("\n");
    },
  });
}

export async function handlePullCommand(
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const groupFilter = flagString(parsed.flags, "group");
  const dryRun = flagBool(parsed.flags, "dry-run", false);
  const force = flagBool(parsed.flags, "force", false);
  const quiet = flagBool(parsed.flags, "quiet", false);

  const foundLocal = findLocalProjectConfig();
  const explicitOutDir = flagString(parsed.flags, "out-dir") || flagString(parsed.flags, "out");
  const outDir = explicitOutDir
    ? resolve(explicitOutDir)
    : foundLocal?.config.asset_dir
      ? resolve(foundLocal.dir, foundLocal.config.asset_dir)
      : resolve(process.cwd(), "assets", "gamejoy");

  const canvas = await client.requestJson<{
    project_id: string;
    groups: Array<Record<string, unknown>>;
    nodes: Array<Record<string, unknown>>;
    total_nodes: number;
  }>("/api/v1/canvas", {
    query: {
      group: groupFilter,
      target_type: "asset",
    },
  });

  const manifestPath = join(outDir, MANIFEST_FILENAME);
  const manifest = loadManifest(manifestPath, canvas.project_id);
  const usedPaths = new Set<string>();

  const results: Array<{
    asset_id: string;
    name: string;
    group_title: string | null;
    local_path: string;
    status: "downloaded" | "skipped" | "would_download";
    bytes?: number;
    checksum_sha256?: string;
  }> = [];

  let downloadedCount = 0;
  let skippedCount = 0;

  for (const node of canvas.nodes) {
    if (node.target_type !== "asset") continue;
    const assetId = String(node.target_id);
    const rawName = String(node.name || assetId);
    const mimeType = String(node.mime_type || "");
    const groupTitle = typeof node.group_title === "string" && node.group_title.trim() ? node.group_title.trim() : null;
    const remoteSha = String(node.checksum_sha256 || "").trim();
    const remoteSize = Number(node.size_bytes ?? 0);
    const downloadUrl = String(node.download_url || `/api/v1/assets/${encodeURIComponent(assetId)}/download`);

    let fileName = sanitizeSegment(basename(rawName), assetId);
    if (!extname(fileName) && EXT_BY_MIME[mimeType]) {
      fileName = `${fileName}${EXT_BY_MIME[mimeType]}`;
    }

    const subFolder = !groupFilter && groupTitle ? sanitizeSegment(groupTitle, "group") : "";
    let targetPath = subFolder ? join(outDir, subFolder, fileName) : join(outDir, fileName);
    if (usedPaths.has(targetPath)) {
      const ext = extname(fileName);
      const stem = ext ? fileName.slice(0, -ext.length) : fileName;
      const disambiguated = `${stem}_${assetId.slice(0, 8)}${ext}`;
      targetPath = subFolder ? join(outDir, subFolder, disambiguated) : join(outDir, disambiguated);
    }
    usedPaths.add(targetPath);

    const relPath = relative(outDir, targetPath).replace(/\\/g, "/");
    let unchanged = false;
    if (!force && existsSync(targetPath)) {
      if (remoteSha) {
        try {
          if (sha256File(targetPath) === remoteSha) {
            unchanged = true;
          }
        } catch {
          unchanged = false;
        }
      } else {
        const prev = manifest.items[assetId];
        if (prev && prev.local_path === relPath && remoteSize > 0 && statSync(targetPath).size === remoteSize) {
          unchanged = true;
        }
      }
    }

    if (unchanged) {
      skippedCount += 1;
      results.push({
        asset_id: assetId,
        name: rawName,
        group_title: groupTitle,
        local_path: targetPath,
        status: "skipped",
        checksum_sha256: remoteSha || undefined,
      });
      continue;
    }

    if (dryRun) {
      results.push({
        asset_id: assetId,
        name: rawName,
        group_title: groupTitle,
        local_path: targetPath,
        status: "would_download",
        checksum_sha256: remoteSha || undefined,
      });
      continue;
    }

    if (!quiet) {
      logStderr(`正在拉取 ${relPath} (${assetId}) …`);
    }
    const dl = await client.downloadPath(downloadUrl, targetPath);
    const localSha = remoteSha || sha256File(targetPath);
    downloadedCount += 1;
    manifest.items[assetId] = {
      key: assetId,
      asset_id: assetId,
      local_path: relPath,
      checksum_sha256: localSha,
      kind: String(node.kind || ""),
      mime_type: mimeType || undefined,
      size_bytes: dl.bytes,
      group_title: groupTitle,
      source: "pull",
      updated_at: new Date().toISOString(),
    };
    results.push({
      asset_id: assetId,
      name: rawName,
      group_title: groupTitle,
      local_path: targetPath,
      status: "downloaded",
      bytes: dl.bytes,
      checksum_sha256: localSha,
    });
  }

  if (!dryRun) {
    mkdirSync(outDir, { recursive: true });
    saveManifest(manifestPath, manifest);
  }

  const summary = {
    project_id: canvas.project_id,
    out_dir: outDir,
    manifest_path: manifestPath,
    dry_run: dryRun,
    downloaded: downloadedCount,
    skipped: skippedCount,
    would_download: dryRun ? results.filter((r) => r.status === "would_download").length : 0,
    total: results.length,
    items: results,
  };

  writeOutput(summary, {
    json: jsonMode,
    formatHuman: () => {
      if (dryRun) {
        return `预演完成（未写入本地）：待下载 ${summary.would_download} 项，跳过未变更 ${skippedCount} 项（目标目录：${outDir}）`;
      }
      return `同步完成：下载 ${downloadedCount} 项，跳过未变更 ${skippedCount} 项\n目录：${outDir}\n清单：${manifestPath}`;
    },
  });
}
