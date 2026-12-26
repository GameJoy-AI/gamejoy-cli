import { flagBool, flagInt, flagString, requireString, type ParsedArgs } from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, writeOutput } from "../output.js";

export async function handleAssetCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub === "upload") {
    const localPath = requireString(parsed.positionals[0], "<local_file>");
    const noCanvas = flagBool(parsed.flags, "no-canvas", false);
    const result = await client.uploadFile(localPath, {
      placeOnCanvas: noCanvas ? false : undefined,
    });
    writeOutput(result, {
      json: jsonMode,
      formatHuman: () =>
        `已上传素材：${result.id} (${result.original_name || localPath})\n画布显示：${result.added_to_canvas ? "是" : "否"}`,
    });
    return;
  }

  if (!sub || sub === "list") {
    const data = await client.requestJson<{ items: Array<Record<string, unknown>>; total: number }>(
      "/api/v1/assets",
      {
        query: {
          page: flagInt(parsed.flags, "page") ?? 1,
          page_size: flagInt(parsed.flags, "limit") ?? 24,
          search: flagString(parsed.flags, "search"),
        },
      },
    );
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        data.items
          .map((a) => `${a.id}  [${a.kind || a.mime_type}]  ${a.original_name || ""}`)
          .join("\n") || "暂无素材。",
    });
    return;
  }

  if (sub === "get") {
    const assetId = requireString(parsed.positionals[0], "<asset_id>");
    const asset = await client.requestJson<Record<string, unknown>>(
      `/api/v1/assets/${encodeURIComponent(assetId)}`,
    );
    writeOutput(asset, { json: jsonMode });
    return;
  }

  if (sub === "download") {
    const assetId = requireString(parsed.positionals[0], "<asset_id>");
    const outPath = requireString(flagString(parsed.flags, "out"), "-o / --out <local_path>");
    const dl = await client.downloadAsset(assetId, outPath);
    writeOutput(
      { ok: true, asset_id: assetId, local_path: dl.path, size_bytes: dl.bytes },
      {
        json: jsonMode,
        formatHuman: () => `已下载 ${assetId} -> ${dl.path} (${dl.bytes} bytes)`,
      },
    );
    return;
  }

  if (sub === "check") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const noCanvas = flagBool(parsed.flags, "no-canvas", false);
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet: flagBool(parsed.flags, "quiet", false),
    });
    const job = await client.submitJob(
      { job_type: "asset_quality_check", parameters: { asset_id: assetId } },
      { noCanvas: true, idempotencyKey: flagString(parsed.flags, "idempotency-key") },
    );
    const finalJob = flagBool(parsed.flags, "wait", true)
      ? await client.waitForJob(String(job.id), { quiet: flagBool(parsed.flags, "quiet", false) })
      : job;
    writeOutput(finalJob, { json: jsonMode });
    return;
  }

  if (sub === "export") {
    const assetIds = parsed.positionals.map((s) => s.trim()).filter(Boolean);
    if (!assetIds.length) {
      throw new CliError("请至少传入一个 <asset_id> 用于打包导出。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    const preset = (flagString(parsed.flags, "preset") || "generic").trim().toLowerCase();
    if (!["generic", "unity", "godot"].includes(preset)) {
      throw new CliError(`不支持的导出预设：${preset}（可选：generic / unity / godot）`, {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }
    const packageName = flagString(parsed.flags, "name") || "gamejoy-export";
    const payload = {
      job_type: "project_export_package",
      parameters: {
        asset_ids: assetIds,
        preset,
        package_name: packageName,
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
      noCanvas: flagBool(parsed.flags, "no-canvas", true),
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
      quiet: flagBool(parsed.flags, "quiet", false),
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
    return;
  }

  throw new CliError(`未知 asset 子命令：${sub}（可选：upload / list / get / download / check / export）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
