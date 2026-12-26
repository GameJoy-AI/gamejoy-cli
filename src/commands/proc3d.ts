import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  flagBool,
  flagInt,
  flagJson,
  flagString,
  flagStrings,
  requireString,
  type ParsedArgs,
} from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, logStderr, writeOutput } from "../output.js";

export async function handleProc3dCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "catalog") {
    const catalog = flagString(parsed.flags, "catalog") || "overview";
    const kind = flagString(parsed.flags, "kind");
    const tags = flagStrings(parsed.flags, "tags");
    const query = flagString(parsed.flags, "query") || parsed.positionals[0];
    const limit = flagInt(parsed.flags, "limit") ?? 30;
    const offset = flagInt(parsed.flags, "offset") ?? 0;

    const data = await client.requestJson<Record<string, unknown>>("/api/v1/procedural-3d/catalog", {
      query: {
        catalog: kind || tags.length || query ? (catalog === "overview" ? "nature" : catalog) : catalog,
        kind,
        tags: tags.length ? tags : undefined,
        query,
        limit,
        offset,
      },
    });
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () => {
        if (data.catalog === "overview") {
          const nature = (data.nature_library || {}) as Record<string, unknown>;
          const kinds = (Array.isArray(nature.kinds) ? nature.kinds : []) as Array<Record<string, unknown>>;
          const lines = [
            `内置程序化自然模型库：共 ${nature.total_assets} 种，覆盖 ${nature.kind_count} 大类`,
            ...kinds.map((k) => `  - ${k.label_zh} (${k.kind}): ${k.count}`),
            "",
            "示例检索：gamejoy proc3d catalog --kind 树木 --query Cherry",
            "示例直出：gamejoy proc3d build --species \"Cherry Bloom\" -o ./cherry.glb",
          ];
          return lines.join("\n");
        }
        if (data.catalog === "nature") {
          const items = (Array.isArray(data.items) ? data.items : []) as Array<Record<string, unknown>>;
          const lines = [
            `匹配 ${data.total_matched} 种（展示 ${items.length} 条，offset=${data.offset}）：`,
            ...items.map(
              (item) =>
                `  - ${item.name} [${item.kind}] (${item.botanicalName || "-"}) variants=${JSON.stringify(item.variants || [])}`,
            ),
          ];
          return lines.join("\n");
        }
        return JSON.stringify(data, null, 2);
      },
    });
    return;
  }

  if (sub === "build") {
    const species = flagString(parsed.flags, "species");
    const filePath = flagString(parsed.flags, "file");
    if (!species && !filePath) {
      throw new CliError(
        "请指定 --species \"<英文物种名>\"（如 \"Cherry Bloom\"）或 -f <model.ts> 自定义源码文件。",
        { code: "MISSING_ARGUMENT", exitCode: EXIT_USAGE },
      );
    }
    if (species && filePath) {
      throw new CliError("--species 与 --file 只能二选一。", {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }

    let sourceCode: string | undefined;
    if (filePath) {
      if (!existsSync(filePath)) {
        throw new CliError(`找不到本地源码文件：${filePath}`, {
          code: "FILE_NOT_FOUND",
          exitCode: EXIT_USAGE,
        });
      }
      sourceCode = readFileSync(filePath, "utf-8");
    }

    const noCanvas = flagBool(parsed.flags, "no-canvas", false);
    const inspectionOut = flagString(parsed.flags, "inspection-out");
    const quiet = flagBool(parsed.flags, "quiet", false);
    const refs = flagStrings(parsed.flags, "ref");
    const refIds: string[] = [];
    for (const ref of refs) {
      const { assetId } = await client.resolveAssetInput(ref, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      refIds.push(assetId);
    }

    if (!quiet) {
      logStderr(
        species
          ? `正在沙盒编译内置 3D 物种「${species}」…`
          : `正在沙盒编译自定义 Three.js 模型「${filePath}」…`,
      );
    }

    const res = await client.requestJson<Record<string, unknown>>("/api/v1/procedural-3d/models", {
      method: "POST",
      body: {
        ...(flagString(parsed.flags, "name") ? { name: flagString(parsed.flags, "name") } : {}),
        ...(species ? { species } : {}),
        ...(flagString(parsed.flags, "variant") ? { variant: flagString(parsed.flags, "variant") } : {}),
        ...(flagInt(parsed.flags, "resolution") ? { resolution: flagInt(parsed.flags, "resolution") } : {}),
        ...(sourceCode ? { source_code: sourceCode } : {}),
        ...(flagString(parsed.flags, "summary") ? { prompt_summary: flagString(parsed.flags, "summary") } : {}),
        ...(refIds.length ? { reference_asset_ids: refIds } : {}),
        auto_ground: !flagBool(parsed.flags, "no-auto-ground", false),
        seed: flagInt(parsed.flags, "seed") ?? 1,
        place_on_canvas: noCanvas ? false : true,
        include_inspection_base64: Boolean(inspectionOut),
      },
    });

    const outPath = flagString(parsed.flags, "out");
    const coverOut = flagString(parsed.flags, "cover-out");
    const downloads: Record<string, { path: string; bytes: number }> = {};

    if (outPath && typeof res.asset_id === "string") {
      downloads.glb = await client.downloadAsset(res.asset_id, outPath);
    }
    if (coverOut && typeof res.cover_asset_id === "string") {
      downloads.cover = await client.downloadAsset(res.cover_asset_id, coverOut);
    }
    if (inspectionOut && typeof res.inspection_png_base64 === "string") {
      const pngBuf = Buffer.from(res.inspection_png_base64, "base64");
      mkdirSync(dirname(inspectionOut), { recursive: true });
      writeFileSync(inspectionOut, pngBuf);
      downloads.inspection_2x2 = { path: inspectionOut, bytes: pngBuf.byteLength };
      delete res.inspection_png_base64;
    }

    const output = Object.keys(downloads).length ? { ...res, downloaded_files: downloads } : res;
    writeOutput(output, {
      json: jsonMode,
      formatHuman: () => {
        const metrics = (res.metrics || {}) as Record<string, unknown>;
        const bb = (metrics.bounding_box || {}) as Record<string, unknown>;
        const lines = [
          `编译成功：${res.name} (asset_id=${res.asset_id})`,
          `规格：${metrics.triangle_count ?? "-"} 三角面 · ${bb.width ?? "-"}×${bb.height ?? "-"}×${bb.depth ?? "-"}m · ${res.size_bytes} bytes`,
          `画布显示：${res.added_to_canvas ? "已落位画布" : "仅入素材库"}`,
        ];
        if (downloads.glb) lines.push(`GLB 已下载：${downloads.glb.path}`);
        if (downloads.cover) lines.push(`封面已下载：${downloads.cover.path}`);
        if (downloads.inspection_2x2) lines.push(`2×2 棚拍图已保存：${downloads.inspection_2x2.path}`);
        return lines.join("\n");
      },
    });
    return;
  }

  if (sub === "update") {
    const assetId = requireString(parsed.positionals[0], "<asset_id>");
    const filePath = flagString(parsed.flags, "file");
    const patches = flagJson<Array<Record<string, unknown>>>(parsed.flags, "patches-json");
    if (!filePath && !patches) {
      throw new CliError(
        "请提供 -f <model.ts>（全量源码）或 --patches-json '[{\"old_str\":\"...\",\"new_str\":\"...\"}]'（局部替换补丁）。",
        { code: "MISSING_ARGUMENT", exitCode: EXIT_USAGE },
      );
    }
    if (filePath && patches) {
      throw new CliError("--file 与 --patches-json 只能二选一。", {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }
    let sourceCode: string | undefined;
    if (filePath) {
      if (!existsSync(filePath)) {
        throw new CliError(`找不到本地源码文件：${filePath}`, {
          code: "FILE_NOT_FOUND",
          exitCode: EXIT_USAGE,
        });
      }
      sourceCode = readFileSync(filePath, "utf-8");
    }

    const mode = (flagString(parsed.flags, "mode") || "in_place").trim();
    if (mode !== "in_place" && mode !== "fork") {
      throw new CliError(`不支持的 --mode：${mode}（可选：in_place / fork）`, {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }

    const noCanvas = flagBool(parsed.flags, "no-canvas", false);
    const inspectionOut = flagString(parsed.flags, "inspection-out");
    const quiet = flagBool(parsed.flags, "quiet", false);
    const refs = flagStrings(parsed.flags, "ref");
    const refIds: string[] = [];
    for (const ref of refs) {
      const { assetId: uploadedRefId } = await client.resolveAssetInput(ref, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      refIds.push(uploadedRefId);
    }

    if (!quiet) {
      logStderr(
        `正在沙盒更新程序化 3D 模型 ${assetId}（mode=${mode}）…`,
      );
    }

    const body: Record<string, unknown> = {
      mode,
      ...(flagString(parsed.flags, "name") ? { name: flagString(parsed.flags, "name") } : {}),
      ...(sourceCode ? { source_code: sourceCode } : {}),
      ...(patches ? { patches } : {}),
      ...(flagString(parsed.flags, "summary") ? { prompt_summary: flagString(parsed.flags, "summary") } : {}),
      ...(refIds.length ? { reference_asset_ids: refIds } : {}),
      ...(parsed.flags["no-auto-ground"] !== undefined
        ? { auto_ground: !flagBool(parsed.flags, "no-auto-ground", false) }
        : {}),
      ...(flagInt(parsed.flags, "seed") !== undefined ? { seed: flagInt(parsed.flags, "seed") } : {}),
      place_on_canvas: noCanvas ? false : true,
      include_inspection_base64: Boolean(inspectionOut),
    };

    const res = await client.requestJson<Record<string, unknown>>(
      `/api/v1/procedural-3d/models/${encodeURIComponent(assetId)}/update`,
      { method: "POST", body },
    );

    const outPath = flagString(parsed.flags, "out");
    const coverOut = flagString(parsed.flags, "cover-out");
    const downloads: Record<string, { path: string; bytes: number }> = {};

    if (outPath && typeof res.asset_id === "string") {
      downloads.glb = await client.downloadAsset(res.asset_id, outPath);
    }
    if (coverOut && typeof res.cover_asset_id === "string") {
      downloads.cover = await client.downloadAsset(res.cover_asset_id, coverOut);
    }
    if (inspectionOut && typeof res.inspection_png_base64 === "string") {
      const pngBuf = Buffer.from(res.inspection_png_base64, "base64");
      mkdirSync(dirname(inspectionOut), { recursive: true });
      writeFileSync(inspectionOut, pngBuf);
      downloads.inspection_2x2 = { path: inspectionOut, bytes: pngBuf.byteLength };
      delete res.inspection_png_base64;
    }

    const output = Object.keys(downloads).length ? { ...res, downloaded_files: downloads } : res;
    writeOutput(output, {
      json: jsonMode,
      formatHuman: () => {
        const lines = [
          `更新成功：${res.name} v${res.revision ?? res.version_number ?? "-"} (asset_id=${res.asset_id}, mode=${res.mode})`,
          `画布状态：${res.added_to_canvas ? "已同步画布" : "仅入素材库"}`,
        ];
        if (downloads.glb) lines.push(`GLB 已下载：${downloads.glb.path}`);
        if (downloads.cover) lines.push(`封面已下载：${downloads.cover.path}`);
        if (downloads.inspection_2x2) lines.push(`2×2 棚拍图已保存：${downloads.inspection_2x2.path}`);
        return lines.join("\n");
      },
    });
    return;
  }

  if (sub === "revisions") {
    const assetId = requireString(parsed.positionals[0], "<asset_id>");
    const data = await client.requestJson<Record<string, unknown>>(
      `/api/v1/procedural-3d/models/${encodeURIComponent(assetId)}/revisions`,
    );
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () => {
        const revs = (Array.isArray(data.revisions) ? data.revisions : []) as Array<Record<string, unknown>>;
        if (!revs.length) return "该资产暂无程序化 3D 修订记录。";
        return [
          `程序化 3D 模型：${data.name || "-"} (model_id=${data.model_id || "-"}，共 ${revs.length} 个修订)`,
          ...revs.map(
            (r) =>
              `${r.is_current ? "*" : " "} v${r.revision ?? r.version_number}  asset_id=${r.asset_id}  ${r.created_at || ""}`,
          ),
        ].join("\n");
      },
    });
    return;
  }

  if (sub === "get") {
    const assetId = requireString(parsed.positionals[0], "<asset_id>");
    const version = flagInt(parsed.flags, "version");
    const data = await client.requestJson(
      `/api/v1/procedural-3d/models/${encodeURIComponent(assetId)}`,
      { query: { version_number: version } },
    );
    writeOutput(data, { json: jsonMode });
    return;
  }

  throw new CliError(`未知 proc3d 子命令：${sub}（可选：catalog / build / update / revisions / get）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
