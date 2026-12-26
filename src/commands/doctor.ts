import { execFileSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { flagBool, type ParsedArgs } from "../args.js";
import { loadConfig, resolveConfigPath } from "../config.js";
import { CLI_VERSION } from "../generated/bundledAssets.js";
import { GameJoyApiClient } from "../http.js";
import { CliError, EXIT_FAILED, logStderr, writeOutput } from "../output.js";
import { findLocalProjectConfig } from "../project_local.js";

type InstallMode = "script_lightweight" | "npm_global" | "standalone_binary" | "source_checkout";

interface InstallTarget {
  mode: InstallMode;
  installDir: string;
}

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

function detectInstallTarget(): InstallTarget {
  const isBunCompiled =
    typeof import.meta.url === "string" && import.meta.url.includes("/$bunfs/");
  if (isBunCompiled) {
    return { mode: "standalone_binary", installDir: dirname(process.execPath) };
  }
  let entryFile = fileURLToPath(import.meta.url);
  try {
    entryFile = realpathSync(entryFile);
  } catch {
    // 保持原始文件路径
  }
  // dist/commands/doctor.js -> <pkgRoot>
  const pkgRoot = dirname(dirname(dirname(entryFile)));
  const normalized = pkgRoot.replace(/\\/g, "/");
  if (normalized.includes("/node_modules/@gamejoy/cli")) {
    return { mode: "npm_global", installDir: pkgRoot };
  }
  if (existsSync(join(pkgRoot, "src", "cli.ts"))) {
    return { mode: "source_checkout", installDir: pkgRoot };
  }
  if (existsSync(join(pkgRoot, "dist", "cli.js"))) {
    return { mode: "script_lightweight", installDir: pkgRoot };
  }
  return { mode: "npm_global", installDir: pkgRoot };
}

function findExecutablesInPath(commandName: string): string[] {
  const rawPath = process.env.PATH || "";
  const dirs = rawPath.split(delimiter).filter(Boolean);
  const candidateNames =
    process.platform === "win32"
      ? [`${commandName}.exe`, `${commandName}.cmd`, `${commandName}.bat`]
      : [commandName];
  const seenResolved = new Set<string>();
  const found: string[] = [];

  for (const dir of dirs) {
    for (const name of candidateNames) {
      const candidate = join(dir, name);
      if (!existsSync(candidate)) continue;
      try {
        if (!statSync(candidate).isFile()) continue;
        if (process.platform !== "win32") {
          accessSync(candidate, constants.X_OK);
        }
        const resolved = realpathSync(candidate);
        if (seenResolved.has(resolved)) continue;
        seenResolved.add(resolved);
        found.push(candidate);
      } catch {
        // 不可执行或无权限时跳过
      }
    }
  }
  return found;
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

async function updateLightweightInstallDir(installDir: string, tgzUrl: string): Promise<void> {
  const resp = await fetch(tgzUrl, { method: "GET" });
  if (!resp.ok) {
    throw new Error(`下载安装包失败（HTTP ${resp.status}）：${tgzUrl}`);
  }
  const tgzBuf = Buffer.from(await resp.arrayBuffer());
  const tmpDir = mkdtempSync(join(tmpdir(), "gamejoy-cli-update-"));
  const parentDir = dirname(installDir);
  const stamp = `${process.pid}-${Date.now()}`;
  const stageDir = join(parentDir, `.cli-update-${stamp}`);
  const backupDir = join(parentDir, `.cli-backup-${stamp}`);
  let swapped = false;

  try {
    const tgzPath = join(tmpDir, "latest.tgz");
    writeFileSync(tgzPath, tgzBuf);
    mkdirSync(stageDir, { recursive: true });
    execFileSync("tar", ["-xzf", tgzPath, "--strip-components=1", "-C", stageDir], {
      encoding: "utf-8",
      stdio: "pipe",
    });
    const nextEntry = join(stageDir, "dist", "cli.js");
    if (!existsSync(nextEntry) || !existsSync(join(stageDir, "package.json"))) {
      throw new Error("下载的压缩包缺少 dist/cli.js 或 package.json，已中止更新。");
    }
    try {
      chmodSync(nextEntry, 0o755);
    } catch {
      // Windows 忽略 POSIX 权限位
    }
    // 同盘原子替换并在异常时自动回滚，避免半更新导致 CLI 不可用。
    renameSync(installDir, backupDir);
    try {
      renameSync(stageDir, installDir);
      swapped = true;
    } catch (err) {
      if (!existsSync(installDir) && existsSync(backupDir)) {
        renameSync(backupDir, installDir);
      }
      throw err;
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    if (existsSync(stageDir)) {
      rmSync(stageDir, { recursive: true, force: true });
    }
    if (swapped && existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }
  }
}

export async function handleDoctorCommand(
  _parsed: ParsedArgs,
  client: GameJoyApiClient,
  jsonMode?: boolean,
): Promise<void> {
  const cfg = loadConfig();
  const localProject = findLocalProjectConfig();
  const target = detectInstallTarget();
  const pathBinaries = findExecutablesInPath("gamejoy");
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
    details: {
      current_version: CLI_VERSION,
      latest_version: latestVersion,
      update_available: updateAvailable,
      install_mode: target.mode,
      install_dir: target.installDir,
    },
  });

  checks.push({
    name: "path_binaries",
    status: pathBinaries.length > 1 ? "warn" : "ok",
    message:
      pathBinaries.length > 1
        ? `检测到 ${pathBinaries.length} 个 gamejoy 入口，优先命中 ${pathBinaries[0]}，其余被遮蔽：${pathBinaries.slice(1).join("、")}（建议仅保留一套安装方式）`
        : pathBinaries.length === 1
          ? `唯一入口：${pathBinaries[0]} (${target.mode})`
          : `当前直接运行（${target.mode}：${target.installDir}）`,
    details: { install_mode: target.mode, install_dir: target.installDir, binaries: pathBinaries },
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
    install_mode: target.mode,
    install_dir: target.installDir,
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
  const target = detectInstallTarget();
  const pathBinaries = findExecutablesInPath("gamejoy");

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
        mode: target.mode,
        install_dir: target.installDir,
        install_commands: installCommands,
      },
      {
        json: jsonMode,
        formatHuman: () =>
          updateAvailable
            ? [
                `发现新版本：v${CLI_VERSION} -> v${latestVersion}（安装模式：${target.mode}）`,
                `一键更新：gamejoy update`,
                `手动升级（npm）：${installCommands.npm}`,
                `手动升级（脚本）：${process.platform === "win32" ? installCommands.windows_powershell : installCommands.unix_shell}`,
              ].join("\n")
            : `当前已是最新版本 v${CLI_VERSION}（安装模式：${target.mode}）。`,
      },
    );
    return;
  }

  if (target.mode === "standalone_binary") {
    const cmd = process.platform === "win32" ? installCommands.windows_powershell : installCommands.unix_shell;
    writeOutput(
      {
        current_version: CLI_VERSION,
        latest_version: latestVersion,
        update_available: true,
        updated: false,
        mode: "standalone_binary",
        install_dir: target.installDir,
        install_commands: installCommands,
      },
      {
        json: jsonMode,
        formatHuman: () => `当前为免 Node 单文件版（v${CLI_VERSION} -> v${latestVersion}），请运行以下命令覆盖更新：\n  ${cmd}`,
      },
    );
    return;
  }

  if (target.mode === "source_checkout") {
    writeOutput(
      {
        current_version: CLI_VERSION,
        latest_version: latestVersion,
        update_available: true,
        updated: false,
        mode: "source_checkout",
        install_dir: target.installDir,
        install_commands: installCommands,
      },
      {
        json: jsonMode,
        formatHuman: () =>
          `当前正在源码目录运行（${target.installDir}），已跳过自动覆盖；请拉取最新代码并执行 \`npm run build\`。`,
      },
    );
    return;
  }

  logStderr(`正在更新 @gamejoy/cli（${target.mode}）：v${CLI_VERSION} -> v${latestVersion} …`);

  if (target.mode === "script_lightweight") {
    try {
      await updateLightweightInstallDir(target.installDir, tgzUrl);
    } catch (err) {
      const cmd = process.platform === "win32" ? installCommands.windows_powershell : installCommands.unix_shell;
      throw new CliError(
        `原地更新 ${target.installDir} 失败：${err instanceof Error ? err.message : String(err)}。请手动执行：${cmd}`,
        { code: "UPDATE_INSTALL_FAILED", exitCode: EXIT_FAILED, details: { install_dir: target.installDir, install_commands: installCommands } },
      );
    }
  } else {
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    try {
      execFileSync(npmBin, ["install", "-g", tgzUrl], { encoding: "utf-8", stdio: "pipe" });
    } catch (err) {
      throw new CliError(
        `自动更新失败：${err instanceof Error ? err.message : String(err)}。请手动执行：${installCommands.npm}`,
        { code: "UPDATE_INSTALL_FAILED", exitCode: EXIT_FAILED, details: { install_commands: installCommands } },
      );
    }
  }

  const shadowWarning =
    pathBinaries.length > 1
      ? `检测到多个 gamejoy 入口（${pathBinaries.join("、")}），如版本号未变化请清理重复安装。`
      : undefined;

  writeOutput(
    {
      current_version: CLI_VERSION,
      latest_version: latestVersion,
      update_available: true,
      updated: true,
      mode: target.mode,
      install_dir: target.installDir,
      tgz_url: tgzUrl,
      ...(shadowWarning ? { warning: shadowWarning } : {}),
    },
    {
      json: jsonMode,
      formatHuman: () =>
        [
          `更新完成：@gamejoy/cli 已升级至 v${latestVersion}（${target.mode}：${target.installDir}）。`,
          ...(shadowWarning ? [`提示：${shadowWarning}`] : []),
        ].join("\n"),
    },
  );
}
