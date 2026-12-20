import { flagInt, flagJson, flagString, requireString, type ParsedArgs } from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, writeOutput } from "../output.js";

export async function handleProvidersCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub && sub !== "list") {
    throw new CliError(`未知 providers 子命令：${sub}（仅支持 list）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }
  const capability = flagString(parsed.flags, "capability");
  const data = await client.requestJson<Array<Record<string, unknown>>>("/api/v1/providers", {
    query: { capability },
  });
  writeOutput(
    { items: data, total: data.length },
    {
      json: jsonMode,
      formatHuman: () =>
        data
          .map(
            (item) =>
              `- [${item.capability || "-"}] ${item.provider || "-"} / ${item.model || item.id || "-"} (${item.display_name || item.label || ""})`,
          )
          .join("\n") || "暂无可用模型。",
    },
  );
}

export async function handleBillingCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "status") {
    const data = await client.requestJson<Record<string, unknown>>("/api/v1/billing");
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        [
          `可用积分：${data.available_credits ?? "-"}（冻结：${data.frozen_credits ?? 0}）`,
          `凭据限额：${data.api_key_credit_limit ?? "不限"}（已用：${data.api_key_credits_used ?? 0}）`,
        ].join("\n"),
    });
    return;
  }
  if (sub === "usage") {
    const days = flagInt(parsed.flags, "days");
    const data = await client.requestJson<Record<string, unknown>>("/api/v1/usage", {
      query: { days },
    });
    writeOutput(data, { json: jsonMode });
    return;
  }
  throw new CliError(`未知 billing 子命令：${sub}（可选：status / usage）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleQuoteCommand(
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const jobType = requireString(parsed.positionals[0] || flagString(parsed.flags, "job-type"), "<job_type>");
  const params = flagJson<Record<string, unknown>>(parsed.flags, "params-json") || {};
  const quote = await client.createQuote({
    job_type: jobType,
    provider: flagString(parsed.flags, "provider"),
    model: flagString(parsed.flags, "model"),
    parameters: params,
  });
  writeOutput(quote, {
    json: jsonMode,
    formatHuman: () =>
      `报价 ID：${quote.id}\n预估消耗：${quote.credits} 积分\n是否足够：${quote.enough ? "是" : "否"}`,
  });
}

export async function handleJobCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const data = await client.requestJson<{ items: Array<Record<string, unknown>>; total: number }>(
      "/api/v1/jobs",
      {
        query: {
          page: flagInt(parsed.flags, "page") ?? 1,
          page_size: flagInt(parsed.flags, "limit") ?? 20,
          job_type: flagString(parsed.flags, "job-type"),
          status: flagString(parsed.flags, "status"),
        },
      },
    );
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () =>
        data.items
          .map((j) => `${j.id}  [${j.status}]  ${j.job_type}  ${j.created_at || ""}`)
          .join("\n") || "暂无任务。",
    });
    return;
  }
  if (sub === "get") {
    const jobId = requireString(parsed.positionals[0], "<job_id>");
    const job = await client.requestJson<Record<string, unknown>>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}`,
    );
    writeOutput(job, { json: jsonMode });
    return;
  }
  if (sub === "wait") {
    const jobId = requireString(parsed.positionals[0], "<job_id>");
    const timeoutSeconds = flagInt(parsed.flags, "timeout") ?? 600;
    const job = await client.waitForJob(jobId, {
      timeoutSeconds,
      quiet: Boolean(parsed.flags.quiet),
    });
    const outPath = flagString(parsed.flags, "out");
    const downloads: Array<{ asset_id: string; path: string; bytes: number }> = [];
    if (outPath) {
      const outputs = (Array.isArray(job.output_assets) ? job.output_assets : []) as Array<
        Record<string, unknown>
      >;
      if (outputs.length === 1) {
        const aid = String(outputs[0].id);
        const dl = await client.downloadAsset(aid, outPath);
        downloads.push({ asset_id: aid, ...dl });
      } else if (outputs.length > 1) {
        const dot = outPath.lastIndexOf(".");
        for (let i = 0; i < outputs.length; i += 1) {
          const aid = String(outputs[i].id);
          const target =
            dot > 0 ? `${outPath.slice(0, dot)}_${i + 1}${outPath.slice(dot)}` : `${outPath}_${i + 1}`;
          const dl = await client.downloadAsset(aid, target);
          downloads.push({ asset_id: aid, ...dl });
        }
      }
    }
    writeOutput(downloads.length ? { ...job, downloaded_files: downloads } : job, {
      json: jsonMode,
    });
    return;
  }
  if (sub === "cancel") {
    const jobId = requireString(parsed.positionals[0], "<job_id>");
    const job = await client.requestJson<Record<string, unknown>>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST" },
    );
    writeOutput(job, { json: jsonMode });
    return;
  }
  throw new CliError(`未知 job 子命令：${sub}（可选：list / get / wait / cancel）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
