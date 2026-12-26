import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { flagBool, flagInt, flagString, type ParsedArgs } from "../args.js";
import { GameJoyApiClient, type ResolvedProviderModel } from "../http.js";
import {
  CliError,
  EXIT_BUDGET,
  EXIT_FAILED,
  EXIT_USAGE,
  logStderr,
  writeOutput,
} from "../output.js";
import {
  findLocalProjectConfig,
  loadManifest,
  MANIFEST_FILENAME,
  saveManifest,
} from "../project_local.js";

type BatchItemKind = "image" | "video" | "3d" | "music" | "sfx" | "voice" | "proc3d";

interface BatchPostProcessStep {
  op: "bg_remove" | "pixel_fix" | "upscale";
  [key: string]: unknown;
}

interface BatchPlanItem {
  id: string;
  kind: BatchItemKind;
  name?: string;
  prompt?: string;
  provider?: string;
  model?: string;
  out?: string;
  params?: Record<string, unknown>;
  species?: string;
  variant?: string;
  resolution?: number;
  file?: string;
  seed?: number;
  auto_ground?: boolean;
  post_process?: BatchPostProcessStep[];
}

interface BatchPlan {
  name: string;
  out_dir?: string;
  no_canvas?: boolean;
  style_profile_id?: string;
  items: BatchPlanItem[];
}

const VALID_KINDS = new Set<BatchItemKind>([
  "image",
  "video",
  "3d",
  "music",
  "sfx",
  "voice",
  "proc3d",
]);

const DEFAULT_EXT_BY_KIND: Record<BatchItemKind, string> = {
  image: ".png",
  video: ".mp4",
  "3d": ".glb",
  music: ".mp3",
  sfx: ".wav",
  voice: ".mp3",
  proc3d: ".glb",
};

function loadBatchPlan(filePath: string): { plan: BatchPlan; planDir: string } {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new CliError(`找不到批量计划文件：${filePath}`, {
      code: "FILE_NOT_FOUND",
      exitCode: EXIT_USAGE,
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(absPath, "utf-8"));
  } catch (err) {
    throw new CliError(
      `批量计划文件 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
      { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
    );
  }
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as Record<string, unknown>).items)) {
    throw new CliError("批量计划 JSON 必须包含非空 `items` 数组。", {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }
  const obj = raw as Record<string, unknown>;
  const rawItems = obj.items as Array<Record<string, unknown>>;
  if (!rawItems.length) {
    throw new CliError("批量计划 `items` 不能为空。", {
      code: "INVALID_ARGUMENTS",
      exitCode: EXIT_USAGE,
    });
  }

  const seenIds = new Set<string>();
  const items: BatchPlanItem[] = rawItems.map((entry, idx) => {
    const kind = String(entry.kind || "").trim() as BatchItemKind;
    if (!VALID_KINDS.has(kind)) {
      throw new CliError(
        `批量计划第 ${idx + 1} 项 kind 无效：${kind || "(空)"}（可选：image / video / 3d / music / sfx / voice / proc3d）`,
        { code: "INVALID_ARGUMENTS", exitCode: EXIT_USAGE },
      );
    }
    const id = String(entry.id || `item-${idx + 1}`).trim();
    if (seenIds.has(id)) {
      throw new CliError(`批量计划中存在重复的 item id：${id}`, {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }
    seenIds.add(id);
    if (kind === "proc3d" && !entry.species && !entry.file) {
      throw new CliError(`批量项 ${id}（proc3d）必须提供 species 或 file。`, {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }
    const entryParams =
      entry.params && typeof entry.params === "object"
        ? (entry.params as Record<string, unknown>)
        : {};
    if (
      (kind === "image" || kind === "music" || kind === "sfx") &&
      !entry.prompt &&
      typeof entryParams.prompt !== "string"
    ) {
      throw new CliError(`批量项 ${id}（${kind}）必须提供 prompt。`, {
        code: "INVALID_ARGUMENTS",
        exitCode: EXIT_USAGE,
      });
    }
    return {
      id,
      kind,
      name: typeof entry.name === "string" ? entry.name : undefined,
      prompt: typeof entry.prompt === "string" ? entry.prompt : undefined,
      provider: typeof entry.provider === "string" ? entry.provider : undefined,
      model: typeof entry.model === "string" ? entry.model : undefined,
      out: typeof entry.out === "string" ? entry.out : undefined,
      params: entry.params && typeof entry.params === "object" ? (entry.params as Record<string, unknown>) : {},
      species: typeof entry.species === "string" ? entry.species : undefined,
      variant: typeof entry.variant === "string" ? entry.variant : undefined,
      resolution: typeof entry.resolution === "number" ? entry.resolution : undefined,
      file: typeof entry.file === "string" ? entry.file : undefined,
      seed: typeof entry.seed === "number" ? entry.seed : undefined,
      auto_ground: typeof entry.auto_ground === "boolean" ? entry.auto_ground : undefined,
      post_process: Array.isArray(entry.post_process)
        ? (entry.post_process as BatchPostProcessStep[])
        : undefined,
    };
  });

  return {
    planDir: dirname(absPath),
    plan: {
      name: String(obj.name || "batch-plan").trim(),
      out_dir: typeof obj.out_dir === "string" ? obj.out_dir : undefined,
      no_canvas: typeof obj.no_canvas === "boolean" ? obj.no_canvas : undefined,
      style_profile_id: typeof obj.style_profile_id === "string" ? obj.style_profile_id : undefined,
      items,
    },
  };
}

interface PreparedJobItem {
  item: BatchPlanItem;
  outPath: string;
  relPath: string;
  jobPayload?: {
    job_type: string;
    provider?: string;
    model?: string;
    parameters: Record<string, unknown>;
  };
  estimatedCredits: number;
  quoteId?: string;
  postProcessSteps: Array<{
    op: BatchPostProcessStep["op"];
    job_type: string;
    buildParameters: (inputAssetId: string) => Record<string, unknown>;
    estimatedCredits: number;
  }>;
  resumedSkip?: boolean;
}

function buildPostProcessStep(step: BatchPostProcessStep): {
  op: BatchPostProcessStep["op"];
  job_type: string;
  buildParameters: (inputAssetId: string) => Record<string, unknown>;
  sampleParameters: Record<string, unknown>;
} {
  const { op, ...rest } = step;
  if (op === "bg_remove") {
    const method = String(rest.method || "color_key");
    const params = {
      method,
      ...(method === "color_key"
        ? {
            key_mode: String(rest.key_mode || "solid"),
            background_color: String(rest.background_color || "auto"),
          }
        : {}),
      ...rest,
    };
    return {
      op,
      job_type: "background_remove",
      buildParameters: (inputAssetId) => ({ input_asset_id: inputAssetId, parameters: params }),
      sampleParameters: { input_asset_id: "00000000000000000000000000000000", parameters: params },
    };
  }
  if (op === "pixel_fix") {
    const mode = String(rest.mode || "full");
    const params = {
      mode: mode === "accurate" ? "full" : mode,
      output_scale: typeof rest.scale === "number" ? rest.scale : typeof rest.output_scale === "number" ? rest.output_scale : 1,
      ...(typeof rest.colors === "number" ? { k_colors: rest.colors } : {}),
    };
    return {
      op,
      job_type: "pixel_art_fix",
      buildParameters: (inputAssetId) => ({ source_asset_id: inputAssetId, ...params }),
      sampleParameters: { source_asset_id: "00000000000000000000000000000000", ...params },
    };
  }
  if (op === "upscale") {
    return {
      op,
      job_type: "image_upscale",
      buildParameters: (inputAssetId) => ({ input_asset_id: inputAssetId, parameters: rest }),
      sampleParameters: { input_asset_id: "00000000000000000000000000000000", parameters: rest },
    };
  }
  throw new CliError(`不支持的 post_process 操作：${String(op)}（可选：bg_remove / pixel_fix / upscale）`, {
    code: "INVALID_ARGUMENTS",
    exitCode: EXIT_USAGE,
  });
}

async function prepareBatchItems(
  client: GameJoyApiClient,
  plan: BatchPlan,
  outDir: string,
  options: {
    resume: boolean;
    manifestItems: Record<string, { local_path: string; asset_id: string }>;
    quiet: boolean;
  },
): Promise<PreparedJobItem[]> {
  let defaultStyleProfileId: string | undefined;
  const localCfg = findLocalProjectConfig()?.config;
  const requestedStyle = plan.style_profile_id;
  if (requestedStyle === "current" || requestedStyle === "auto" || (!requestedStyle && localCfg?.use_style_profile)) {
    const spResp = await client.requestJson<{ style_profile: Record<string, unknown> | null }>(
      "/api/v1/style-profile",
    );
    if (spResp.style_profile && typeof spResp.style_profile.id === "string") {
      defaultStyleProfileId = spResp.style_profile.id;
    }
  } else if (requestedStyle) {
    defaultStyleProfileId = requestedStyle;
  }

  const providerCache = new Map<string, ResolvedProviderModel>();
  const resolveCached = async (
    capability: string,
    provider?: string,
    model?: string,
    extra: { inputMode?: string } = {},
  ): Promise<ResolvedProviderModel> => {
    const cacheKey = `${capability}|${provider || ""}|${model || ""}|${extra.inputMode || ""}`;
    const hit = providerCache.get(cacheKey);
    if (hit) return hit;
    const resolved = await client.resolveProviderAndModel(capability, {
      provider,
      model,
      inputMode: extra.inputMode,
      quiet: options.quiet,
    });
    providerCache.set(cacheKey, resolved);
    return resolved;
  };

  const prepared: PreparedJobItem[] = [];
  for (const item of plan.items) {
    const relOut = item.out || `${item.id}${DEFAULT_EXT_BY_KIND[item.kind]}`;
    const outPath = resolve(outDir, relOut);
    const relPath = relative(outDir, outPath).replace(/\\/g, "/");
    const manifestKey = `batch:${item.id}`;
    if (options.resume && options.manifestItems[manifestKey] && existsSync(outPath)) {
      prepared.push({
        item,
        outPath,
        relPath,
        estimatedCredits: 0,
        postProcessSteps: [],
        resumedSkip: true,
      });
      continue;
    }

    const extraParams = { ...(item.params || {}) };
    let jobPayload: PreparedJobItem["jobPayload"];

    if (item.kind === "proc3d") {
      prepared.push({
        item,
        outPath,
        relPath,
        estimatedCredits: 0,
        postProcessSteps: [],
      });
      continue;
    }

    if (item.kind === "image") {
      const resolved = await resolveCached("image_generation", item.provider, item.model);
      jobPayload = {
        job_type: "image_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters: {
          prompt: item.prompt,
          asset_type: "character",
          size: "2K",
          output_count: 1,
          ...(defaultStyleProfileId ? { style_profile_id: defaultStyleProfileId } : {}),
          ...extraParams,
        },
      };
    } else if (item.kind === "video") {
      const inputMode = String(extraParams.input_mode || "text_to_video");
      const resolved = await resolveCached("video_generation", item.provider, item.model, { inputMode });
      jobPayload = {
        job_type: "sequence_generate_video",
        provider: resolved.provider,
        model: resolved.model,
        parameters: {
          confirmed_external_api: true,
          ...(item.prompt ? { prompt: item.prompt } : {}),
          input_mode: inputMode,
          ...(defaultStyleProfileId ? { style_profile_id: defaultStyleProfileId } : {}),
          ...extraParams,
        },
      };
    } else if (item.kind === "3d") {
      const inputMode = String(extraParams.input_mode || "text");
      const resolved = await resolveCached("model_3d_generation", item.provider, item.model, { inputMode });
      jobPayload = {
        job_type: "model_3d_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters: {
          ...(item.prompt ? { prompt: item.prompt } : {}),
          input_mode: inputMode,
          ...(defaultStyleProfileId ? { style_profile_id: defaultStyleProfileId } : {}),
          ...extraParams,
        },
      };
    } else if (item.kind === "music") {
      const resolved = await resolveCached("music_generation", item.provider, item.model);
      jobPayload = {
        job_type: "music_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters: {
          prompt: item.prompt,
          kind: "bgm_preview",
          duration_seconds: 30,
          ...extraParams,
        },
      };
    } else if (item.kind === "sfx") {
      const useProvider = Boolean(item.provider || item.model);
      const resolved = useProvider
        ? await resolveCached("sound_effect_generation", item.provider, item.model)
        : null;
      jobPayload = {
        job_type: useProvider ? "sound_effect_provider_generate" : "sound_effect_generate",
        provider: resolved?.provider,
        model: resolved?.model,
        parameters: useProvider
          ? { kind: "event", prompt: item.prompt, ...extraParams }
          : { prompt: item.prompt, ...extraParams },
      };
    } else if (item.kind === "voice") {
      const resolved = await resolveCached("voice_generation", item.provider, item.model);
      jobPayload = {
        job_type: "dialogue_generate",
        provider: resolved.provider,
        model: resolved.model,
        parameters: extraParams,
      };
    }

    let estimatedCredits = 0;
    let quoteId: string | undefined;
    if (jobPayload) {
      const quote = await client.createQuote(jobPayload);
      estimatedCredits += Number(quote.credits ?? 0);
      if (typeof quote.id === "string" && quote.id) quoteId = quote.id;
    }

    const postSteps: PreparedJobItem["postProcessSteps"] = [];
    for (const rawStep of item.post_process || []) {
      const built = buildPostProcessStep(rawStep);
      const stepQuote = await client.createQuote({
        job_type: built.job_type,
        parameters: built.sampleParameters,
      });
      const stepCredits = Number(stepQuote.credits ?? 0);
      estimatedCredits += stepCredits;
      postSteps.push({
        op: built.op,
        job_type: built.job_type,
        buildParameters: built.buildParameters,
        estimatedCredits: stepCredits,
      });
    }

    prepared.push({
      item,
      outPath,
      relPath,
      jobPayload,
      estimatedCredits,
      quoteId,
      postProcessSteps: postSteps,
    });
  }

  return prepared;
}

function deterministicBatchIdemKey(projectId: string, planName: string, itemId: string, suffix = ""): string {
  const digest = createHash("sha256")
    .update(`${projectId}|${planName}|${itemId}|${suffix}`)
    .digest("hex")
    .slice(0, 28);
  return `cli-b-${digest}`;
}

export async function handleBatchCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub !== "plan" && sub !== "run") {
    throw new CliError(`未知 batch 子命令：${sub || "(空)"}（可选：plan / run）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }

  const filePath = flagString(parsed.flags, "file") || parsed.positionals[0];
  if (!filePath) {
    throw new CliError("请通过 -f <plan.json> 指定批量素材清单文件。", {
      code: "MISSING_ARGUMENT",
      exitCode: EXIT_USAGE,
    });
  }

  const { plan, planDir } = loadBatchPlan(filePath);
  const foundLocal = findLocalProjectConfig();
  const explicitOutDir = flagString(parsed.flags, "out-dir");
  const outDir = explicitOutDir
    ? resolve(explicitOutDir)
    : plan.out_dir
      ? resolve(planDir, plan.out_dir)
      : foundLocal?.config.asset_dir
        ? resolve(foundLocal.dir, foundLocal.config.asset_dir)
        : resolve(process.cwd(), "assets", "gamejoy");

  const projectId = await client.resolveActiveProjectId();
  const manifestPath = join(outDir, MANIFEST_FILENAME);
  const manifest = loadManifest(manifestPath, projectId);
  const resume = flagBool(parsed.flags, "resume", false);
  const quiet = flagBool(parsed.flags, "quiet", false);

  const prepared = await prepareBatchItems(client, plan, outDir, {
    resume,
    manifestItems: manifest.items,
    quiet,
  });

  const totalCredits = prepared.reduce((acc, p) => acc + p.estimatedCredits, 0);

  if (sub === "plan") {
    const report = {
      name: plan.name,
      project_id: projectId,
      out_dir: outDir,
      total_items: prepared.length,
      total_credits: totalCredits,
      items: prepared.map((p) => ({
        id: p.item.id,
        kind: p.item.kind,
        job_type: p.jobPayload?.job_type || "procedural_3d_create",
        provider: p.jobPayload?.provider || null,
        model: p.jobPayload?.model || null,
        out_path: p.outPath,
        estimated_credits: p.estimatedCredits,
        post_process: p.postProcessSteps.map((s) => ({ op: s.op, credits: s.estimatedCredits })),
      })),
    };
    writeOutput(report, {
      json: jsonMode,
      formatHuman: () => {
        const lines = [
          `批量计划：${plan.name}（共 ${prepared.length} 项，预计总消耗：${totalCredits} 积分）`,
          ...report.items.map(
            (i) => `  - ${i.id} [${i.kind}] ${i.estimated_credits} 积分 -> ${i.out_path}`,
          ),
        ];
        return lines.join("\n");
      },
    });
    return;
  }

  const maxCredits = flagInt(parsed.flags, "max-credits");
  if (maxCredits !== undefined && totalCredits > maxCredits) {
    throw new CliError(
      `本批次预计总消耗 ${totalCredits} 积分，超出设定的预算上限 ${maxCredits} 积分，已拦截全部任务（0 积分扣费）。`,
      {
        code: "MAX_CREDITS_EXCEEDED",
        exitCode: EXIT_BUDGET,
        details: { total_credits: totalCredits, max_credits: maxCredits },
      },
    );
  }

  const concurrencyRaw = flagInt(parsed.flags, "concurrency") ?? 3;
  const concurrency = Math.max(1, Math.min(6, concurrencyRaw));
  const noCanvas =
    parsed.flags["no-canvas"] !== undefined
      ? flagBool(parsed.flags, "no-canvas", false)
      : plan.no_canvas ?? foundLocal?.config.default_no_canvas ?? false;
  const timeoutSeconds = flagInt(parsed.flags, "timeout") ?? 600;

  mkdirSync(outDir, { recursive: true });

  const outcomes: Array<Record<string, unknown>> = new Array(prepared.length);
  let cursor = 0;

  const runOne = async (idx: number): Promise<void> => {
    const entry = prepared[idx];
    const { item } = entry;
    if (entry.resumedSkip) {
      const existing = manifest.items[`batch:${item.id}`];
      outcomes[idx] = {
        id: item.id,
        kind: item.kind,
        status: "skipped",
        asset_id: existing?.asset_id,
        local_path: entry.outPath,
      };
      return;
    }

    try {
      let finalAssetId = "";
      let jobId: string | undefined;

      if (item.kind === "proc3d") {
        let sourceCode: string | undefined;
        if (item.file) {
          const srcPath = resolve(planDir, item.file);
          if (!existsSync(srcPath)) {
            throw new CliError(`找不到程序化 3D 源码文件：${item.file}`, {
              code: "FILE_NOT_FOUND",
              exitCode: EXIT_USAGE,
            });
          }
          sourceCode = readFileSync(srcPath, "utf-8");
        }
        if (!quiet) logStderr(`[${item.id}] 编译程序化 3D 模型…`);
        const built = await client.requestJson<Record<string, unknown>>("/api/v1/procedural-3d/models", {
          method: "POST",
          body: {
            ...(item.name ? { name: item.name } : !item.species ? { name: item.id } : {}),
            ...(item.species ? { species: item.species } : {}),
            ...(item.variant ? { variant: item.variant } : {}),
            ...(item.resolution ? { resolution: item.resolution } : {}),
            ...(sourceCode ? { source_code: sourceCode } : {}),
            auto_ground: item.auto_ground ?? true,
            seed: item.seed ?? 1,
            place_on_canvas: !noCanvas,
          },
        });
        finalAssetId = String(built.asset_id || "");
      } else if (entry.jobPayload) {
        if (!quiet) logStderr(`[${item.id}] 提交 ${entry.jobPayload.job_type}…`);
        const submitted = await client.submitJob(entry.jobPayload, {
          noCanvas,
          quoteId: entry.quoteId,
          idempotencyKey: deterministicBatchIdemKey(projectId, plan.name, item.id, "main"),
        });
        jobId = String(submitted.id);
        const finished = await client.waitForJob(jobId, { timeoutSeconds, quiet: true });
        const outputs = (Array.isArray(finished.output_assets) ? finished.output_assets : []) as Array<
          Record<string, unknown>
        >;
        if (!outputs.length || typeof outputs[0].id !== "string") {
          throw new CliError(`任务 ${jobId} 成功但未产出可下载素材。`, {
            code: "EMPTY_JOB_OUTPUT",
            exitCode: EXIT_FAILED,
          });
        }
        finalAssetId = String(outputs[0].id);

        for (let stepIdx = 0; stepIdx < entry.postProcessSteps.length; stepIdx += 1) {
          const step = entry.postProcessSteps[stepIdx];
          if (!quiet) logStderr(`[${item.id}] 后处理 ${step.op}…`);
          const ppSubmitted = await client.submitJob(
            {
              job_type: step.job_type,
              parameters: step.buildParameters(finalAssetId),
            },
            {
              noCanvas,
              idempotencyKey: deterministicBatchIdemKey(
                projectId,
                plan.name,
                item.id,
                `pp-${stepIdx}-${step.op}`,
              ),
            },
          );
          const ppFinished = await client.waitForJob(String(ppSubmitted.id), {
            timeoutSeconds,
            quiet: true,
          });
          const ppOutputs = (Array.isArray(ppFinished.output_assets) ? ppFinished.output_assets : []) as Array<
            Record<string, unknown>
          >;
          if (ppOutputs.length && typeof ppOutputs[0].id === "string") {
            finalAssetId = String(ppOutputs[0].id);
          }
        }
      }

      if (!finalAssetId) {
        throw new CliError(`批量项 ${item.id} 未生成有效 asset_id。`, {
          code: "EMPTY_JOB_OUTPUT",
          exitCode: EXIT_FAILED,
        });
      }

      const targetPath = extname(entry.outPath)
        ? entry.outPath
        : `${entry.outPath}${DEFAULT_EXT_BY_KIND[item.kind]}`;
      const dl = await client.downloadAsset(finalAssetId, targetPath);
      const sha256 = createHash("sha256").update(readFileSync(targetPath)).digest("hex");

      manifest.items[`batch:${item.id}`] = {
        key: `batch:${item.id}`,
        asset_id: finalAssetId,
        local_path: relative(outDir, targetPath).replace(/\\/g, "/"),
        checksum_sha256: sha256,
        kind: item.kind,
        size_bytes: dl.bytes,
        job_id: jobId,
        source: "batch",
        updated_at: new Date().toISOString(),
      };
      saveManifest(manifestPath, manifest);

      outcomes[idx] = {
        id: item.id,
        kind: item.kind,
        status: "succeeded",
        job_id: jobId,
        asset_id: finalAssetId,
        local_path: targetPath,
        bytes: dl.bytes,
        checksum_sha256: sha256,
      };
    } catch (err) {
      const cliErr = err instanceof CliError ? err : null;
      outcomes[idx] = {
        id: item.id,
        kind: item.kind,
        status: "failed",
        error_code: cliErr?.code || "BATCH_ITEM_FAILED",
        error_message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, prepared.length) }, async () => {
    while (true) {
      const myIdx = cursor;
      cursor += 1;
      if (myIdx >= prepared.length) break;
      await runOne(myIdx);
    }
  });
  await Promise.all(workers);

  const succeeded = outcomes.filter((o) => o.status === "succeeded").length;
  const skipped = outcomes.filter((o) => o.status === "skipped").length;
  const failed = outcomes.filter((o) => o.status === "failed").length;

  const summary = {
    name: plan.name,
    project_id: projectId,
    out_dir: outDir,
    manifest_path: manifestPath,
    total: outcomes.length,
    succeeded,
    skipped,
    failed,
    items: outcomes,
  };

  if (failed > 0) {
    throw new CliError(`批量任务结束：成功 ${succeeded}，跳过 ${skipped}，失败 ${failed}（可使用 --resume 续跑）。`, {
      code: "BATCH_PARTIAL_FAILURE",
      exitCode: EXIT_FAILED,
      details: summary,
    });
  }

  writeOutput(summary, {
    json: jsonMode,
    formatHuman: () =>
      `批量任务完成：成功 ${succeeded}，跳过 ${skipped}，失败 0\n输出目录：${outDir}\n清单：${manifestPath}`,
  });
}
