import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  flagBool,
  flagInt,
  flagString,
  flagStrings,
  requireString,
  type ParsedArgs,
} from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_FAILED, EXIT_RETRYABLE, EXIT_USAGE, logStderr, writeOutput } from "../output.js";

const ALLOWED_MAP_EXPORT_TARGETS = new Set([
  "tiled",
  "godot",
  "unity",
  "ldtk",
  "cocos",
  "rpgmaker",
]);

export async function handleVoiceCommand(
  sub: string | undefined,
  _parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub && sub !== "list") {
    throw new CliError(`未知 voice 子命令：${sub}（仅支持 list）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }
  const data = await client.requestJson<Record<string, unknown>>("/api/v1/voices");
  writeOutput(data, {
    json: jsonMode,
    formatHuman: () => {
      const profiles = (Array.isArray(data.profiles) ? data.profiles : []) as Array<Record<string, unknown>>;
      const dicts = (Array.isArray(data.dictionaries) ? data.dictionaries : []) as Array<Record<string, unknown>>;
      const lines = [
        `项目音色档案（${profiles.length}）：`,
        ...(profiles.length
          ? profiles.map(
              (p) =>
                `  - ${p.id}  ${p.name || "-"} [角色: ${p.character_name || "-"}]  lang=${p.default_language || "-"}`,
            )
          : ["  (暂无音色档案)"]),
      ];
      if (dicts.length) {
        lines.push(`发音词典（${dicts.length}）：`);
        for (const d of dicts) {
          lines.push(`  - ${d.id}  ${d.name || "-"} (${d.language || "-"})`);
        }
      }
      return lines.join("\n");
    },
  });
}

export async function handleMapCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const data = await client.requestJson<{ items: Array<Record<string, unknown>> }>("/api/v1/maps", {
      query: { limit: flagInt(parsed.flags, "limit") ?? 50 },
    });
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        data.items
          .map(
            (m) =>
              `${m.id}  ${m.name || "-"}  v${m.revision ?? "-"}  [${m.scene_type || m.grid_kind || "-"}]`,
          )
          .join("\n") || "暂无地图。",
    });
    return;
  }

  if (sub === "get") {
    const mapId = requireString(parsed.positionals[0], "<map_id>");
    const revision = flagInt(parsed.flags, "revision");
    const data = await client.requestJson<Record<string, unknown>>(
      `/api/v1/maps/${encodeURIComponent(mapId)}`,
      { query: { revision } },
    );
    const outPath = flagString(parsed.flags, "out");
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(data.document ?? data, null, 2)}\n`, "utf-8");
    }
    writeOutput(outPath ? { ...data, saved_path: outPath } : data, {
      json: jsonMode,
      formatHuman: () =>
        outPath
          ? `已导出地图文档「${data.name}」v${data.revision} -> ${outPath}`
          : `地图：${data.name} (${data.id}) v${data.revision} sha256=${data.content_sha256 || "-"}`,
    });
    return;
  }

  if (sub === "export") {
    const mapId = requireString(parsed.positionals[0], "<map_id>");
    const revision = flagInt(parsed.flags, "revision");
    const targets = flagStrings(parsed.flags, "targets").map((t) => t.toLowerCase());
    for (const t of targets) {
      if (!ALLOWED_MAP_EXPORT_TARGETS.has(t)) {
        throw new CliError(
          `不支持的地图导出引擎目标：${t}（可选：tiled / godot / unity / ldtk / cocos / rpgmaker）`,
          { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
        );
      }
    }
    const quoteBody: Record<string, unknown> = {
      ...(revision !== undefined ? { revision } : {}),
      ...(targets.length ? { targets } : {}),
    };
    const quote = await client.requestJson<Record<string, unknown>>(
      `/api/v1/maps/${encodeURIComponent(mapId)}/export-quotes`,
      { method: "POST", body: quoteBody },
    );
    if (flagBool(parsed.flags, "quote-only", false)) {
      writeOutput(quote, { json: jsonMode });
      return;
    }

    const idem = flagString(parsed.flags, "idempotency-key") || `cli-map-${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const submitted = await client.requestJson<Record<string, unknown>>(
      `/api/v1/maps/${encodeURIComponent(mapId)}/export-runs`,
      {
        method: "POST",
        idempotencyKey: idem,
        body: {
          revision: Number(quote.revision ?? revision),
          quote_id: String(quote.id),
          ...(targets.length ? { targets } : {}),
        },
      },
    );

    const outPath = flagString(parsed.flags, "out");
    const shouldWait = flagBool(parsed.flags, "wait", false) || Boolean(outPath);
    if (!shouldWait) {
      writeOutput(submitted, { json: jsonMode });
      return;
    }

    const runId = String(submitted.id);
    const timeoutMs = Math.max(10, flagInt(parsed.flags, "timeout") ?? 600) * 1000;
    const quiet = flagBool(parsed.flags, "quiet", false);
    const deadline = Date.now() + timeoutMs;
    let lastStatus = "";
    let finalRun: Record<string, unknown> = submitted;
    while (Date.now() < deadline) {
      finalRun = await client.requestJson<Record<string, unknown>>(
        `/api/v1/maps/${encodeURIComponent(mapId)}/export-runs/${encodeURIComponent(runId)}`,
      );
      const st = String(finalRun.status || "");
      if (st !== lastStatus && !quiet) {
        logStderr(`地图导出任务 ${runId} 状态：${st}`);
        lastStatus = st;
      }
      if (st === "success") break;
      if (st === "failed" || st === "cancelled") {
        throw new CliError(String(finalRun.error_message || `地图导出失败：${st}`), {
          code: "MAP_EXPORT_FAILED",
          exitCode: EXIT_FAILED,
          details: finalRun,
        });
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (String(finalRun.status || "") !== "success") {
      throw new CliError(`等待地图导出 ${runId} 超时。`, {
        code: "MAP_EXPORT_TIMEOUT",
        exitCode: EXIT_RETRYABLE,
      });
    }

    let downloaded: { path: string; bytes: number } | undefined;
    if (outPath) {
      downloaded = await client.downloadPath(
        `/api/v1/maps/${encodeURIComponent(mapId)}/export-runs/${encodeURIComponent(runId)}/download`,
        outPath,
      );
    }
    writeOutput(downloaded ? { ...finalRun, downloaded_file: downloaded } : finalRun, {
      json: jsonMode,
      formatHuman: () =>
        downloaded
          ? `地图导出完成：${runId}\n已下载：${downloaded.path} (${downloaded.bytes} bytes)`
          : `地图导出完成：${runId} (asset_id=${finalRun.asset_id || "-"})`,
    });
    return;
  }

  throw new CliError(`未知 map 子命令：${sub}（可选：list / get <map_id> / export <map_id>）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleStackCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const data = await client.requestJson<{ items: Array<Record<string, unknown>> }>(
      "/api/v1/sprite-stacks",
      { query: { limit: flagInt(parsed.flags, "limit") ?? 50 } },
    );
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        data.items
          .map((s) => `${s.id}  ${s.name || "-"}  v${s.revision ?? "-"}`)
          .join("\n") || "暂无堆叠精灵图。",
    });
    return;
  }

  if (sub === "get") {
    const stackId = requireString(parsed.positionals[0], "<stack_id>");
    const data = await client.requestJson<Record<string, unknown>>(
      `/api/v1/sprite-stacks/${encodeURIComponent(stackId)}`,
      { query: { revision: flagInt(parsed.flags, "revision") } },
    );
    const outPath = flagString(parsed.flags, "out");
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(data.document ?? data, null, 2)}\n`, "utf-8");
    }
    writeOutput(outPath ? { ...data, saved_path: outPath } : data, {
      json: jsonMode,
      formatHuman: () =>
        outPath
          ? `已导出堆叠精灵图「${data.name}」v${data.revision} -> ${outPath}`
          : `堆叠精灵图：${data.name} (${data.id}) v${data.revision}`,
    });
    return;
  }

  throw new CliError(`未知 stack 子命令：${sub}（可选：list / get <stack_id>）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleVfxCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const data = await client.requestJson<{ items: Array<Record<string, unknown>> }>("/api/v1/vfx", {
      query: { limit: flagInt(parsed.flags, "limit") ?? 50 },
    });
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        data.items
          .map((v) => `${v.id}  ${v.name || "-"}  v${v.revision ?? "-"}`)
          .join("\n") || "暂无游戏特效。",
    });
    return;
  }

  if (sub === "get") {
    const vfxId = requireString(parsed.positionals[0], "<vfx_id>");
    const data = await client.requestJson<Record<string, unknown>>(
      `/api/v1/vfx/${encodeURIComponent(vfxId)}`,
      { query: { revision: flagInt(parsed.flags, "revision") } },
    );
    const outPath = flagString(parsed.flags, "out");
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(data.document ?? data, null, 2)}\n`, "utf-8");
    }
    writeOutput(outPath ? { ...data, saved_path: outPath } : data, {
      json: jsonMode,
      formatHuman: () =>
        outPath
          ? `已导出游戏特效「${data.name}」v${data.revision} -> ${outPath}`
          : `游戏特效：${data.name} (${data.id}) v${data.revision}`,
    });
    return;
  }

  throw new CliError(`未知 vfx 子命令：${sub}（可选：list / get <vfx_id>）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleModelCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub !== "convert") {
    throw new CliError(`未知 model 子命令：${sub || "(空)"}（仅支持 convert）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }
  const input = requireString(parsed.positionals[0], "<glb_asset_or_file>");
  const to = requireString(flagString(parsed.flags, "to"), "--to <fbx|obj>").toLowerCase();
  const operation = to === "fbx" ? "convert_fbx" : to === "obj" ? "convert_obj" : "";
  if (!operation) {
    throw new CliError(`不支持的目标格式：${to}（可选：fbx / obj）`, {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);
  const { assetId } = await client.resolveAssetInput(input, {
    placeOnCanvas: noCanvas ? false : undefined,
    quiet,
  });
  const resolved = await client.resolveProviderAndModel("model_3d_generation", {
    provider: flagString(parsed.flags, "provider"),
    model: flagString(parsed.flags, "model"),
    requiredOperation: operation,
    quiet,
  });
  const payload = {
    job_type: "model_3d_transform",
    provider: resolved.provider,
    model: resolved.model,
    parameters: {
      source_asset_id: assetId,
      operation,
    },
  };
  if (flagBool(parsed.flags, "quote-only", false)) {
    const quote = await client.createQuote(payload);
    writeOutput(quote, { json: jsonMode });
    return;
  }
  const outPath = flagString(parsed.flags, "out");
  const shouldWait = flagBool(parsed.flags, "wait", false) || Boolean(outPath);
  const submitted = await client.submitJob(payload, {
    noCanvas,
    maxCredits: flagInt(parsed.flags, "max-credits"),
    quoteId: flagString(parsed.flags, "quote-id"),
    idempotencyKey: flagString(parsed.flags, "idempotency-key"),
  });
  if (!shouldWait) {
    writeOutput(submitted, { json: jsonMode });
    return;
  }
  const finished = await client.waitForJob(String(submitted.id), {
    timeoutSeconds: flagInt(parsed.flags, "timeout") ?? 600,
    quiet,
  });
  const downloads: Array<{ asset_id: string; path: string; bytes: number }> = [];
  if (outPath) {
    const outputs = (Array.isArray(finished.output_assets) ? finished.output_assets : []) as Array<
      Record<string, unknown>
    >;
    if (outputs.length > 0 && typeof outputs[0].id === "string") {
      downloads.push({
        asset_id: outputs[0].id,
        ...(await client.downloadAsset(outputs[0].id, outPath)),
      });
    }
  }
  writeOutput(downloads.length ? { ...finished, downloaded_files: downloads } : finished, {
    json: jsonMode,
  });
}
