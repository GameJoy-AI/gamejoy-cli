---
name: gamejoy
description: Use GameJoy.AI CLI (`gamejoy` / `gj`) to read project design/entities/style, generate/process/sync game assets directly into a local game repo: AI images, videos, 3D GLB/FBX/OBJ models, music, SFX, voice, free chroma-key/AI background removal, pixel-perfect grid repair, sprite sheets, 8-direction character motion packs, 2D map engine exports, 1,441 procedural 3D nature assets + iterative Three.js GLB builds, canvas pull sync, and budgeted batch runs.
---

# GameJoy CLI Skill

Use `gamejoy` (or short alias `gj`, installed via `curl -fsSL https://gamejoy.ai/cli/install.sh | sh`, `irm https://gamejoy.ai/cli/install.ps1 | iex`, or `npm i -g https://gamejoy.ai/cli/latest.tgz`) whenever a user needs project design context or game-ready visual, audio, animation, map, or 3D assets generated, processed, or synced directly into their local repo.

## Core Rules for Agents

1. **Check auth & environment first**: run `gamejoy whoami --json` (or `gamejoy doctor --json` for full diagnostics).
   - If exit code is `3` (`NOT_AUTHENTICATED`), tell the user to run `gamejoy auth login` or `gamejoy auth set-key <gk_live_...>`.
2. **Non-TTY stdout is pure JSON**: when run via a subprocess/tool, `gamejoy` outputs clean JSON on `stdout` and progress on `stderr`. Never scrape human text.
3. **Read project context before generating**: run `gamejoy design list`, `gamejoy entity list`, and `gamejoy style get` to understand the project's GDD, existing characters/props, and art style. Pass `--style-profile current` on `gen image|video|3d` to keep art style consistent.
4. **Discover flags on demand**: run `gamejoy schema <command>` (e.g. `gamejoy schema batch run`, `gamejoy schema proc3d update`) instead of guessing flags.
5. **Budget safety**:
   - Before expensive or batch paid generations, run `--quote-only` or `gamejoy batch plan -f plan.json`, and pass `--max-credits <N>` to hard-cap spend (exit code `4` intercepts before charging).
   - Exit codes: `0` ok · `2` invalid args · `3` auth/scope/Pro missing · `4` insufficient credits / over `--max-credits` · `5` job failed · `6` rate-limit/transient (retryable).
6. **Project binding & default Canvas projection**:
   - Run `gamejoy init --engine <godot|unity|cocos|web|generic>` once in a game repo to create a secret-free `.gamejoy.json` (project priority: `--project` > `GAMEJOY_PROJECT_ID` > `.gamejoy.json` > global config).
   - By default, outputs are projected onto the GameJoy Project Canvas; pass `--no-canvas` only when the user asks to keep outputs off Canvas.
7. **Direct local file round-trip**: input flags (`--ref`, `--image`, `<asset_or_file>`) accept local paths (PNG/JPG/WEBP/GIF/MP4/GLB) and upload automatically. Pass `--wait -o <path>` to download outputs directly.

## High-Value Workflows

### 1. Project Context, Style & Incremental Canvas Sync
```bash
gamejoy init --engine godot --use-style-profile --with-instructions
gamejoy design list --json && gamejoy entity list --json && gamejoy style get --json
gamejoy canvas list --json
gamejoy pull --group "UI Icons" --out-dir ./assets/ui   # SHA-256 incremental sync + gamejoy-manifest.json
```

### 2. Procedural 3D Nature Library (1,441 Species) & Iterative Three.js Builds (Pro)
```bash
gamejoy proc3d catalog --catalog nature --kind tree --query Cherry --json
gamejoy proc3d build --species "Cherry Bloom" -o ./assets/cherry.glb --inspection-out /tmp/cherry_2x2.png
gamejoy proc3d build -f ./scripts/tank.ts -n "Heavy Tank" -o ./assets/tank.glb
# Iterate in-place (or --mode fork) via full source or targeted patches instead of recreating
gamejoy proc3d update <asset_id> -f ./scripts/tank_v2.ts --mode in_place -o ./assets/tank.glb
gamejoy proc3d revisions <asset_id> --json
```

### 3. AI Asset Generation, Voice & 3D Conversion
```bash
gamejoy gen image "isometric pixel tavern" --type scene --style-profile current --max-credits 10 --wait -o ./assets/tavern.png
gamejoy gen 3d --image ./assets/knight.png --wait -o ./assets/knight.glb
gamejoy model convert ./assets/knight.glb --to fbx --wait -o ./assets/knight.fbx
gamejoy voice list --json
gamejoy gen voice --profile <voice_profile_id> --text "Welcome back, hero." --wait -o ./assets/voice/welcome.mp3
gamejoy gen sfx "wooden chest unlock" --wait -o ./assets/sfx/chest.wav
gamejoy gen music "cozy pixel village loop" --duration 30 --wait -o ./assets/bgm/village.mp3
```

### 4. Batch Asset Production (Quote + Budget Guard + Resume)
```bash
gamejoy batch plan -f ./assets-plan.json --json
gamejoy batch run -f ./assets-plan.json --max-credits 25 --concurrency 3 --resume
```

### 5. Post-Processing (0-Credit Fast Tools + AI), Maps & Engine Exports
```bash
gamejoy image bg-remove ./raw.png --method color_key --key-mode chroma_matte --wait -o ./assets/sprite.png
gamejoy image pixel-fix ./ai_pixel.png --scale 1 --wait -o ./assets/pixel_clean.png
gamejoy image slice-grid ./walk_sheet.png --cols 8 --rows 1 --mode sequence --fps 12
gamejoy map list --json
gamejoy map export <map_id> --targets godot,tiled --wait -o ./maps/dungeon.zip
gamejoy asset export <id1> <id2> --preset godot --wait -o ./assets_pack.zip
gamejoy webhook list --json
```
