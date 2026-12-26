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
import { findLocalProjectConfig } from "../project_local.js";

function resolveNoCanvasFlag(parsed: ParsedArgs): boolean {
  if (parsed.flags["no-canvas"] !== undefined) {
    return flagBool(parsed.flags, "no-canvas", false);
  }
  if (parsed.flags["canvas"] !== undefined) {
    return !flagBool(parsed.flags, "canvas", true);
  }
  return findLocalProjectConfig()?.config.default_no_canvas === true;
}

async function resolveStyleProfileId(
  client: GameJoyApiClient,
  parsed: ParsedArgs,
  extraParams: Record<string, unknown>,
  quiet: boolean,
): Promise<string | undefined> {
  if (flagBool(parsed.flags, "no-style-profile", false)) {
    return undefined;
  }
  if (typeof extraParams.style_profile_id === "string" && extraParams.style_profile_id.trim()) {
    return extraParams.style_profile_id.trim();
  }
  const rawFlag = parsed.flags["style-profile"];
  const explicitStr = flagString(parsed.flags, "style-profile")?.trim();
  const explicitRequested = rawFlag !== undefined;
  const fromLocalConfig = !explicitRequested && findLocalProjectConfig()?.config.use_style_profile === true;

  if (!explicitRequested && !fromLocalConfig) {
    return undefined;
  }
  if (explicitStr && explicitStr !== "current" && explicitStr !== "auto") {
    return explicitStr;
  }

  const data = await client.requestJson<{ style_profile: Record<string, unknown> | null }>(
    "/api/v1/style-profile",
  );
  const sp = data.style_profile;
  if (sp && typeof sp.id === "string" && sp.id.trim()) {
    if (!quiet) {
      logStderr(`已挂载项目当前风格档案：${sp.name || sp.id} (${sp.id})`);
    }
    return sp.id.trim();
  }
  if (explicitRequested) {
    throw new CliError(
      "当前项目尚未配置风格档案，请先在工作台设置风格档案或去掉 --style-profile。",
      { code: "STYLE_PROFILE_NOT_FOUND", exitCode: EXIT_USAGE },
    );
  }
  return undefined;
}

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

  const noCanvas = resolveNoCanvasFlag(parsed);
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
  const noCanvas = resolveNoCanvasFlag(parsed);
  const quiet = flagBool(parsed.flags, "quiet", false);

  if (sub === "image") {
    const prompt = requireString(parsed.positionals[0] || flagString(parsed.flags, "prompt"), "<prompt>");
    const styleProfileId = await resolveStyleProfileId(client, parsed, extraParams, quiet);
    const refs = flagStrings(parsed.flags, "ref");
    const resolvedRefs: string[] = [];
    for (const ref of refs) {
      const { assetId } = await client.resolveAssetInput(ref, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      if (!resolvedRefs.includes(assetId)) {
        resolvedRefs.push(assetId);
      }
    }
    const explicitMode = typeof extraParams.input_mode === "string" ? extraParams.input_mode : undefined;
    const explicitVariant =
      typeof extraParams.variant_asset_id === "string" ? extraParams.variant_asset_id : undefined;
    const imageRefFields: Record<string, unknown> = {};
    if (resolvedRefs.length > 0) {
      if (!explicitMode && !explicitVariant) {
        // 后端契约：image_to_image 必须以 variant_asset_id 声明主参考图，其余附加图放 reference_asset_ids。
        imageRefFields.input_mode = "image_to_image";
        imageRefFields.variant_asset_id = resolvedRefs[0];
        if (resolvedRefs.length > 1) {
          imageRefFields.reference_asset_ids = resolvedRefs.slice(1);
        }
      } else {
        const filtered = resolvedRefs.filter((id) => id !== explicitVariant);
        if (filtered.length > 0) {
          imageRefFields.reference_asset_ids = filtered;
        }
      }
    }
    const parameters: Record<string, unknown> = {
      prompt,
      asset_type: flagString(parsed.flags, "type") || "character",
      size: flagString(parsed.flags, "size") || "2K",
      output_count: flagInt(parsed.flags, "count") ?? 1,
      ...(flagString(parsed.flags, "aspect-ratio")
        ? { aspect_ratio: flagString(parsed.flags, "aspect-ratio") }
        : {}),
      ...(styleProfileId ? { style_profile_id: styleProfileId } : {}),
      ...imageRefFields,
      ...extraParams,
    };
    const resolved = await client.resolveProviderAndModel("image_generation", {
      provider,
      model,
      requiresImageInput:
        resolvedRefs.length > 0 ||
        Boolean(parameters.variant_asset_id) ||
        (Array.isArray(parameters.reference_asset_ids) && parameters.reference_asset_ids.length > 0),
      quiet,
    });
    await runJobFlow(
      client,
      { job_type: "image_generate", provider: resolved.provider, model: resolved.model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "video") {
    const prompt = parsed.positionals[0] || flagString(parsed.flags, "prompt");
    const styleProfileId = await resolveStyleProfileId(client, parsed, extraParams, quiet);
    const imageInput = flagString(parsed.flags, "image");
    const rawChromaBackdrop = flagString(parsed.flags, "chroma-backdrop")?.trim().toLowerCase();
    const ALLOWED_CHROMA_BACKDROPS = new Set(["auto", "green", "magenta", "blue", "black"]);
    if (
      rawChromaBackdrop &&
      rawChromaBackdrop !== "none" &&
      !ALLOWED_CHROMA_BACKDROPS.has(rawChromaBackdrop)
    ) {
      throw new CliError(
        `无效的 --chroma-backdrop 值：${rawChromaBackdrop}（可选：auto / green / magenta / blue / black）`,
        { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
      );
    }
    const parameters: Record<string, unknown> = {
      confirmed_external_api: true,
      ...(prompt ? { prompt } : {}),
      ...(flagInt(parsed.flags, "duration") !== undefined
        ? { duration: flagInt(parsed.flags, "duration") }
        : {}),
      ...(rawChromaBackdrop && rawChromaBackdrop !== "none"
        ? { chroma_backdrop: rawChromaBackdrop }
        : {}),
      ...(styleProfileId ? { style_profile_id: styleProfileId } : {}),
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
    const resolved = await client.resolveProviderAndModel("video_generation", {
      provider,
      model,
      inputMode: String(parameters.input_mode || ""),
      quiet,
    });
    await runJobFlow(
      client,
      {
        job_type: "sequence_generate_video",
        provider: resolved.provider,
        model: resolved.model,
        parameters,
      },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "3d") {
    const prompt = parsed.positionals[0] || flagString(parsed.flags, "prompt");
    const styleProfileId = await resolveStyleProfileId(client, parsed, extraParams, quiet);
    const imageInputs = flagStrings(parsed.flags, "image");
    const imageIds: string[] = [];
    for (const item of imageInputs) {
      const { assetId } = await client.resolveAssetInput(item, {
        placeOnCanvas: noCanvas ? false : undefined,
        quiet,
      });
      imageIds.push(assetId);
    }
    if (imageIds.length > 1 && imageIds.length !== 4 && !extraParams.input_mode) {
      throw new CliError(
        `多视图 3D 生成（multi_view）需要按顺序提供 4 张参考图，当前收到 ${imageIds.length} 张；单图模式请仅传 1 张 --image。`,
        { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
      );
    }
    const parameters: Record<string, unknown> = {
      ...(prompt ? { prompt } : {}),
      ...(imageIds.length
        ? {
            input_mode: imageIds.length > 1 ? "multi_view" : "single_image",
            image_asset_ids: imageIds,
          }
        : { input_mode: "text" }),
      ...(styleProfileId ? { style_profile_id: styleProfileId } : {}),
      ...extraParams,
    };
    const resolved = await client.resolveProviderAndModel("model_3d_generation", {
      provider,
      model,
      inputMode: String(parameters.input_mode || ""),
      quiet,
    });
    await runJobFlow(
      client,
      {
        job_type: "model_3d_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters,
      },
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
    const resolved = await client.resolveProviderAndModel("music_generation", {
      provider,
      model,
      quiet,
    });
    await runJobFlow(
      client,
      { job_type: "music_generate", provider: resolved.provider, model: resolved.model, parameters },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "sfx") {
    const prompt = requireString(parsed.positionals[0] || flagString(parsed.flags, "prompt"), "<prompt>");
    const duration = flagNumber(parsed.flags, "duration");
    const useProvider = Boolean(provider || model);
    const resolved = useProvider
      ? await client.resolveProviderAndModel("sound_effect_generation", {
          provider,
          model,
          quiet,
        })
      : null;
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
        provider: resolved?.provider,
        model: resolved?.model,
        parameters,
      },
      parsed,
      jsonMode,
    );
    return;
  }

  if (sub === "voice") {
    const profileId = flagString(parsed.flags, "profile") || flagString(parsed.flags, "voice-profile");
    const text = flagString(parsed.flags, "text") || parsed.positionals[0];
    let parameters: Record<string, unknown>;
    if (profileId || text) {
      if (!profileId || !text) {
        throw new CliError(
          "单句配音快捷模式需同时提供 --profile <voice_profile_id> 与 --text \"<台词>\"（可先运行 `gamejoy voice list` 查询音色档案 ID）。",
          { code: "MISSING_ARGUMENT", exitCode: EXIT_USAGE },
        );
      }
      const outputFormat = flagString(parsed.flags, "format") || "mp3_44100_128";
      if (outputFormat !== "mp3_44100_128" && outputFormat !== "wav_44100") {
        throw new CliError(`不支持的配音输出格式：${outputFormat}（可选：mp3_44100_128 / wav_44100）`, {
          code: "INVALID_ARGUMENTS",
          exitCode: EXIT_USAGE,
        });
      }
      const line: Record<string, unknown> = {
        line_id: flagString(parsed.flags, "line-id") || "line-1",
        voice_profile_id: profileId,
        text,
        ...(flagString(parsed.flags, "language") ? { language: flagString(parsed.flags, "language") } : {}),
      };
      parameters = {
        batch_name: flagString(parsed.flags, "batch-name") || "CLI Voice",
        output_format: outputFormat,
        lines: [line],
        ...extraParams,
      };
    } else if (Object.keys(extraParams).length > 0) {
      parameters = extraParams;
    } else {
      throw new CliError(
        "`gamejoy gen voice` 需要通过 --profile <id> --text \"<台词>\" 或 --params-json 传入台词参数（可先用 `gamejoy voice list` 查询音色档案）。",
        { code: "MISSING_ARGUMENT", exitCode: EXIT_USAGE },
      );
    }
    const resolved = await client.resolveProviderAndModel("voice_generation", {
      provider,
      model,
      quiet,
    });
    await runJobFlow(
      client,
      {
        job_type: "dialogue_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters,
      },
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
