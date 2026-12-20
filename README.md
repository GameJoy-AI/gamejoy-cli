# GameJoy.AI CLI (`gamejoy` / `gj`)

GameJoy.AI 官方开源命令行工具，面向游戏开发者与外部 AI 智能体（Claude Code / Cursor / Codex / Antigravity）。

- 零运行时依赖（~30 KB 轻量包，同时提供免 Node.js 单文件可执行程序）
- 浏览器一键授权（`gamejoy auth login`）或项目 API Key（`gamejoy auth set-key`）
- 产出结果默认同步落位到 GameJoy 项目画布（任意命令加 `--no-canvas` 可关闭）
- 非 TTY 管道默认输出纯 JSON，内置 `gamejoy schema` 自省与 `gamejoy skill install`

## 快速安装

### 一键安装（推荐，自动适配是否安装 Node.js）

- **macOS / Linux**：
  ```bash
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh
  ```
- **Windows (PowerShell)**：
  ```powershell
  irm https://gamejoy.ai/cli/install.ps1 | iex
  ```

> 若本机已有 Node.js >= 18，脚本会自动安装 ~30 KB 轻量包（秒装、免签名提示）；若未安装 Node.js，自动下载免 Node.js 单文件可执行程序。也可通过 `--binary` 强制使用单文件版。

### 通过 npm 直接从官网安装（无需访问 npmjs.org）

```bash
npm i -g https://gamejoy.ai/cli/latest.tgz
```

### 手动下载单文件可执行程序

前往 [GitHub Releases](https://github.com/GameJoy-AI/gamejoy-cli/releases) 下载对应平台包（`darwin-arm64` / `darwin-x64` / `linux-x64` / `windows-x64`）。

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

## 从源码构建

```bash
npm run build
npm test

# 构建 30KB tarball（输出到 release/）
npm run release

# 交叉编译全平台免 Node.js 单文件二进制（需安装 Bun）
npm run release:binaries
```

## License

[MIT](./LICENSE)
