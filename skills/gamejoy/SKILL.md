---
name: gamejoy
description: Use GameJoy.AI CLI (`gamejoy` / `gj`) to generate, process, and export game assets directly into a local game project: AI images, videos, 3D GLB models, music, SFX, voice, free chroma-key/AI background removal, pixel-perfect grid repair, sprite sheet slicing & 8-direction character motion packs, and 1,441 built-in procedural 3D plants/trees/flowers/rocks (`threejs-tree-gen`) + custom Three.js GLB builds.
---

# GameJoy CLI Skill

Use `gamejoy` (or short alias `gj`, installed via `curl -fsSL https://gamejoy.ai/cli/install.sh | sh` on macOS/Linux, `irm https://gamejoy.ai/cli/install.ps1 | iex` on Windows, or `npm i -g https://gamejoy.ai/cli/latest.tgz`) whenever a user needs game-ready visual, audio, animation, or 3D assets generated or processed and downloaded straight into their local repo.

## Core Rules for Agents

1. **Always check auth first when uncertain**: run `gamejoy whoami --json`.
   - If exit code is `3` (`NOT_AUTHENTICATED`), tell the user to run `gamejoy auth login` (opens browser to approve) or `gamejoy auth set-key <gk_live_...>`.
2. **Non-TTY stdout is pure JSON**: when run via a subprocess/tool, `gamejoy` automatically outputs clean JSON on `stdout` and progress messages on `stderr`. Never scrape human text.
3. **Check parameter schemas on demand**: run `gamejoy schema <command>` (e.g. `gamejoy schema gen image`, `gamejoy schema proc3d build`) instead of guessing flags.
4. **Budget safety**:
   - Before expensive or batch paid generations, run with `--quote-only` to check credits first, or pass `--max-credits <N>` to hard-cap spend.
   - Exit codes: `0` ok · `2` invalid args · `3` auth/scope/Pro missing · `4` insufficient credits or over `--max-credits` · `5` job failed · `6` rate-limit/transient (retryable).
5. **Default Canvas projection**:
   - By default, CLI outputs are placed onto the user's GameJoy Project Canvas so they can inspect results visually in Studio Web.
   - Only pass `--no-canvas` when the user explicitly asks to keep outputs off Canvas.
6. **Direct local file round-trip**:
   - Any input flag accepting an asset (`--ref`, `--image`, positional `<asset_or_file>`) accepts a **local file path** directly — `gamejoy` uploads it automatically.
   - Pass `--wait -o ./assets/output.png` (or `.glb` / `.wav` / `.mp4`) to wait for completion and download straight into the local project.

## High-Value Workflows

### 1. Built-in 1,441 Procedural 3D Plants, Trees, Flowers, Fungi & Rocks (Pro)
```bash
# Browse 30 categories (1,441 assets) or search by kind/tags/query
gamejoy proc3d catalog --json
gamejoy proc3d catalog --catalog nature --kind tree --query Cherry --json
gamejoy proc3d catalog --catalog nature --kind rock --json

# Build a built-in species directly to a local .glb (and optional 2x2 studio check image)
gamejoy proc3d build --species "Cherry Bloom" -o ./assets/cherry_tree.glb --inspection-out /tmp/cherry_2x2.png

# Or compile a custom local Three.js TypeScript module (export function buildModel(ctx))
gamejoy proc3d build -f ./scripts/tank.ts -n "Heavy Tank" -o ./assets/tank.glb
```

### 2. AI Asset Generation (Image / Video / 3D / Music / SFX / Voice)
```bash
gamejoy gen image "isometric pixel fantasy tavern" --type scene --size 2K --max-credits 10 --wait -o ./assets/tavern.png
gamejoy gen 3d --image ./assets/knight_concept.png --wait -o ./assets/knight.glb
gamejoy gen sfx "crisp wooden chest unlock" --wait -o ./assets/sfx/chest.wav
gamejoy gen music "cozy pixel village loop" --duration 30 --wait -o ./assets/bgm/village.mp3
```

### 3. Game Asset Post-Processing (0-Credit Fast Tools + AI)
```bash
# Free instant chroma/solid/black-glow background removal
gamejoy image bg-remove ./raw_sprite.png --method color_key --key-mode chroma_matte --wait -o ./assets/sprite.png
# AI BiRefNet background removal
gamejoy image bg-remove ./hero.png --method birefnet --wait -o ./assets/hero_nobg.png
# Pixel-perfect grid reconstruction for AI pixel art
gamejoy image pixel-fix ./ai_pixel.png --scale 1 --wait -o ./assets/pixel_clean.png
# 0-credit lossless crop / flip / rotate / grid slice to sequence
gamejoy image crop ./sheet.png --x 0 --y 0 --width 256 --height 256 -o ./assets/tile.png
gamejoy image transform ./hero.png --op flip_horizontal -o ./assets/hero_left.png
gamejoy image slice-grid ./walk_sheet.png --cols 8 --rows 1 --mode sequence --fps 12
```

### 4. Asset Boards, Sequences & 8-Direction Character Motion Packs
```bash
gamejoy board detect ./icons_sheet.png --json
gamejoy seq from-video ./walk.mp4 --fps 12 --remove-bg --wait
gamejoy seq mirror <sequence_id>
gamejoy motion poses --json
```
