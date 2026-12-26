import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { flagBool, type ParsedArgs } from "../args.js";
import { loadConfig, resolveConfigPath } from "../config.js";
import { CLI_VERSION } from "../generated/bundledAssets.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_FAILED, logStderr, writeOutput } from "../output.js";
import { findLocalProjectConfig } from "../project_local.js";

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function isNodeVersionSupported(version: string): boolean {
  const parts = version.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  if (parts[0] > 18) return true;
  if (parts[0] === 18 && parts[1] >= 18) return true;
  return false;
}

async function fetchVersionManifest(baseUrl: string): Promise<Record<string, unknown> | null> {
  const url = `${baseUrl.replace(/\/+$/, "")}/cli/version.json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Record<string, unknown>;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleDoctorCommand(
  _parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const cfg = loadConfig();
  const localProject = findLocalProjectConfig();
  const checks: Array<{ name: string; status: "ok" | "warn" | "fail"; message: string; details?: unknown }> = [];

  const nodeOk = isNodeVersionSupported(process.version);
  checks.push({
    name: "node",
    status: nodeOk ? "ok" : "fail",
    message: nodeOk ? `Node.js ${process.version}（满足 >=18.18.0）` : `Node.js ${process.version} 过旧，需 >=18.18.0`,
    details: { version: process.version },
  });

  const manifest = await fetchVersionManifest(client.baseUrl);
  const latestVersion = typeof manifest?.version === "string" ? manifest.version : null;
  const updateAvailable = latestVersion ? compareSemver(latestVersion, CLI_VERSION) > 0 : false;
  checks.push({
    name: "cli_version",
    status: !latestVersion ? "warn" : updateAvailable ? "warn" : "ok",
    message: !latestVersion
      ? `当前 v${CLI_VERSION}（无法访问 ${client.baseUrl}/cli/version.json 检查最新版本）`
      : updateAvailable
        ? `当前 v${CLI_VERSION}，发现新版本 v${latestVersion}（可运行 \`gamejoy update\`）`
        : `当前 v${CLI_VERSION}（已是最新）`,
    details: { current_version: CLI_VERSION, latest_version: latestVersion, update_available: updateAvailable },
  });

  checks.push({
    name: "auth_config",
    status: cfg.token ? "ok" : "fail",
    message: cfg.token
      ? `已配置凭据 (${cfg.key_kind || "token"}) · 服务地址 ${client.baseUrl}`
      : `未登录。请运行 \`gamejoy auth login\` 或 \`gamejoy auth set-key <key>\``,
    details: {
      config_path: resolveConfigPath(),
      base_url: client.baseUrl,
      authenticated: Boolean(cfg.token),
      key_kind: cfg.key_kind || null,
    },
  });

  if (cfg.token) {
    try {
      const whoami = await client.requestJson<Record<string, unknown>>("/api/v1/whoami");
      const project = (whoami.project || {}) as Record<string, unknown>;
      const credits = (whoami.credits || {}) as Record<string, unknown>;
      const caps = (whoami.capabilities || {}) as Record<string, unknown>;
      checks.push({
        name: "api_connection",
        status: "ok",
        message: `项目「${project.name || project.id}」可用 · 积分 ${credits.organization_available ?? "-"} · Pro=${caps.pro_enabled ? "是" : "否"} · 沙盒=${caps.sandbox_ready ? "就绪" : "未就绪"}`,
        details: {
          project,
          credits,
          capabilities: caps,
        },
      });
    } catch (err) {
      checks.push({
        name: "api_connection",
        status: "fail",
        message: `无法校验 /api/v1/whoami：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  checks.push({
    name: "local_project",
    status: localProject ? "ok" : "warn",
    message: localProject
      ? `检测到 ${localProject.path}（project_id=${localProject.config.project_id || "-"}）`
      : "当前目录树未发现 .gamejoy.json（可运行 `gamejoy init` 绑定当前仓库）",
    details: localProject ? { path: localProject.path, config: localProject.config } : null,
  });

  const home = homedir();
  const skillCandidates = [
    join(home, ".agents", "skills", "gamejoy", "SKILL.md"),
    join(home, ".claude", "skills", "gamejoy", "SKILL.md"),
    join(home, ".codex", "skills", "gamejoy", "SKILL.md"),
    join(process.cwd(), ".cursor", "rules", "gamejoy.mdc"),
  ];
  const installedSkills = skillCandidates.filter((p) => existsSync(p));
  checks.push({
    name: "agent_skills",
    status: installedSkills.length > 0 ? "ok" : "warn",
    message:
      installedSkills.length > 0
        ? `已安装 ${installedSkills.length} 处 Agent Skill`
        : "未检测到已安装的 Agent Skill（可运行 `gamejoy skill install`）",
    details: { installed_paths: installedSkills },
  });

  const hasFailure = checks.some((c) => c.status === "fail");
  const result = {
    ok: !hasFailure,
    cli_version: CLI_VERSION,
    base_url: client.baseUrl,
    checks,
  };

  writeOutput(result, {
    json: jsonMode,
    formatHuman: () => {
      const icon = (s: "ok" | "warn" | "fail") => (s === "ok" ? "[OK]" : s === "warn" ? "[WARN]" : "[FAIL]");
      return [
        `GameJoy CLI 环境诊断 (v${CLI_VERSION})：`,
        ...checks.map((c) => `  ${icon(c.status)} ${c.name}: ${c.message}`),
      ].join("\n");
    },
  });
}

export async function handleUpdateCommand(
  parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const checkOnly = flagBool(parsed.flags, "check", false);
  const dryRun = flagBool(parsed.flags, "dry-run", false);
  const manifest = await fetchVersionManifest(client.baseUrl);
  if (!manifest || typeof manifest.version !== "string") {
    throw new CliError(`无法从 ${client.baseUrl}/cli/version.json 获取最新版本清单。`, {
      code: "UPDATE_CHECK_FAILED",
      exitCode: EXIT_FAILED,
    });
  }

  const latestVersion = manifest.version;
  const updateAvailable = compareSemver(latestVersion, CLI_VERSION) > 0;
  const tgzUrl = String(manifest.tgz_url || `${client.baseUrl}/cli/latest.tgz`);
  const installShUrl = String(manifest.install_sh_url || `${client.baseUrl}/cli/install.sh`);
  const installPs1Url = String(manifest.install_ps1_url || `${client.baseUrl}/cli/install.ps1`);
  const isBunCompiled =
    typeof import.meta.url === "string" && import.meta.url.includes("/$bunfs/");

  const installCommands = {
    npm: `npm install -g ${tgzUrl}`,
    unix_shell: `curl -fsSL ${installShUrl} | sh`,
    windows_powershell: `irm ${installPs1Url} | iex`,
  };

  if (checkOnly || dryRun || !updateAvailable) {
    writeOutput(
      {
        current_version: CLI_VERSION,
        latest_version: latestVersion,
        update_available: updateAvailable,
        updated: false,
        install_commands: installCommands,
      },
      {
        json: jsonMode,
        formatHuman: () =>
          updateAvailable
            ? [
                `发现新版本：v${CLI_VERSION} -> v${latestVersion}`,
                `升级命令：${installCommands.npm}`,
                `或单文件重装：${process.platform === "win32" ? installCommands.windows_powershell : installCommands.unix_shell}`,
              ].join("\n")
            : `当前已是最新版本 v${CLI_VERSION}。`,
      },
    );
    return;
  }

  if (isBunCompiled) {
    const cmd = process.platform === "win32" ? installCommands.windows_powershell : installCommands.unix_shell;
    writeOutput(
      {
        current_version: CLI_VERSION,
        latest_version: latestVersion,
        update_available: true,
        updated: false,
        mode: "standalone_binary_manual",
        install_commands: installCommands,
      },
      {
        json: jsonMode,
        formatHuman: () => `当前为免 Node 单文件版（v${CLI_VERSION} -> v${latestVersion}），请运行以下命令覆盖更新：\n  ${cmd}`,
      },
    );
    return;
  }

  logStderr(`正在更新 @gamejoy/cli：v${CLI_VERSION} -> v${latestVersion} …`);
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  try {
    execFileSync(npmBin, ["install", "-g", tgzUrl], { encoding: "utf-8", stdio: "pipe" });
  } catch (err) {
    throw new CliError(
      `自动更新失败：${err instanceof Error ? err.message : String(err)}。请手动执行：${installCommands.npm}`,
      { code: "UPDATE_INSTALL_FAILED", exitCode: EXIT_FAILED, details: { install_commands: installCommands } },
    );
  }

  writeOutput(
    {
      current_version: CLI_VERSION,
      latest_version: latestVersion,
      update_available: true,
      updated: true,
      tgz_url: tgzUrl,
    },
    {
      json: jsonMode,
      formatHuman: () => `更新完成：@gamejoy/cli 已升级至 v${latestVersion}。`,
    },
  );
}
