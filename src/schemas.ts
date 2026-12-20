/**
 * `gamejoy schema [command...]` 机器可读命令自省表：
 * 让外部 AI 智能体按需拉取任意命令的参数契约，静态上下文开销几乎为 0。
 */

export interface CommandSchemaDoc {
  command: string;
  summary: string;
  billing: "free" | "credits" | "pro_sandbox";
  canvas_default: "source_and_results" | "none" | "n/a";
  examples: string[];
  parameters: Record<
    string,
    {
      type: string;
      required?: boolean;
      default?: unknown;
      enum?: string[];
      description: string;
    }
  >;
}

export const COMMAND_SCHEMAS: Record<string, CommandSchemaDoc> = {
  "auth login": {
    command: "gamejoy auth login",
    summary: "打开浏览器一键授权登录 GameJoy，自动保存个人 CLI Token（支持跨项目切换与默认上画布）",
    billing: "free",
    canvas_default: "n/a",
    examples: [
      "gamejoy auth login",
      "gamejoy auth login --url https://gamejoy.ai --no-browser",
    ],
    parameters: {
      "--url": { type: "string", default: "https://gamejoy.ai", description: "GameJoy 服务地址" },
      "--name": { type: "string", default: "GameJoy CLI", description: "授权客户端显示名" },
      "--no-browser": { type: "boolean", default: false, description: "不自动拉起浏览器（适合 SSH 无头终端）" },
    },
  },
  "auth set-key": {
    command: "gamejoy auth set-key <gk_live_...>",
    summary: "保存项目级 API Key 到本地配置文件（适合 CI 或严格单项目限额隔离）",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy auth set-key gk_live_xxx --url https://gamejoy.ai"],
    parameters: {
      "<api_key>": { type: "string", required: true, description: "项目 API Key（gk_live_...）" },
      "--url": { type: "string", default: "https://gamejoy.ai", description: "GameJoy 服务地址" },
    },
  },
  "whoami": {
    command: "gamejoy whoami",
    summary: "查看当前登录身份、活跃项目、积分余额、权限 Scope、Pro 权益与沙盒就绪状态",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy whoami --json"],
    parameters: {},
  },
  "project list": {
    command: "gamejoy project list",
    summary: "列出当前账号可访问的项目列表",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy project list --json"],
    parameters: {},
  },
  "project use": {
    command: "gamejoy project use <project_id>",
    summary: "切换默认工作项目（仅浏览器授权 CLI Token 支持）",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy project use proj_123"],
    parameters: {
      "<project_id>": { type: "string", required: true, description: "目标项目 ID" },
    },
  },
  "providers list": {
    command: "gamejoy providers list",
    summary: "查询当前可用的 AI 模型目录与能力配置",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy providers list --capability image_generation --json"],
    parameters: {
      "--capability": {
        type: "string",
        enum: ["image_generation", "video_generation", "model_3d_generation", "music_generation", "sound_effect_generation", "dialogue_generation"],
        description: "按能力筛选模型目录",
      },
    },
  },
  "asset upload": {
    command: "gamejoy asset upload <local_file>",
    summary: "上传本地图片或 MP4 视频到当前项目（默认投影到画布，--no-canvas 可关闭）",
    billing: "free",
    canvas_default: "source_and_results",
    examples: ["gamejoy asset upload ./hero.png --json"],
    parameters: {
      "<local_file>": { type: "string", required: true, description: "本地图片（PNG/JPG/WEBP/GIF）或 MP4 路径" },
      "--no-canvas": { type: "boolean", default: false, description: "仅入素材库，不显示在画布上" },
    },
  },
  "asset download": {
    command: "gamejoy asset download <asset_id> -o <local_path>",
    summary: "下载项目内任意资产原文件（PNG/GLB/MP4/WAV/ZIP）到本地路径",
    billing: "free",
    canvas_default: "n/a",
    examples: ["gamejoy asset download abc123 -o ./assets/cherry.glb"],
    parameters: {
      "<asset_id>": { type: "string", required: true, description: "项目资产 ID" },
      "-o, --out": { type: "string", required: true, description: "本地保存路径" },
    },
  },
  "gen image": {
    command: "gamejoy gen image <prompt>",
    summary: "生成游戏图片素材（支持文生图/图生图/参考图自动上传、默认上画布、--wait -o 自动落盘）",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: [
      "gamejoy gen image \"像素风女骑士立绘\" --type character --size 2K --wait -o ./assets/knight.png",
      "gamejoy gen image \"持剑像素女骑士\" --ref ./sketch.png --quote-only",
    ],
    parameters: {
      "<prompt>": { type: "string", required: true, description: "画面描述提示词" },
      "--type": { type: "string", default: "character", description: "素材类型（character/icon/prop/scene/texture/ui/character_three_view/sprite_sheet 等）" },
      "--size": { type: "string", default: "2K", description: "分辨率档位（1K/2K/4K）" },
      "--aspect-ratio": { type: "string", description: "宽高比（如 1:1 / 16:9 / 3:4）" },
      "--count": { type: "integer", default: 1, description: "生成张数（1-4）" },
      "--ref": { type: "string[]", description: "参考图（Asset ID 或本地文件路径，可多次传入，自动上传）" },
      "--provider": { type: "string", description: "可选指定供应商" },
      "--model": { type: "string", description: "可选指定模型 ID" },
      "--params-json": { type: "json", description: "附加透传 parameters JSON 对象" },
      "--quote-only": { type: "boolean", default: false, description: "仅 0 积分报价不提交任务" },
      "--max-credits": { type: "integer", description: "最大允许扣费积分，超出直接拦截" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "--wait": { type: "boolean", default: false, description: "阻塞等待任务完成" },
      "-o, --out": { type: "string", description: "配合 --wait 将结果直接下载到本地路径" },
    },
  },
  "gen video": {
    command: "gamejoy gen video",
    summary: "生成角色动作或场景视频（支持本地首帧自动上传、绿幕/黑底彩幕设置与自动落盘）",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: ["gamejoy gen video --image ./hero.png --prompt \"行走循环动画\" --chroma-backdrop auto --wait -o ./walk.mp4"],
    parameters: {
      "--prompt": { type: "string", description: "动作或镜头描述" },
      "--image": { type: "string", description: "首帧图片（Asset ID 或本地文件路径，自动上传）" },
      "--duration": { type: "integer", default: 5, description: "视频时长（秒）" },
      "--chroma-backdrop": { type: "string", enum: ["none", "auto", "green", "blue", "black"], description: "彩幕纯色底设置（便于后续 0 积分抠图转序列帧）" },
      "--provider": { type: "string", description: "可选供应商" },
      "--model": { type: "string", description: "可选模型 ID" },
      "--quote-only": { type: "boolean", default: false, description: "仅报价" },
      "--max-credits": { type: "integer", description: "积分预算上限" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载输出路径" },
    },
  },
  "gen 3d": {
    command: "gamejoy gen 3d",
    summary: "文生或图生 3D GLB 模型资产",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: ["gamejoy gen 3d --image ./hero.png --wait -o ./assets/hero.glb"],
    parameters: {
      "--prompt": { type: "string", description: "文生 3D 描述" },
      "--image": { type: "string[]", description: "图生 3D 参考图（Asset ID 或本地文件，可传多张）" },
      "--provider": { type: "string", description: "可选 3D 供应商" },
      "--model": { type: "string", description: "可选 3D 模型 ID" },
      "--quote-only": { type: "boolean", default: false, description: "仅报价" },
      "--max-credits": { type: "integer", description: "积分预算上限" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载 .glb 输出路径" },
    },
  },
  "gen music": {
    command: "gamejoy gen music <prompt>",
    summary: "生成游戏背景音乐（BGM）",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: ["gamejoy gen music \"8-bit dungeon boss theme\" --duration 30 --wait -o ./bgm.mp3"],
    parameters: {
      "<prompt>": { type: "string", required: true, description: "音乐风格与氛围描述" },
      "--duration": { type: "integer", default: 30, description: "时长（秒）" },
      "--kind": { type: "string", default: "bgm_preview", description: "音乐类型" },
      "--provider": { type: "string", description: "可选供应商" },
      "--model": { type: "string", description: "可选模型" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载路径" },
    },
  },
  "gen sfx": {
    command: "gamejoy gen sfx <prompt>",
    summary: "生成游戏音效（支持开源或商业音效模型）",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: ["gamejoy gen sfx \"metallic sword clash\" --wait -o ./sfx/clash.wav"],
    parameters: {
      "<prompt>": { type: "string", required: true, description: "音效描述" },
      "--duration": { type: "number", description: "时长（秒）" },
      "--provider": { type: "string", description: "可选商业供应商（传入时走 provider 音效接口）" },
      "--model": { type: "string", description: "可选模型 ID" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载路径" },
    },
  },
  "gen voice": {
    command: "gamejoy gen voice",
    summary: "按台词列表批量合成角色配音音频",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: ["gamejoy gen voice --params-json '{\"batch_name\":\"Intro\",\"output_format\":\"mp3_44100_128\",\"lines\":[...]}' --wait"],
    parameters: {
      "--params-json": { type: "json", required: true, description: "DialogueGenerateRequest 参数 JSON" },
      "--provider": { type: "string", description: "可选供应商" },
      "--model": { type: "string", description: "可选模型" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载路径" },
    },
  },
  "image bg-remove": {
    command: "gamejoy image bg-remove <asset_or_file>",
    summary: "图片去背景：支持免费无模型 color_key（绿幕/纯色/黑底发光/白底透明）与 AI BiRefNet",
    billing: "free",
    canvas_default: "source_and_results",
    examples: [
      "gamejoy image bg-remove ./sprite.png --method color_key --key-mode chroma_matte --wait -o ./sprite_nobg.png",
      "gamejoy image bg-remove ./hero.png --method birefnet --wait -o ./hero_nobg.png",
    ],
    parameters: {
      "<asset_or_file>": { type: "string", required: true, description: "Asset ID 或本地图片路径（自动上传）" },
      "--method": { type: "string", default: "color_key", enum: ["color_key", "birefnet"], description: "去背方式" },
      "--key-mode": { type: "string", default: "solid", enum: ["solid", "chroma_matte", "luma_black", "luma_white"], description: "color_key 键控模式" },
      "--background-color": { type: "string", default: "auto", description: "背景色（auto 或 #RRGGBB）" },
      "--tolerance": { type: "integer", description: "容差 0-255" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载路径" },
    },
  },
  "image pixel-fix": {
    command: "gamejoy image pixel-fix <asset_or_file>",
    summary: "自动检测真实像素网格并重建 pixel-perfect 像素画 PNG",
    billing: "free",
    canvas_default: "source_and_results",
    examples: ["gamejoy image pixel-fix ./ai_pixel.png --scale 1 --wait -o ./clean_pixel.png"],
    parameters: {
      "<asset_or_file>": { type: "string", required: true, description: "Asset ID 或本地图片路径" },
      "--mode": { type: "string", default: "full", enum: ["full", "fast"], description: "检测模式（full 完整 / fast 快速）" },
      "--scale": { type: "integer", default: 1, enum: ["1", "2", "4", "8"], description: "输出整数倍放大倍数" },
      "--colors": { type: "integer", description: "可选色板聚类数（0 为自动，或 2-64）" },
      "--step": { type: "number", description: "可选强制像素步长（1.0-64.0）" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "--wait": { type: "boolean", default: false, description: "等待完成" },
      "-o, --out": { type: "string", description: "下载路径" },
    },
  },
  "image crop": {
    command: "gamejoy image crop <asset_or_file> --x <x> --y <y> --width <w> --height <h>",
    summary: "0 积分同步无损像素裁切并默认落位画布",
    billing: "free",
    canvas_default: "source_and_results",
    examples: ["gamejoy image crop ./sheet.png --x 0 --y 0 --width 256 --height 256 -o ./tile.png"],
    parameters: {
      "<asset_or_file>": { type: "string", required: true, description: "Asset ID 或本地文件" },
      "--x": { type: "integer", required: true, description: "左上角 X" },
      "--y": { type: "integer", required: true, description: "左上角 Y" },
      "--width": { type: "integer", required: true, description: "裁切宽度" },
      "--height": { type: "integer", required: true, description: "裁切高度" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "-o, --out": { type: "string", description: "下载结果路径" },
    },
  },
  "image transform": {
    command: "gamejoy image transform <asset_or_file> --op <flip_horizontal|flip_vertical|rotate_cw|rotate_ccw>",
    summary: "0 积分同步无损翻转或 90° 旋转并默认落位画布",
    billing: "free",
    canvas_default: "source_and_results",
    examples: ["gamejoy image transform ./hero.png --op flip_horizontal -o ./hero_flip.png"],
    parameters: {
      "<asset_or_file>": { type: "string", required: true, description: "Asset ID 或本地文件" },
      "--op": { type: "string", required: true, enum: ["flip_horizontal", "flip_vertical", "rotate_cw", "rotate_ccw"], description: "变换类型" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "-o, --out": { type: "string", description: "下载结果路径" },
    },
  },
  "image slice-grid": {
    command: "gamejoy image slice-grid <asset_or_file> --cols <c> --rows <r>",
    summary: "0 积分同步按宫格切分为多张图片或一步组装序列帧（支持按行切分八向序列）",
    billing: "free",
    canvas_default: "source_and_results",
    examples: ["gamejoy image slice-grid ./walk_sheet.png --cols 8 --rows 1 --mode sequence --fps 12"],
    parameters: {
      "<asset_or_file>": { type: "string", required: true, description: "Asset ID 或本地图片路径" },
      "--cols": { type: "integer", required: true, description: "列数（1-12）" },
      "--rows": { type: "integer", required: true, description: "行数（1-12）" },
      "--mode": { type: "string", default: "assets", enum: ["assets", "sequence", "row_sequences"], description: "输出模式" },
      "--fps": { type: "integer", default: 8, description: "序列帧率" },
      "--remove-bg": { type: "boolean", default: false, description: "切分时同步去背" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
    },
  },
  "proc3d catalog": {
    command: "gamejoy proc3d catalog",
    summary: "查询平台内置 1,441 种程序化 3D 植物/树木/花卉/农作物/菌菇/岩石自然库（30 大类）与 20 套 PBR WorldKit",
    billing: "free",
    canvas_default: "n/a",
    examples: [
      "gamejoy proc3d catalog --json",
      "gamejoy proc3d catalog --catalog nature --kind 蘑菇 --json",
      "gamejoy proc3d catalog --catalog nature --kind tree --query Cherry --json",
    ],
    parameters: {
      "--catalog": { type: "string", default: "overview", enum: ["overview", "nature", "world_kit"], description: "目录类型" },
      "--kind": { type: "string", description: "类别过滤（支持中英文如 tree/flower/fungus/rock/树木/花卉/蘑菇/岩石）" },
      "--tags": { type: "string[]", description: "生境/地域/特征标签（如 asia,mountain）" },
      "--query": { type: "string", description: "英文物种名或学名搜索词" },
      "--limit": { type: "integer", default: 30, description: "分页大小（1-100）" },
      "--offset": { type: "integer", default: 0, description: "分页偏移" },
    },
  },
  "proc3d build": {
    command: "gamejoy proc3d build (--species <name> | --file <model.ts>)",
    summary: "在 Pro 沙盒编译内置 1,441 种植物/岩石或自定义 Three.js 源码为标准 .glb，自动落位画布并可下载到本地",
    billing: "pro_sandbox",
    canvas_default: "source_and_results",
    examples: [
      "gamejoy proc3d build --species \"Cherry Bloom\" -o ./assets/cherry.glb",
      "gamejoy proc3d build --species \"Fly Agaric\" --seed 7 -o ./assets/mushroom.glb --inspection-out ./check.png",
      "gamejoy proc3d build --file ./tank.ts --name \"重型坦克\" -o ./assets/tank.glb",
    ],
    parameters: {
      "--species": { type: "string", description: "快捷模式：内置 1,441 自然库精确英文物种名" },
      "--variant": { type: "string", description: "可选物种变体（natural/sapling/old/winter/snow/dead 等）" },
      "--resolution": { type: "integer", default: 256, description: "内置物种贴图分辨率（128-1024，默认 256）" },
      "-f, --file": { type: "string", description: "自定义 Three.js TS/JS 源码文件路径（与 --species 二选一）" },
      "-n, --name": { type: "string", description: "模型名称（--file 模式必填，--species 模式默认物种名）" },
      "--seed": { type: "integer", default: 1, description: "随机种子" },
      "--no-auto-ground": { type: "boolean", default: false, description: "关闭自动居中贴地 y=0" },
      "--no-canvas": { type: "boolean", default: false, description: "不在画布显示" },
      "-o, --out": { type: "string", description: "下载编译产物 .glb 到本地路径" },
      "--cover-out": { type: "string", description: "可选：下载封面 PNG 到本地路径" },
      "--inspection-out": { type: "string", description: "可选：保存 2×2 四视角棚拍自检 PNG 到本地路径" },
    },
  },
  "motion run": {
    command: "gamejoy motion run",
    summary: "启动服务端持久化编排的八方向角色动作包 Run（动作表直出或视频转帧 + 镜像 + 成组落位画布）",
    billing: "credits",
    canvas_default: "source_and_results",
    examples: [
      "gamejoy motion poses --json",
      "gamejoy motion run --params-json '{...}' --wait",
    ],
    parameters: {
      "--params-json": { type: "json", required: true, description: "MotionPackRunCreateRequest 完整参数 JSON（可从 --file 读取）" },
      "-f, --file": { type: "string", description: "从本地 JSON 文件读取请求体" },
      "--wait": { type: "boolean", default: false, description: "轮询等待动作包 Run 结束" },
    },
  },
  "skill install": {
    command: "gamejoy skill install",
    summary: "一键安装 GameJoy 官方 SKILL.md 到本地外部智能体技能目录（Claude Code / Codex / Antigravity / Cursor）",
    billing: "free",
    canvas_default: "n/a",
    examples: [
      "gamejoy skill install",
      "gamejoy skill install --target claude",
      "gamejoy skill install --target agents",
    ],
    parameters: {
      "--target": {
        type: "string",
        default: "auto",
        enum: ["auto", "agents", "claude", "codex", "cursor"],
        description: "安装目标目录（auto 自动安装到 ~/.agents/skills/gamejoy 与 ~/.claude/skills/gamejoy）",
      },
    },
  },
};

export function lookupSchema(commandParts: string[]): unknown {
  if (commandParts.length === 0) {
    return {
      commands: Object.values(COMMAND_SCHEMAS).map((doc) => ({
        command: doc.command,
        summary: doc.summary,
        billing: doc.billing,
        canvas_default: doc.canvas_default,
      })),
    };
  }
  const key = commandParts.join(" ").trim().toLowerCase();
  if (COMMAND_SCHEMAS[key]) {
    return COMMAND_SCHEMAS[key];
  }
  const prefixMatches = Object.entries(COMMAND_SCHEMAS)
    .filter(([k]) => k.startsWith(key) || k.includes(key))
    .map(([, v]) => v);
  if (prefixMatches.length === 1) {
    return prefixMatches[0];
  }
  if (prefixMatches.length > 1) {
    return { query: key, matches: prefixMatches };
  }
  return {
    query: key,
    matches: [],
    available_commands: Object.keys(COMMAND_SCHEMAS),
  };
}
