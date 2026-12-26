import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname } from "node:path";
import { flagBool, flagString, flagStrings, requireString, type ParsedArgs } from "../args.js";
import {
  clearConfig,
  DEFAULT_BASE_URL,
  loadConfig,
  resolveConfigPath,
  saveConfig,
} from "../config.js";
import { GameJoyApiClient } from "../http.js";
import {
  CliError,
  EXIT_AUTH,
  EXIT_FAILED,
  EXIT_USAGE,
  logStderr,
  writeOutput,
} from "../output.js";

function openInBrowser(url: string): void {
  const platform = process.platform;
  if (platform === "darwin") {
    execFile("open", [url], () => {});
  } else if (platform === "win32") {
    execFile("cmd", ["/c", "start", "", url], () => {});
  } else {
    execFile("xdg-open", [url], () => {});
  }
}

export async function handleAuthCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "status") {
    const cfg = loadConfig();
    writeOutput(
      {
        authenticated: Boolean(cfg.token),
        base_url: cfg.base_url,
        key_kind: cfg.key_kind || null,
        key_prefix: cfg.key_prefix || (cfg.token ? `${cfg.token.slice(0, 15)}...` : null),
        project_id: cfg.project_id || null,
        project_name: cfg.project_name || null,
        user_email: cfg.user_email || null,
        config_path: resolveConfigPath(),
      },
      {
        json: jsonMode,
        formatHuman: (d) => {
          const obj = d as Record<string, unknown>;
          if (!obj.authenticated) {
            return `未登录（服务地址：${obj.base_url}）。请运行 \`gamejoy auth login\` 或 \`gamejoy auth set-key <key>\`。`;
          }
          return [
            `登录状态：已认证 (${obj.key_kind || "token"})`,
            `服务地址：${obj.base_url}`,
            `账号：${obj.user_email || "-"}`,
            `当前项目：${obj.project_name || obj.project_id || "-"}`,
            `配置文件：${obj.config_path}`,
          ].join("\n");
        },
      },
    );
    return;
  }

  if (sub === "set-key") {
    const rawKey = requireString(parsed.positionals[0], "<api_key>");
    const current = loadConfig();
    const baseUrl = (flagString(parsed.flags, "url") || current.base_url || DEFAULT_BASE_URL).replace(/\/+$/, "");
    const client = new GameJoyApiClient({ base_url: baseUrl, token: rawKey });
    const whoami = await client.requestJson<Record<string, unknown>>("/api/v1/whoami");
    const project = (whoami.project || {}) as Record<string, unknown>;
    const user = (whoami.user || {}) as Record<string, unknown>;
    const configPath = saveConfig({
      base_url: baseUrl,
      token: rawKey,
      key_kind: (whoami.key_kind as "cli_user_token" | "project_api_key") || "project_api_key",
      key_id: String(whoami.key_id || ""),
      key_prefix: rawKey.slice(0, 15),
      project_id: String(project.id || ""),
      project_name: String(project.name || ""),
      user_email: String(user.email || ""),
      user_display_name: String(user.display_name || ""),
    });
    writeOutput(
      { ok: true, config_path: configPath, whoami },
      {
        json: jsonMode,
        formatHuman: () =>
          `凭据已保存到 ${configPath}\n项目：${project.name || project.id}\n默认画布投影：${whoami.default_canvas_projection}`,
      },
    );
    return;
  }

  if (sub === "login") {
    const current = loadConfig();
    const explicitUrl = flagString(parsed.flags, "url");
    const baseUrl = (explicitUrl || current.base_url || DEFAULT_BASE_URL).replace(/\/+$/, "");
    const clientName = flagString(parsed.flags, "name") || "GameJoy CLI";
    const noBrowser = flagBool(parsed.flags, "no-browser", false);
    const client = new GameJoyApiClient({ base_url: baseUrl });

    if (!explicitUrl && baseUrl !== DEFAULT_BASE_URL) {
      logStderr(`目标服务：${baseUrl}（沿用上次配置；如需切换线上请运行 gamejoy auth login --url ${DEFAULT_BASE_URL}）`);
    } else {
      logStderr(`目标服务：${baseUrl}`);
    }

    const started = await client.requestJson<{
      session_id: string;
      device_code: string;
      user_code: string;
      verification_url: string;
      expires_in: number;
      interval: number;
    }>("/api/v1/auth/cli-sessions", {
      method: "POST",
      requireAuth: false,
      body: {
        client_name: clientName,
        hostname: hostname().slice(0, 128),
      },
    });

    logStderr(`请在浏览器完成授权确认：`);
    logStderr(`  链接：${started.verification_url}`);
    logStderr(`  核对短码：${started.user_code}`);
    if (!noBrowser) {
      openInBrowser(started.verification_url);
      logStderr("已尝试自动打开浏览器，等待确认中…");
    }

    const deadline = Date.now() + Math.max(60, started.expires_in) * 1000;
    const pollMs = Math.max(1500, (started.interval || 2) * 1000);
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      const polled = await client.requestJson<Record<string, unknown>>(
        "/api/v1/auth/cli-sessions/token",
        {
          method: "POST",
          requireAuth: false,
          body: { device_code: started.device_code },
        },
      );
      const st = String(polled.status || "");
      if (st === "pending") {
        continue;
      }
      if (st === "denied") {
        throw new CliError("浏览器端已拒绝本次 CLI 授权。", {
          code: "CLI_AUTH_DENIED",
          exitCode: EXIT_AUTH,
        });
      }
      if (st === "expired" || st === "consumed") {
        throw new CliError("CLI 授权会话已过期，请重新运行 `gamejoy auth login`。", {
          code: "CLI_AUTH_EXPIRED",
          exitCode: EXIT_AUTH,
        });
      }
      if (st === "approved" && typeof polled.token === "string") {
        const user = (polled.user || {}) as Record<string, unknown>;
        const configPath = saveConfig({
          base_url: baseUrl,
          token: polled.token,
          key_kind: "cli_user_token",
          key_id: String(polled.key_id || ""),
          key_prefix: String(polled.key_prefix || ""),
          project_id: String(polled.project_id || ""),
          project_name: String(polled.project_name || ""),
          user_email: String(user.email || ""),
          user_display_name: String(user.display_name || ""),
        });
        const safeOutput = {
          ok: true,
          config_path: configPath,
          key_id: polled.key_id,
          key_prefix: polled.key_prefix,
          project_id: polled.project_id,
          project_name: polled.project_name,
          scopes: polled.scopes,
          credit_limit: polled.credit_limit ?? null,
          user,
        };
        writeOutput(safeOutput, {
          json: jsonMode,
          formatHuman: () =>
            [
              `登录成功！Token 已安全保存至 ${configPath}`,
              `账号：${user.display_name || user.email} (${user.email || "-"})`,
              `默认项目：${polled.project_name} (${polled.project_id})`,
              `画布投影：默认显示在画布上（可在任意命令加 --no-canvas 关闭）`,
            ].join("\n"),
        });
        return;
      }
    }
    throw new CliError("等待浏览器授权超时，请重新运行 `gamejoy auth login`。", {
      code: "CLI_AUTH_TIMEOUT",
      exitCode: EXIT_FAILED,
    });
  }

  if (sub === "logout") {
    const cfg = loadConfig();
    let serverRevoked = false;
    if (cfg.token && cfg.token.startsWith("gk_cli_")) {
      try {
        const client = new GameJoyApiClient(cfg);
        await client.requestJson("/api/v1/auth/logout", { method: "POST" });
        serverRevoked = true;
      } catch {
        serverRevoked = false;
      }
    }
    const localCleared = clearConfig();
    writeOutput(
      { ok: true, server_revoked: serverRevoked, local_cleared: localCleared },
      {
        json: jsonMode,
        formatHuman: () =>
          `已退出登录（服务端撤销：${serverRevoked ? "是" : "跳过"}，本地配置已清理：${localCleared ? "是" : "无本地配置"}）。`,
      },
    );
    return;
  }

  throw new CliError(`未知 auth 子命令：${sub}（可选：login / set-key / status / logout）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}

export async function handleWhoamiCommand(
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const data = await client.requestJson<Record<string, unknown>>("/api/v1/whoami");
  writeOutput(data, {
    json: jsonMode,
    formatHuman: () => {
      const user = (data.user || {}) as Record<string, unknown>;
      const project = (data.project || {}) as Record<string, unknown>;
      const credits = (data.credits || {}) as Record<string, unknown>;
      const caps = (data.capabilities || {}) as Record<string, unknown>;
      return [
        `账号：${user.display_name || "-"} <${user.email || "-"}>`,
        `凭据：${data.key_name} (${data.key_kind})`,
        `当前项目：${project.name} (${project.id})`,
        `可用积分：${credits.organization_available}（凭据限额：${credits.key_remaining ?? "不限"}）`,
        `默认画布投影：${data.default_canvas_projection}`,
        `Pro 能力：${caps.pro_enabled ? "已开通" : "未开通"} · 沙盒：${caps.sandbox_ready ? "就绪" : "未就绪"}`,
      ].join("\n");
    },
  });
}

export async function handleProjectCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  if (!sub || sub === "list") {
    const data = await client.requestJson<{
      active_project_id: string;
      can_switch_project: boolean;
      items: Array<Record<string, unknown>>;
    }>("/api/v1/projects");
    writeOutput(data, {
      json: jsonMode,
      formatHuman: () => {
        if (!data.items.length) return "暂无可访问项目。";
        return data.items
          .map((item) => {
            const mark = item.id === data.active_project_id ? "*" : " ";
            return `${mark} ${item.id}  ${item.name}${item.organization_name ? ` (${item.organization_name})` : ""}`;
          })
          .join("\n");
      },
    });
    return;
  }

  if (sub === "use") {
    const targetId = requireString(parsed.positionals[0], "<project_id>");
    const cfg = loadConfig();
    const probeClient = new GameJoyApiClient({ ...cfg, project_id: targetId });
    const whoami = await probeClient.requestJson<Record<string, unknown>>("/api/v1/whoami");
    const project = (whoami.project || {}) as Record<string, unknown>;
    saveConfig({
      ...cfg,
      project_id: String(project.id || targetId),
      project_name: String(project.name || ""),
    });
    writeOutput(
      { ok: true, project },
      {
        json: jsonMode,
        formatHuman: () => `已切换默认项目为：${project.name} (${project.id})`,
      },
    );
    return;
  }

  if (sub === "create") {
    const name = requireString(parsed.positionals[0] || flagString(parsed.flags, "name"), "<project_name>");
    const body: Record<string, unknown> = {
      name,
      ...(flagString(parsed.flags, "game-type") ? { game_type: flagString(parsed.flags, "game-type") } : {}),
      ...(flagString(parsed.flags, "engine") ? { target_engine: flagString(parsed.flags, "engine") } : {}),
      ...(flagString(parsed.flags, "template") ? { template_key: flagString(parsed.flags, "template") } : {}),
      ...(flagStrings(parsed.flags, "platform").length
        ? { target_platforms: flagStrings(parsed.flags, "platform") }
        : {}),
    };
    const created = await client.requestJson<Record<string, unknown>>("/api/v1/projects", {
      method: "POST",
      body,
    });
    const autoUse = flagBool(parsed.flags, "use", false);
    if (autoUse && typeof created.id === "string" && created.id) {
      const cfg = loadConfig();
      saveConfig({
        ...cfg,
        project_id: created.id,
        project_name: String(created.name || name),
      });
    }
    writeOutput(
      autoUse ? { ...created, switched_active: true } : created,
      {
        json: jsonMode,
        formatHuman: () =>
          `已创建项目：${created.name} (${created.id})${autoUse ? "\n已自动切换为当前默认项目。" : ""}`,
      },
    );
    return;
  }

  if (sub === "instructions") {
    const data = await client.requestJson<Record<string, unknown>>("/api/v1/agent-settings");
    const outPath = flagString(parsed.flags, "out");
    const content = String(data.content || "");
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, content, "utf-8");
    }
    writeOutput(
      outPath ? { ...data, saved_path: outPath } : data,
      {
        json: jsonMode,
        formatHuman: () =>
          outPath
            ? `已保存项目 AGENTS.md (rev ${data.revision ?? 0}) -> ${outPath}`
            : content || "当前项目尚未配置 AGENTS.md 指令。",
      },
    );
    return;
  }

  throw new CliError(`未知 project 子命令：${sub}（可选：list / use <project_id> / create <name> / instructions）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
