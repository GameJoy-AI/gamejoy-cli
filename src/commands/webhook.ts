import { flagInt, flagString, flagStrings, requireString, type ParsedArgs } from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, writeOutput } from "../output.js";

export async function handleWebhookCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const items = await client.requestJson<Array<Record<string, unknown>>>("/api/v1/webhooks");
    writeOutput(
      { items, total: items.length },
      {
        json: jsonMode,
        formatHuman: () =>
          items
            .map(
              (w) =>
                `${w.id}  [${w.status}]  ${w.name}  ->  ${w.url}  events=${Array.isArray(w.events) ? w.events.join(",") : "-"}`,
            )
            .join("\n") || "当前项目暂无 Webhook 订阅。",
      },
    );
    return;
  }

  if (sub === "create") {
    const name = requireString(flagString(parsed.flags, "name") || parsed.positionals[0], "--name <webhook_name>");
    const url = requireString(flagString(parsed.flags, "url"), "--url <https://...>");
    const events = flagStrings(parsed.flags, "events");
    const finalEvents = events.length ? events : ["job.succeeded", "job.failed"];
    const created = await client.requestJson<Record<string, unknown>>("/api/v1/webhooks", {
      method: "POST",
      body: { name, url, events: finalEvents },
    });
    writeOutput(created, {
      json: jsonMode,
      formatHuman: () =>
        [
          `Webhook 创建成功：${created.name} (${created.id})`,
          `目标地址：${created.url}`,
          `订阅事件：${Array.isArray(created.events) ? created.events.join(", ") : "-"}`,
          `签名密钥（仅显示一次，请立即保存）：${created.signing_secret || "-"}`,
        ].join("\n"),
    });
    return;
  }

  if (sub === "disable") {
    const webhookId = requireString(parsed.positionals[0], "<webhook_id>");
    const res = await client.requestJson<Record<string, unknown>>(
      `/api/v1/webhooks/${encodeURIComponent(webhookId)}`,
      { method: "DELETE" },
    );
    writeOutput(res, {
      json: jsonMode,
      formatHuman: () => `已停用 Webhook：${webhookId} (status=${res.status || "disabled"})`,
    });
    return;
  }

  if (sub === "test") {
    const webhookId = requireString(parsed.positionals[0], "<webhook_id>");
    const res = await client.requestJson<Record<string, unknown>>(
      `/api/v1/webhooks/${encodeURIComponent(webhookId)}/test`,
      { method: "POST" },
    );
    writeOutput(res, {
      json: jsonMode,
      formatHuman: () => `已入队测试事件：delivery_id=${res.id || "-"} (status=${res.status || "pending"})`,
    });
    return;
  }

  if (sub === "deliveries") {
    const webhookId = requireString(parsed.positionals[0], "<webhook_id>");
    const items = await client.requestJson<Array<Record<string, unknown>>>(
      `/api/v1/webhooks/${encodeURIComponent(webhookId)}/deliveries`,
      { query: { limit: flagInt(parsed.flags, "limit") ?? 50 } },
    );
    writeOutput(
      { webhook_id: webhookId, items, total: items.length },
      {
        json: jsonMode,
        formatHuman: () =>
          items
            .map(
              (d) =>
                `${d.id}  [${d.status}]  ${d.event_type || "-"}  attempts=${d.attempt_count ?? 0}  code=${d.last_status_code ?? "-"}`,
            )
            .join("\n") || "暂无投递记录。",
      },
    );
    return;
  }

  throw new CliError(
    `未知 webhook 子命令：${sub}（可选：list / create / disable <id> / test <id> / deliveries <id>）`,
    { code: "UNKNOWN_SUBCOMMAND", exitCode: EXIT_USAGE },
  );
}
