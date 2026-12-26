# GameJoy.AI CLI (`gamejoy` / `gj`)

[English](./README.md) · [简体中文](./README.zh-CN.md)

**[GameJoy.AI](https://gamejoy.ai)** 官方开源命令行工具，面向游戏开发者与外部 AI 智能体（**Claude Code** / **Cursor** / **Codex** / **Antigravity**）。

- **零运行时依赖**：~34 KB 轻量包（适配 Node.js >= 18），同时提供全平台免 Node.js 单文件可执行程序
- **浏览器一键授权**：支持 `gamejoy auth login`（设备码授权）或项目级 API Key（`gamejoy auth set-key`）
- **默认同步画布**：生成与加工结果默认自动落位到 GameJoy 项目画布（任意命令加 `--no-canvas` 可关闭）
- **面向智能体设计**：非 TTY 管道默认输出纯 JSON，进度日志走 `stderr`，内置 `gamejoy schema` 自省与 `gamejoy skill install`

---

## 快速安装

### 一键安装（推荐，自动适配是否安装 Node.js）

- **macOS / Linux**
  ```bash
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh
  ```
- **Windows (PowerShell)**
  ```powershell
  irm https://gamejoy.ai/cli/install.ps1 | iex
  ```

> 若本机已有 Node.js >= 18，脚本会自动安装 ~34 KB 轻量包（秒装、免签名提示）；若未安装 Node.js，则自动下载对应平台的免 Node.js 单文件可执行程序。也可传入 `--binary`（或设置 `GAMEJOY_CLI_INSTALL_MODE=binary`）强制安装单文件版。

### 通过 npm 直接从官网安装（无需访问 npmjs.org）

```bash
npm i -g https://gamejoy.ai/cli/latest.tgz
```

### 手动下载单文件可执行程序

前往 [GitHub Releases](https://github.com/GameJoy-AI/gamejoy-cli/releases) 下载对应平台包：
- `gamejoy-darwin-arm64.tar.gz`（Apple Silicon Mac）
- `gamejoy-darwin-x64.tar.gz`（Intel Mac）
- `gamejoy-linux-x64.tar.gz`（Linux x64）
- `gamejoy-windows-x64.zip`（Windows x64）

---

## 快速上手

```bash
# 1. 浏览器一键授权登录（自动打开 https://gamejoy.ai/cli-auth）
gamejoy auth login

# 2. 为外部 AI 智能体安装官方 Skill（Claude Code / Cursor / Codex / Antigravity）
gamejoy skill install

# 3. 查看当前账号、项目与积分余额
gamejoy whoami

# 4. 检索 1,441 种内置自然/植物 3D 库并编译下载 .glb（默认显示在画布）
gamejoy proc3d catalog --kind 树木 --query Cherry
gamejoy proc3d build --species "Cherry Bloom" -o ./cherry.glb

# 5. 生成美术素材并自动去背景（免费 color_key 或 AI birefnet）
gamejoy gen image "pixel art fantasy potion icon, green background" --wait -o ./potion.png
gamejoy image bg-remove ./potion.png --method color_key --key-mode chroma_matte --wait -o ./potion_nobg.png

# 6. 按需自省任意命令的机器可读 Schema
gamejoy schema gen image
```

---

## 主要命令一览

| 分类 | 命令 | 说明 |
| :--- | :--- | :--- |
| **认证、绑定与诊断** | `auth login \| set-key \| status \| logout`、`whoami`、`init`、`doctor`、`update` | 浏览器一键登录、无密钥 `.gamejoy.json` 仓库隔离、环境体检与自更新 |
| **项目与设计上下文** | `project list \| use \| create \| instructions`、`design list \| get`、`entity list \| get`、`style get` | 创建/切换项目，读取设计文档 Markdown、游戏对象卡、`AGENTS.md` 与风格档案 |
| **AI 生成与转换** | `gen image \| video \| 3d \| music \| sfx \| voice`（`--style-profile current`）、`voice list`、`model convert` | 生成 2D 美术、视频、3D GLB（含 FBX/OBJ 转换）、BGM、音效与角色配音 |
| **图片与像素** | `image bg-remove \| pixel-fix \| upscale \| crop \| transform \| slice-grid \| process` | 免费色键/BiRefNet 去背景、像素网格修复、无损裁切变换与宫格切分 |
| **序列帧、地图与工坊** | `board ...`、`seq ...`、`motion ...`、`map list \| get \| export`、`stack ...`、`vfx ...`、`asset export` | 素材板拆图、八方向动作包、2D 地图引擎导出、堆叠精灵图/特效读取与资产打包 |
| **程序化 3D** | `proc3d catalog \| build \| update \| revisions \| get` | 1,441 种内置自然库与自定义 Three.js 建改迭代（原地修订 / 派生 / 补丁） |
| **同步、批产与 Webhook** | `canvas list`、`pull`、`batch plan \| run`、`webhook list \| create \| disable \| test \| deliveries` | 按 SHA-256 增量拉取画布素材、带总预算护栏的并发批量生成与 Webhook 管理 |
| **计费、任务与智能体** | `providers list`、`billing ...`、`quote`、`job ...`、`schema [command...]`、`skill install \| print` | 0 积分报价、`--max-credits` 预算护栏、运行时 Schema 自省与 Skill 安装 |

---

## 从源码构建

```bash
npm install
npm run build
npm test

# 构建轻量 tarball（输出到 release/）
npm run release

# 交叉编译全平台免 Node.js 单文件二进制（需安装 Bun）
npm run release:binaries
```

## 相关链接

- 官方网站：https://gamejoy.ai
- 开发者 API 凭据与调用记录：https://gamejoy.ai/api-keys
- 游戏引擎接入模板与 Bridge 文档：https://github.com/GameJoy-AI/gamejoy-engine-templates

## License

[MIT](./LICENSE)
