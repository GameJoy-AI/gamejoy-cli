# GameJoy.AI CLI (`gamejoy` / `gj`)

[English](./README.md) · [简体中文](./README.zh-CN.md)

The official open-source command-line interface for **[GameJoy.AI](https://gamejoy.ai/en)**, built for game developers and external AI coding agents (**Claude Code**, **Cursor**, **Codex**, **Antigravity**).

- **Zero runtime dependencies**: ~34 KB lightweight package for Node.js >= 18, plus standalone single-file binaries (macOS / Linux / Windows) requiring no Node.js installation
- **One-click browser login**: `gamejoy auth login` (Device Flow) or project-scoped API Keys (`gamejoy auth set-key`)
- **Canvas-synced by default**: generated and processed assets automatically appear on your GameJoy Project Canvas (pass `--no-canvas` on any command to disable)
- **Agent-native ergonomics**: pure JSON output on non-TTY `stdout`, progress logs on `stderr`, built-in `gamejoy schema` introspection, and `gamejoy skill install`

---

## Installation

### One-line Installer (Recommended)

- **macOS / Linux**
  ```bash
  curl -fsSL https://gamejoy.ai/cli/install.sh | sh
  ```
- **Windows (PowerShell)**
  ```powershell
  irm https://gamejoy.ai/cli/install.ps1 | iex
  ```

> If Node.js >= 18 is available, the installer downloads the ~34 KB lightweight package (instant install, no OS code-signing prompts). Otherwise, it automatically falls back to the standalone single-file binary for your platform. Pass `--binary` (or set `GAMEJOY_CLI_INSTALL_MODE=binary`) to force the standalone binary.

### Install via npm (Direct Tarball, No npmjs.org Required)

```bash
npm i -g https://gamejoy.ai/cli/latest.tgz
```

### Standalone Binaries (Manual Download)

Download prebuilt single-file executables from [GitHub Releases](https://github.com/GameJoy-AI/gamejoy-cli/releases):
- `gamejoy-darwin-arm64.tar.gz` (Apple Silicon macOS)
- `gamejoy-darwin-x64.tar.gz` (Intel macOS)
- `gamejoy-linux-x64.tar.gz` (Linux x64)
- `gamejoy-windows-x64.zip` (Windows x64)

---

## Quick Start

```bash
# 1. Sign in via browser one-click authorization (opens https://gamejoy.ai/cli-auth)
gamejoy auth login

# 2. Install the official Agent Skill for Claude Code / Cursor / Codex / Antigravity
gamejoy skill install

# 3. Check current account, active project, and credit balance
gamejoy whoami

# 4. Browse 1,441 built-in procedural 3D plants/trees/rocks and export .glb
gamejoy proc3d catalog --kind 树木 --query Cherry
gamejoy proc3d build --species "Cherry Bloom" -o ./cherry.glb

# 5. Generate game art and remove background (free color_key or AI birefnet)
gamejoy gen image "pixel art fantasy potion icon, green background" --wait -o ./potion.png
gamejoy image bg-remove ./potion.png --method color_key --key-mode chroma_matte --wait -o ./potion_nobg.png

# 6. Inspect machine-readable parameter schemas on demand
gamejoy schema gen image
```

---

## Command Overview

| Group | Commands | Description |
| :--- | :--- | :--- |
| **Auth, Init & Health** | `auth login \| set-key \| status \| logout`, `whoami`, `init`, `doctor`, `update` | Browser device login, secret-free `.gamejoy.json` repo binding, diagnostics, and updates |
| **Project & Context** | `project list \| use \| create \| instructions`, `design list \| get`, `entity list \| get`, `style get` | Create/switch projects, read GDD Markdown, game entities, `AGENTS.md`, and style profiles |
| **AI Generation** | `gen image \| video \| 3d \| music \| sfx \| voice` (`--style-profile current`), `voice list`, `model convert` | Generate 2D art, video, 3D GLB (and FBX/OBJ conversion), BGM, SFX, and character dialogue |
| **Image & Pixel** | `image bg-remove \| pixel-fix \| upscale \| crop \| transform \| slice-grid \| process` | Free chroma-key / BiRefNet cutout, pixel-perfect grid repair, lossless crop/transform/slice |
| **Sprites, Maps & Workshops** | `board ...`, `seq ...`, `motion ...`, `map list \| get \| export`, `stack list \| get`, `vfx list \| get`, `asset export` | Asset boards, 8-direction motion packs, 2D map engine exports (`tiled/godot/unity/ldtk/cocos/rpgmaker`), stacks & VFX |
| **Procedural 3D** | `proc3d catalog \| build \| update \| revisions \| get` | 1,441 built-in nature presets & iterative Three.js GLB builds (`in_place` / `fork` / patches) |
| **Sync, Batch & Webhooks** | `canvas list`, `pull`, `batch plan \| run`, `webhook list \| create \| disable \| test \| deliveries` | SHA-256 incremental Canvas pull, budgeted concurrent batch runs with `--resume`, and Webhook management |
| **Billing, Jobs & Agents** | `providers list`, `billing status \| usage`, `quote`, `job ...`, `schema [command...]`, `skill install \| print` | 0-credit quotes, `--max-credits` spend guard, runtime JSON Schema introspection & Agent Skill installer |

---

## Building from Source

```bash
npm install
npm run build
npm test

# Pack lightweight tarball into release/
npm run release

# Cross-compile standalone single-file binaries for all 4 targets (requires Bun)
npm run release:binaries
```

## Links

- Official Website: https://gamejoy.ai/en
- Developer API Keys & Call Logs: https://gamejoy.ai/api-keys
- Engine Templates & Playable Bridge Docs: https://github.com/GameJoy-AI/gamejoy-engine-templates

## License

[MIT](./LICENSE)
