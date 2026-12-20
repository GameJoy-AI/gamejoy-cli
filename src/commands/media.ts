import { readFileSync } from "node:fs";
import {
  flagBool,
  flagInt,
  flagJson,
  flagNumber,
  flagString,
  flagStrings,
  requireString,
  type ParsedArgs,
} from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_FAILED, EXIT_RETRYABLE, EXIT_USAGE, logStderr, writeOutput } from "../output.js";

async function submitAndMaybeWait(
  client: GameJoyApiClient,
  jobType: string,
  parameters: Record<string, unknown>,
  parsed: ParsedArgs,
  jsonMode?: boolean,
): Promise<void> {
  if (flagBool(parsed.flags, "quote-only", false)) {
    const quote = await client.createQuote({ job_type: jobType, parameters });
    writeOutput(quote, { json: jsonMode });
    return;
  }
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const outPath = flagString(parsed.flags, "out");
  const shouldWait = flagBool(parsed.flags, "wait", false) || Boolean(outPath);
  const submitted = await client.submitJob(
    { job_type: jobType, parameters },
    {
      noCanvas,
      maxCredits: flagInt(parsed.flags, "max-credits"),
      quoteId: flagString(parsed.flags, "quote-id"),
      idempotencyKey: flagString(parsed.flags, "idempotency-key"),
    },
  );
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
    if (outputs.length === 1) {
      const aid = String(outputs[0].id);
      downloads.push({ asset_id: aid, ...(await client.downloadAsset(aid, outPath)) });
    } else if (outputs.length > 1) {
      const dot = outPath.lastIndexOf(".");
      for (let i = 0; i < outputs.length; i += 1) {
        const aid = String(outputs[i].id);
        const target =
          dot > 0 ? `${outPath.slice(0, dot)}_${i + 1}${outPath.slice(dot)}` : `${outPath}_${i + 1}`;
        downloads.push({ asset_id: aid, ...(await client.downloadAsset(aid, target)) });
      }
    }
  }
  writeOutput(downloads.length ? { ...finished, downloaded_files: downloads } : finished, {
    json: jsonMode,
  });
}

export async function handleImageCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);
  const extra = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};

  if (sub === "bg-remove") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const method = flagString(parsed.flags, "method") || "color_key";
    const params: Record<string, unknown> = {
      method,
      ...(method === "color_key"
        ? {
            key_mode: flagString(parsed.flags, "key-mode") || "solid",
            background_color: flagString(parsed.flags, "background-color") || "auto",
            ...(flagInt(parsed.flags, "tolerance") !== undefined
              ? { tolerance: flagInt(parsed.flags, "tolerance") }
              : {}),
            ...(flagBool(parsed.flags, "contiguous", false) ? { contiguous: true } : {}),
            ...(flagBool(parsed.flags, "defringe", false) ? { defringe: true } : {}),
          }
        : {}),
      ...extra,
    };
    await submitAndMaybeWait(
      client,
      "background_remove",
      { input_asset_id: assetId, parameters: params },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "pixel-fix") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const rawMode = flagString(parsed.flags, "mode") || "full";
    const mode = rawMode === "accurate" ? "full" : rawMode;
    const params: Record<string, unknown> = {
      source_asset_id: assetId,
      mode,
      output_scale: flagInt(parsed.flags, "scale") ?? 1,
      ...(flagInt(parsed.flags, "colors") !== undefined
        ? { k_colors: flagInt(parsed.flags, "colors") }
        : {}),
      ...(flagNumber(parsed.flags, "step") !== undefined
        ? { force_step: flagNumber(parsed.flags, "step") }
        : {}),
      ...extra,
    };
    await submitAndMaybeWait(client, "pixel_art_fix", params, parsed, jsonMode);
    return;
  }

  if (sub === "upscale") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const params: Record<string, unknown> = {
      ...(flagInt(parsed.flags, "scale") !== undefined ? { scale: flagInt(parsed.flags, "scale") } : {}),
      ...(flagString(parsed.flags, "style") ? { style: flagString(parsed.flags, "style") } : {}),
      ...extra,
    };
    await submitAndMaybeWait(
      client,
      "image_upscale",
      { input_asset_id: assetId, parameters: params },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "process") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const operation = requireString(flagString(parsed.flags, "op") || flagString(parsed.flags, "operation"), "--op");
    await submitAndMaybeWait(
      client,
      "image_post_process",
      { source_asset_id: assetId, operation, ...extra },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "crop") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const x = flagInt(parsed.flags, "x");
    const y = flagInt(parsed.flags, "y");
    const width = flagInt(parsed.flags, "width");
    const height = flagInt(parsed.flags, "height");
    if (x === undefined || y === undefined || width === undefined || height === undefined) {
      throw new CliError("裁切需要同时提供 --x、--y、--width、--height 四个整数参数。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    const res = await client.requestJson<Record<string, unknown>>("/api/v1/images/crop", {
      method: "POST",
      body: {
        source_asset_id: assetId,
        x,
        y,
        width,
        height,
        place_on_canvas: noCanvas ? false : true,
      },
    });
    const outPath = flagString(parsed.flags, "out");
    const assetObj = (res.asset || {}) as Record<string, unknown>;
    if (outPath && typeof assetObj.id === "string") {
      const dl = await client.downloadAsset(assetObj.id, outPath);
      res.downloaded_file = dl;
    }
    writeOutput(res, { json: jsonMode });
    return;
  }

  if (sub === "transform") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const transform = requireString(
      flagString(parsed.flags, "op") || flagString(parsed.flags, "transform"),
      "--op <flip_horizontal|flip_vertical|rotate_cw|rotate_ccw>",
    );
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const res = await client.requestJson<Record<string, unknown>>("/api/v1/images/transform", {
      method: "POST",
      body: {
        source_asset_id: assetId,
        transform,
        place_on_canvas: noCanvas ? false : true,
      },
    });
    const outPath = flagString(parsed.flags, "out");
    const assetObj = (res.asset || {}) as Record<string, unknown>;
    if (outPath && typeof assetObj.id === "string") {
      const dl = await client.downloadAsset(assetObj.id, outPath);
      res.downloaded_file = dl;
    }
    writeOutput(res, { json: jsonMode });
    return;
  }

  if (sub === "slice-grid") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const cols = flagInt(parsed.flags, "cols");
    const rows = flagInt(parsed.flags, "rows");
    if (!cols || !rows) {
      throw new CliError("宫格切图需要同时提供 --cols 和 --rows。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const res = await client.requestJson<Record<string, unknown>>("/api/v1/images/slice-grid", {
      method: "POST",
      body: {
        source_asset_id: assetId,
        cols,
        rows,
        output_mode: flagString(parsed.flags, "mode") || "assets",
        sequence_fps: flagInt(parsed.flags, "fps") ?? 8,
        remove_background: flagBool(parsed.flags, "remove-bg", false),
        place_on_canvas: noCanvas ? false : true,
        ...(flagString(parsed.flags, "name") ? { sequence_name: flagString(parsed.flags, "name") } : {}),
        ...(flagInt(parsed.flags, "output-size")
          ? { output_size: flagInt(parsed.flags, "output-size") }
          : {}),
        ...extra,
      },
    });
    writeOutput(res, { json: jsonMode });
    return;
  }

  throw new CliError(
    `未知 image 子命令：${sub || "(空)"}（可选：bg-remove / pixel-fix / upscale / crop / transform / slice-grid / process）`,
    { code: "UNKNOWN_SUBCOMMAND", exitCode: EXIT_USAGE },
  );
}

export async function handleBoardCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);
  const extra = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};

  if (sub === "detect" || sub === "refine") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const whoami = await client.requestJson<Record<string, unknown>>("/api/v1/whoami");
    const projectId = String(((whoami.project || {}) as Record<string, unknown>).id || "");
    const suffix = sub === "detect" ? "regions" : "refine";
    const res = await client.requestJson<Record<string, unknown>>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/asset-board/${suffix}`,
      { method: "POST", body: extra },
    );
    writeOutput(res, { json: jsonMode });
    return;
  }

  if (sub === "cutout") {
    const input = requireString(parsed.positionals[0], "<asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    await submitAndMaybeWait(
      client,
      "asset_board_cutout",
      { input_asset_id: assetId, parameters: extra },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "export") {
    if (!Object.keys(extra).length) {
      throw new CliError("`gamejoy board export` 需要通过 --params-json 提供 cutout_asset_id 与 components。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    await submitAndMaybeWait(client, "asset_board_export", extra, parsed, jsonMode);
    return;
  }

  throw new CliError(`未知 board 子命令：${sub || "(空)"}（可选：detect / refine / cutout / export）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleSequenceCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);
  const extra = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};

  if (!sub || sub === "list") {
    const data = await client.requestJson("/api/v1/sequences", {
      query: { limit: flagInt(parsed.flags, "limit") ?? 30 },
    });
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "get") {
    const seqId = requireString(parsed.positionals[0], "<sequence_id>");
    const data = await client.requestJson(`/api/v1/sequences/${encodeURIComponent(seqId)}`);
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "from-video") {
    const input = requireString(parsed.positionals[0], "<video_asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    await submitAndMaybeWait(
      client,
      "sequence_video_to_frames",
      {
        video_asset_id: assetId,
        ...(flagInt(parsed.flags, "fps") !== undefined ? { fps: flagInt(parsed.flags, "fps") } : {}),
        ...(flagBool(parsed.flags, "remove-bg", false) ? { remove_background: true } : {}),
        ...extra,
      },
      parsed,
      jsonMode,
    );
    return;
  }
  if (sub === "mirror") {
    const seqId = requireString(parsed.positionals[0], "<sequence_id>");
    const data = await client.requestJson(`/api/v1/sequences/${encodeURIComponent(seqId)}/mirror`, {
      method: "POST",
      body: {
        ...(flagString(parsed.flags, "name") ? { name: flagString(parsed.flags, "name") } : {}),
        ...(flagString(parsed.flags, "direction") ? { direction: flagString(parsed.flags, "direction") } : {}),
        place_on_canvas: noCanvas ? false : true,
      },
    });
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "clean" || sub === "export-frames" || sub === "export-spine") {
    const seqId = requireString(parsed.positionals[0], "<sequence_id>");
    const jobType =
      sub === "clean"
        ? "sequence_clean"
        : sub === "export-frames"
          ? "sequence_export_frames"
          : "sequence_export_spine";
    await submitAndMaybeWait(
      client,
      jobType,
      { sequence_id: seqId, parameters: extra },
      parsed,
      jsonMode,
    );
    return;
  }
  throw new CliError(
    `未知 seq 子命令：${sub}（可选：list / get / from-video / clean / mirror / export-frames / export-spine）`,
    { code: "UNKNOWN_SUBCOMMAND", exitCode: EXIT_USAGE },
  );
}

export async function handleMotionCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub === "poses") {
    const data = await client.requestJson("/api/v1/motion/pose-guides");
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "list") {
    const data = await client.requestJson("/api/v1/motion/runs", {
      query: {
        source_asset_id: flagString(parsed.flags, "source-asset-id"),
        limit: flagInt(parsed.flags, "limit") ?? 10,
      },
    });
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "status" || sub === "get") {
    const runId = requireString(parsed.positionals[0], "<run_id>");
    const data = await client.requestJson(`/api/v1/motion/runs/${encodeURIComponent(runId)}`);
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "cancel") {
    const runId = requireString(parsed.positionals[0], "<run_id>");
    const data = await client.requestJson(`/api/v1/motion/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
    });
    writeOutput(data, { json: jsonMode });
    return;
  }
  if (sub === "wait") {
    const runId = requireString(parsed.positionals[0], "<run_id>");
    const result = await waitForMotionRun(
      client,
      runId,
      flagInt(parsed.flags, "timeout") ?? 900,
      flagBool(parsed.flags, "quiet", false),
    );
    writeOutput(result, { json: jsonMode });
    return;
  }
  if (sub === "run") {
    const file = flagString(parsed.flags, "file");
    let body = flagJson<Record<string, unknown>>(parsed.flags, "params-json");
    if (file) {
      body = JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>;
    }
    if (!body) {
      throw new CliError("请通过 --params-json 或 -f <config.json> 提供八向动作包参数。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    const created = await client.requestJson<Record<string, unknown>>("/api/v1/motion/runs", {
      method: "POST",
      body,
    });
    const runObj = (created.run || created) as Record<string, unknown>;
    if (flagBool(parsed.flags, "wait", false) && typeof runObj.id === "string") {
      const finished = await waitForMotionRun(
        client,
        runObj.id,
        flagInt(parsed.flags, "timeout") ?? 900,
        flagBool(parsed.flags, "quiet", false),
      );
      writeOutput(finished, { json: jsonMode });
      return;
    }
    writeOutput(created, { json: jsonMode });
    return;
  }
  throw new CliError(`未知 motion 子命令：${sub || "(空)"}（可选：poses / list / run / status / wait / cancel）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

async function waitForMotionRun(
  client: GameJoyApiClient,
  runId: string,
  timeoutSeconds: number,
  quiet: boolean,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + Math.max(10, timeoutSeconds) * 1000;
  let lastStatus = "";
  while (Date.now() < deadline) {
    const res = await client.requestJson<Record<string, unknown>>(
      `/api/v1/motion/runs/${encodeURIComponent(runId)}`,
    );
    const run = (res.run || res) as Record<string, unknown>;
    const st = String(run.status || "");
    if (st !== lastStatus && !quiet) {
      logStderr(`动作包 ${runId} 状态：${st}`);
      lastStatus = st;
    }
    if (st === "succeeded" || st === "partial_success") {
      return res;
    }
    if (st === "failed" || st === "cancelled") {
      throw new CliError(String(run.error_message || `动作包执行结束：${st}`), {
        code: st === "cancelled" ? "MOTION_RUN_CANCELLED" : "MOTION_RUN_FAILED",
        exitCode: EXIT_FAILED,
        details: res,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new CliError(`等待动作包 ${runId} 超时，请运行 \`gamejoy motion status ${runId}\` 查看。`, {
    code: "MOTION_WAIT_TIMEOUT",
    exitCode: EXIT_RETRYABLE,
  });
}

export async function handleAudioVideoCommand(
  domain: "audio" | "video",
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const extra = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);
  if (domain === "audio" && sub === "process") {
    const input = requireString(parsed.positionals[0], "<audio_asset_id>");
    await submitAndMaybeWait(
      client,
      "audio_process",
      { source_asset_id: input, ...extra },
      parsed,
      jsonMode,
    );
    return;
  }
  if (domain === "video" && sub === "transcode") {
    const input = requireString(parsed.positionals[0], "<video_asset_or_file>");
    const { assetId } = await client.resolveAssetInput(input, {
      placeOnCanvas: noCanvas ? false : undefined,
      quiet,
    });
    const fps = flagNumber(parsed.flags, "fps");
    await submitAndMaybeWait(
      client,
      "video_transcode",
      {
        source_asset_id: assetId,
        ...(fps !== undefined ? { fps } : {}),
        ...extra,
      },
      parsed,
      jsonMode,
    );
    return;
  }
  throw new CliError(`未知 ${domain} 子命令：${sub || "(空)"}`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
