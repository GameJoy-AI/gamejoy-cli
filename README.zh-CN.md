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
| **认证与项目** | `auth login \| set-key \| status \| logout`、`whoami`、`project list \| use` | 浏览器一键登录、API Key 配置与跨项目切换 |
| **AI 生成** | `gen image \| video \| 3d \| music \| sfx \| voice` | 生成 2D 美术、视频、3D GLB、BGM、音效与角色配音 |
| **图片与像素** | `image bg-remove \| pixel-fix \| upscale \| crop \| transform \| slice-grid \| process` | 免费色键/BiRefNet 去背景、像素网格修复、裁切与宫格切分 |
| **序列帧与动作** | `board detect \| refine \| cutout \| export`、`seq ...`、`motion poses \| run \| wait` | 素材板自动切图、序列帧管理与八方向角色动作包 |
| **程序化 3D** | `proc3d catalog \| build \| get` | 1,441 种内置自然库（`threejs-tree-gen`）与自定义 Three.js 编译出 `.glb` |
| **计费与任务** | `providers list`、`billing status \| usage`、`quote`、`job list \| get \| wait \| cancel` | 0 积分报价、`--max-credits` 预算护栏与异步任务管理 |
| **智能体自省** | `schema [command...]`、`skill install \| print` | 运行时 JSON Schema 自省与一键安装 Agent Skill |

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
