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
import { CliError, EXIT_USAGE, logStderr, writeOutput } from "../output.js";

async function runJobFlow(
  client: GameJoyApiClient,
  payload: {
    job_type: string;
    provider?: string;
    model?: string;
    parameters: Record<string, unknown>;
  },
  parsed: ParsedArgs,
  jsonMode?: boolean,
): Promise<void> {
  const quoteOnly = flagBool(parsed.flags, "quote-only", false);
  if (quoteOnly) {
    const quote = await client.createQuote(payload);
    writeOutput(quote, {
      json: jsonMode,
      formatHuman: () =>
        `报价 ID：${quote.id}\n预估消耗：${quote.credits} 积分\n是否足够：${quote.enough ? "是" : "否"}`,
    });
    return;
  }

  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const maxCredits = flagInt(parsed.flags, "max-credits");
  const outPath = flagString(parsed.flags, "out");
  const shouldWait = flagBool(parsed.flags, "wait", false) || Boolean(outPath);
  const quiet = flagBool(parsed.flags, "quiet", false);

  const submitted = await client.submitJob(payload, {
    noCanvas,
    maxCredits,
    quoteId: flagString(parsed.flags, "quote-id"),
    idempotencyKey: flagString(parsed.flags, "idempotency-key"),
  });

  if (!shouldWait) {
    writeOutput(submitted, {
      json: jsonMode,
      formatHuman: () =>
        `已提交任务：${submitted.id} (${submitted.job_type}, 状态：${submitted.status})\n查看进度：gamejoy job wait ${submitted.id}`,
    });
    return;
  }

  const finished = await client.waitForJob(String(submitted.id), {
    timeoutSeconds: flagInt(parsed.flags, "timeout") ?? 600,
    quiet,
  });

  const downloaded: Array<{ asset_id: string; path: string; bytes: number }> = [];
  if (outPath) {
    const outputs = (Array.isArray(finished.output_assets) ? finished.output_assets : []) as Array<
      Record<string, unknown>
    >;
    if (outputs.length === 1) {
      const aid = String(outputs[0].id);
      const dl = await client.downloadAsset(aid, outPath);
      downloaded.push({ asset_id: aid, ...dl });
    } else if (outputs.length > 1) {
      const dot = outPath.lastIndexOf(".");
      for (let i = 0; i < outputs.length; i += 1) {
        const aid = String(outputs[i].id);
        const target =
          dot > 0 ? `${outPath.slice(0, dot)}_${i + 1}${outPath.slice(dot)}` : `${outPath}_${i + 1}`;
        const dl = await client.downloadAsset(aid, target);
        downloaded.push({ asset_id: aid, ...dl });
      }
    } else if (!quiet) {
      logStderr("任务已完成，但未找到可下载的 output_assets。");
    }
  }

  const result = downloaded.length ? { ...finished, downloaded_files: downloaded } : finished;
  writeOutput(result, {
    json: jsonMode,
    formatHuman: () => {
      const lines = [`任务完成：${finished.id} (${finished.job_type})`];
      for (const f of downloaded) {
        lines.push(`已下载：${f.path} (${f.bytes} bytes, asset_id=${f.asset_id})`);
      }
      return lines.join("\n");
    },
  });
}

export async function handleGenerateCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const provider = flagString(parsed.flags, "provider");
  const model = flagString(parsed.flags, "model");
  const extraParams = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};
  const noCanvas = flagBool(parsed.flags, "no-canvas", false);
  const quiet = flagBool(parsed.flags, "quiet", false);

  if (sub === "image") {
    const prompt = requireString(parsed.positionals[0] || flagString(parsed.flags, "prompt"), "<prompt>");
    const refs = flagStrings(parsed.flags, "ref");
    const resolvedRefs: string[] = [];
    for (const ref of refs) {
      const { assetId } = await client.resolveAssetInput(ref, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      resolvedRefs.push(assetId);
    }
    const parameters: Record<string, unknown> = {
      prompt,
      asset_type: flagString(parsed.flags, "type") || "character",
      size: flagString(parsed.flags, "size") || "2K",
      output_count: flagInt(parsed.flags, "count") ?? 1,
      ...(flagString(parsed.flags, "aspect-ratio")
        ? { aspect_ratio: flagString(parsed.flags, "aspect-ratio") }
        : {}),
      ...(resolvedRefs.length ? { reference_asset_ids: resolvedRefs } : {}),
      ...extraParams,
    };
    await runJobFlow(
      client,
      { job_type: "image_generate", provider, model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "video") {
    const prompt = parsed.positionals[0] || flagString(parsed.flags, "prompt");
    const imageInput = flagString(parsed.flags, "image");
    const parameters: Record<string, unknown> = {
      confirmed_external_api: true,
      ...(prompt ? { prompt } : {}),
      ...(flagInt(parsed.flags, "duration") !== undefined
        ? { duration: flagInt(parsed.flags, "duration") }
        : {}),
      ...(flagString(parsed.flags, "chroma-backdrop")
        ? { chroma_backdrop: flagString(parsed.flags, "chroma-backdrop") }
        : {}),
      ...extraParams,
    };
    if (imageInput) {
      const { assetId } = await client.resolveAssetInput(imageInput, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      parameters.input_mode = parameters.input_mode || "first_frame";
      parameters.image_asset_ids = [assetId];
    } else if (!parameters.input_mode) {
      parameters.input_mode = "text_to_video";
    }
    await runJobFlow(
      client,
      { job_type: "sequence_generate_video", provider, model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "3d") {
    const prompt = parsed.positionals[0] || flagString(parsed.flags, "prompt");
    const imageInputs = flagStrings(parsed.flags, "image");
    const imageIds: string[] = [];
    for (const item of imageInputs) {
      const { assetId } = await client.resolveAssetInput(item, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      imageIds.push(assetId);
    }
    const parameters: Record<string, unknown> = {
      ...(prompt ? { prompt } : {}),
      ...(imageIds.length
        ? {
            input_mode: imageIds.length > 1 ? "multi_image" : "single_image",
            image_asset_ids: imageIds,
          }
        : { input_mode: "text_to_3d" }),
      ...extraParams,
    };
    await runJobFlow(
      client,
      { job_type: "model_3d_generate", provider, model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "music") {
    const prompt = requireString(parsed.positionals[0] || flagString(parsed.flags, "prompt"), "<prompt>");
    const parameters: Record<string, unknown> = {
      prompt,
      kind: flagString(parsed.flags, "kind") || "bgm_preview",
      duration_seconds: flagInt(parsed.flags, "duration") ?? 30,
      ...extraParams,
    };
    await runJobFlow(
      client,
      { job_type: "music_generate", provider, model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "sfx") {
    const prompt = requireString(parsed.positionals[0] || flagString(parsed.flags, "prompt"), "<prompt>");
    const duration = flagNumber(parsed.flags, "duration");
    const useProvider = Boolean(provider || model);
    const parameters: Record<string, unknown> = useProvider
      ? {
          kind: flagString(parsed.flags, "kind") || "event",
          prompt,
          ...(duration !== undefined ? { duration_seconds: duration } : {}),
          ...extraParams,
        }
      : {
          prompt,
          ...(duration !== undefined ? { duration_seconds: duration } : {}),
          ...extraParams,
        };
    await runJobFlow(
      client,
      {
        job_type: useProvider ? "sound_effect_provider_generate" : "sound_effect_generate",
        provider,
        model,
        parameters,
      },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "voice") {
    if (!Object.keys(extraParams).length) {
      throw new CliError("`gamejoy gen voice` 需要通过 --params-json 传入台词批量参数。", {
        code: "MISSING_ARGUMENT",
        exitCode: EXIT_USAGE,
      });
    }
    await runJobFlow(
      client,
      { job_type: "dialogue_generate", provider, model, parameters: extraParams },
      parsed,
      jsonMode,
    );
    return;
  }

  throw new CliError(`未知 gen 子命令：${sub || "(空)"}（可选：image / video / 3d / music / sfx / voice）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
