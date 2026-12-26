import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { flagBool, flagString, requireString, type ParsedArgs } from "../args.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_USAGE, writeOutput } from "../output.js";

export async function handleDesignCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const projectId = await client.resolveActiveProjectId();
  const docs = await client.requestJson<Array<Record<string, unknown>>>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/design-documents`,
  );

  if (!sub || sub === "list") {
    writeOutput(
      { project_id: projectId, items: docs, total: docs.length },
      {
        json: jsonMode,
        formatHuman: () =>
          docs
            .map((d) => `${d.id}  [${d.key || "-"}]  ${d.title || ""}  (${d.updated_at || "-"})`)
            .join("\n") || "暂无设计文档。",
      },
    );
    return;
  }

  if (sub === "get") {
    const query = requireString(parsed.positionals[0], "<doc_id_or_key>");
    const needle = query.toLowerCase();
    const doc = docs.find(
      (d) =>
        String(d.id || "").toLowerCase() === needle ||
        String(d.key || "").toLowerCase() === needle ||
        String(d.title || "").toLowerCase() === needle,
    );
    if (!doc) {
      throw new CliError(`未找到设计文档：${query}（运行 \`gamejoy design list\` 查看可用文档）。`, {
        code: "DESIGN_DOCUMENT_NOT_FOUND",
        exitCode: EXIT_USAGE,
      });
    }
    const outPath = flagString(parsed.flags, "out");
    const markdown = String(doc.markdown || "");
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, markdown, "utf-8");
    }
    writeOutput(
      outPath ? { ...doc, saved_path: outPath } : doc,
      {
        json: jsonMode,
        formatHuman: () =>
          outPath
            ? `已导出设计文档「${doc.title}」(${doc.key}) -> ${outPath}`
            : `# ${doc.title} (${doc.key})\n\n${markdown}`,
      },
    );
    return;
  }

  throw new CliError(`未知 design 子命令：${sub}（可选：list / get <doc_id_or_key>）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleEntityCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const projectId = await client.resolveActiveProjectId();
  const entities = await client.requestJson<Array<Record<string, unknown>>>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/entities`,
  );

  if (!sub || sub === "list") {
    const category = flagString(parsed.flags, "category")?.trim().toLowerCase();
    const includeArchived = flagBool(parsed.flags, "include-archived", false);
    const filtered = entities.filter((e) => {
      if (!includeArchived && e.archived_at) return false;
      if (category && String(e.category || "").toLowerCase() !== category) return false;
      return true;
    });
    writeOutput(
      { project_id: projectId, items: filtered, total: filtered.length },
      {
        json: jsonMode,
        formatHuman: () =>
          filtered
            .map((e) => {
              const assets = Array.isArray(e.assets) ? e.assets.length : 0;
              return `${e.id}  [${e.category || "-"}]  ${e.name || ""}  (绑定素材 ${assets} 项)`;
            })
            .join("\n") || "暂无游戏对象卡。",
      },
    );
    return;
  }

  if (sub === "get") {
    const query = requireString(parsed.positionals[0], "<entity_id_or_name>");
    const needle = query.toLowerCase();
    const entity = entities.find(
      (e) =>
        String(e.id || "").toLowerCase() === needle ||
        String(e.name || "").toLowerCase() === needle,
    );
    if (!entity) {
      throw new CliError(`未找到游戏对象卡：${query}（运行 \`gamejoy entity list\` 查看可用对象）。`, {
        code: "ENTITY_NOT_FOUND",
        exitCode: EXIT_USAGE,
      });
    }
    writeOutput(entity, { json: jsonMode });
    return;
  }

  throw new CliError(`未知 entity 子命令：${sub}（可选：list / get <entity_id_or_name>）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleStyleCommand(
  sub: string | undefined,
  _parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (sub && sub !== "get") {
    throw new CliError(`未知 style 子命令：${sub}（仅支持 get）`, {
      code: "UNKNOWN_SUBCOMMAND",
      exitCode: EXIT_USAGE,
    });
  }
  const data = await client.requestJson<{ style_profile: Record<string, unknown> | null }>(
    "/api/v1/style-profile",
  );
  writeOutput(data, {
    json: jsonMode,
    formatHuman: () => {
      const sp = data.style_profile;
      if (!sp) return "当前项目尚未配置风格档案。";
      const settings = (sp.settings || {}) as Record<string, unknown>;
      const refs = Array.isArray(sp.reference_assets) ? sp.reference_assets : [];
      return [
        `风格档案：${sp.name || "-"} (${sp.id})`,
        `视觉风格：${settings.visual_style || "-"} · 视角：${settings.viewpoint || "-"}`,
        `色板：${Array.isArray(settings.palette) ? settings.palette.join(", ") : "-"}`,
        `参考素材：${refs.length} 张`,
      ].join("\n");
    },
  });
}
