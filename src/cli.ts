#!/usr/bin/env node

import { flagBool, flagString, parseArgv } from "./args.js";
import { handleAssetCommand } from "./commands/assets.js";
import { handleAuthCommand, handleProjectCommand, handleWhoamiCommand } from "./commands/auth.js";
import { handleBatchCommand } from "./commands/batch.js";
import {
  handleBillingCommand,
  handleJobCommand,
  handleProvidersCommand,
  handleQuoteCommand,
} from "./commands/catalog.js";
import { handleDesignCommand, handleEntityCommand, handleStyleCommand } from "./commands/context.js";
import { handleDoctorCommand, handleUpdateCommand } from "./commands/doctor.js";
import { handleGenerateCommand } from "./commands/generate.js";
import {
  handleAudioVideoCommand,
  handleBoardCommand,
  handleImageCommand,
  handleMotionCommand,
  handleSequenceCommand,
} from "./commands/media.js";
import { handleProc3dCommand } from "./commands/proc3d.js";
import { handleSkillCommand } from "./commands/skill.js";
import { handleCanvasCommand, handleInitCommand, handlePullCommand } from "./commands/sync.js";
import { handleWebhookCommand } from "./commands/webhook.js";
import {
  handleMapCommand,
  handleModelCommand,
  handleStackCommand,
  handleVfxCommand,
  handleVoiceCommand,
} from "./commands/workshop.js";
import { loadConfig } from "./config.js";
import { CLI_VERSION } from "./generated/bundledAssets.js";
import { GameJoyApiClient } from "./http.js";
import { CliError, EXIT_OK, EXIT_USAGE, writeError, writeOutput } from "./output.js";
import { lookupSchema } from "./schemas.js";

const HELP_TEXT = `GameJoy.AI CLI (gamejoy / gj) v${CLI_VERSION}
面向游戏开发者与外部 AI 智能体（Claude Code / Cursor / Codex / Antigravity）的官方命令行工具。

常用命令：
  auth login | set-key | status | logout   浏览器一键登录或配置 API Key
  whoami / init / doctor / update          身份校验、项目绑定(.gamejoy.json)、环境诊断与自更新
  project list | use | create | instructions
  design list | get / entity list | get / style get
  providers list [--capability ...]         查询可用 AI 模型目录
  billing status | usage / quote <job_type> 查询积分、用量与 0 积分估价
  job list | get | wait | cancel            查看、等待或取消异步任务

  asset upload | list | get | download | check | export
  gen image | video | 3d | music | sfx | voice [--style-profile current]
  image bg-remove | pixel-fix | upscale | crop | transform | slice-grid | process
  board detect | refine | cutout | export
  seq list | get | from-video | clean | mirror | export-frames | export-spine
  motion poses | list | run | status | wait | cancel
  proc3d catalog | build | update | revisions | get
  voice list / model convert --to fbx|obj
  map list | get | export / stack list | get / vfx list | get
  audio process / video transcode

  canvas list / pull [--group ...] [--dry-run] [--force]
  batch plan | run -f <plan.json> [--max-credits N] [--concurrency 3] [--resume]
  webhook list | create | disable | test | deliveries

  schema [command...]                       输出机器可读 JSON Schema（供智能体按需自省）
  skill install [--target auto|claude|agents|codex|cursor]

全局选项：
  --json / --human          强制 JSON 或可读文本输出（非 TTY 管道默认纯 JSON）
  --project, -p <id>        本次命令临时指定目标项目 ID（优先级高于 .gamejoy.json）
  --url <base_url>          临时指定服务端地址（默认 https://gamejoy.ai）
  --no-canvas               不在画布显示产出结果（默认在画布显示）
  --quote-only              仅 0 积分报价，不提交任务
  --max-credits <N>         设置本次任务积分预算上限，超出直接拦截
  --wait                    等待异步任务完成
  -o, --out <path>          配合 --wait / 同步命令自动下载结果到本地路径
  -v, --version             显示版本
  -h, --help                显示帮助
`;

export async function runCli(argv: string[]): Promise<number> {
  const parsed = parseArgv(argv);
  const explicitJson = flagBool(parsed.flags, "json", false)
    ? true
    : flagBool(parsed.flags, "human", false)
      ? false
      : undefined;

  try {
    if (flagBool(parsed.flags, "version", false)) {
      writeOutput(
        { name: "@gamejoy/cli", version: CLI_VERSION },
        { json: explicitJson, formatHuman: () => `gamejoy ${CLI_VERSION}` },
      );
      return EXIT_OK;
    }

    const [cmd, sub, ...rest] = parsed.positionals;
    if (!cmd || cmd === "help" || (flagBool(parsed.flags, "help", false) && !cmd)) {
      process.stdout.write(HELP_TEXT);
      return EXIT_OK;
    }

    if (flagBool(parsed.flags, "help", false)) {
      const schemaDoc = lookupSchema([cmd, ...(sub ? [sub] : [])]);
      writeOutput(schemaDoc, { json: explicitJson });
      return EXIT_OK;
    }

    if (cmd === "schema") {
      const doc = lookupSchema(sub ? [sub, ...rest] : []);
      writeOutput(doc, { json: explicitJson ?? true });
      return EXIT_OK;
    }

    if (cmd === "skill") {
      await handleSkillCommand(sub, { positionals: rest, flags: parsed.flags }, explicitJson);
      return EXIT_OK;
    }

    if (cmd === "auth") {
      await handleAuthCommand(sub, { positionals: rest, flags: parsed.flags }, explicitJson);
      return EXIT_OK;
    }

    const cfg = loadConfig();
    // webhook create 使用 --url 表示回调目标地址，不能被全局 API 地址覆盖逻辑劫持。
    const overrideUrl =
      flagString(parsed.flags, "api-url") ||
      (cmd !== "webhook" && cmd !== "webhooks" ? flagString(parsed.flags, "url") : undefined);
    const overrideProject = flagString(parsed.flags, "project");
    const client = new GameJoyApiClient({
      base_url: overrideUrl || cfg.base_url,
      token: cfg.token,
      project_id: overrideProject || cfg.project_id,
    });

    const subParsed = { positionals: rest, flags: parsed.flags };
    const topParsed = { positionals: sub ? [sub, ...rest] : [], flags: parsed.flags };

    switch (cmd) {
      case "whoami":
        await handleWhoamiCommand(client, explicitJson);
        return EXIT_OK;
      case "init":
        await handleInitCommand(topParsed, client, explicitJson);
        return EXIT_OK;
      case "doctor":
        await handleDoctorCommand(topParsed, client, explicitJson);
        return EXIT_OK;
      case "update":
        await handleUpdateCommand(topParsed, client, explicitJson);
        return EXIT_OK;
      case "project":
      case "projects":
        await handleProjectCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "design":
      case "designs":
        await handleDesignCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "entity":
      case "entities":
        await handleEntityCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "style":
        await handleStyleCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "providers":
        await handleProvidersCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "billing":
        await handleBillingCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "quote":
        await handleQuoteCommand(topParsed, client, explicitJson);
        return EXIT_OK;
      case "job":
      case "jobs":
        await handleJobCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "asset":
      case "assets":
        await handleAssetCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "gen":
      case "generate":
        await handleGenerateCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "image":
        await handleImageCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "board":
        await handleBoardCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "seq":
      case "sequence":
        await handleSequenceCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "motion":
        await handleMotionCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "audio":
      case "video":
        await handleAudioVideoCommand(cmd, sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "proc3d":
        await handleProc3dCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "voice":
      case "voices":
        await handleVoiceCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "map":
      case "maps":
        await handleMapCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "stack":
      case "stacks":
        await handleStackCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "vfx":
        await handleVfxCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "model":
        await handleModelCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "canvas":
        await handleCanvasCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "pull":
        await handlePullCommand(topParsed, client, explicitJson);
        return EXIT_OK;
      case "batch":
        await handleBatchCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      case "webhook":
      case "webhooks":
        await handleWebhookCommand(sub, subParsed, client, explicitJson);
        return EXIT_OK;
      default:
        throw new CliError(
          `未知命令：${cmd}。运行 \`gamejoy --help\` 或 \`gamejoy schema\` 查看可用命令。`,
          { code: "UNKNOWN_COMMAND", exitCode: EXIT_USAGE },
        );
    }
  } catch (err) {
    return writeError(err, { json: explicitJson });
  }
}

const isBunCompiled =
  typeof import.meta.url === "string" && import.meta.url.includes("/$bunfs/");
const entryArg = (process.argv[1] || "").toLowerCase();
const isMain =
  isBunCompiled ||
  entryArg.endsWith("/cli.js") ||
  entryArg.endsWith("\\cli.js") ||
  entryArg.endsWith("/gamejoy") ||
  entryArg.endsWith("\\gamejoy") ||
  entryArg.endsWith("/gamejoy.exe") ||
  entryArg.endsWith("\\gamejoy.exe") ||
  entryArg.endsWith("/gj") ||
  entryArg.endsWith("\\gj") ||
  entryArg.endsWith("/gj.exe") ||
  entryArg.endsWith("\\gj.exe");

if (isMain) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exit(code);
  });
}
