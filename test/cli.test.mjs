import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseArgv } from "../dist/args.js";
import { EXIT_BUDGET, EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "../dist/output.js";
import { COMMAND_SCHEMAS } from "../dist/schemas.js";

const CLI_BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");

function execCli(args, envOverrides = {}, cwd = undefined) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd,
      env: { ...process.env, ...envOverrides },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(out).toString("utf-8"),
        stderr: Buffer.concat(err).toString("utf-8"),
      });
    });
  });
}

async function startMockServer(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf-8");
    await handler(req, res, bodyText);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("parseArgv handles flags, short aliases, repeated flags and boolean negation", () => {
  const parsed = parseArgv([
    "gen",
    "image",
    "pixel hero",
    "--ref",
    "a.png",
    "--ref",
    "b.png",
    "-o",
    "./out.png",
    "--no-canvas",
    "--max-credits=12",
  ]);
  assert.deepEqual(parsed.positionals, ["gen", "image", "pixel hero"]);
  assert.deepEqual(parsed.flags.ref, ["a.png", "b.png"]);
  assert.equal(parsed.flags.out, "./out.png");
  assert.equal(parsed.flags["no-canvas"], true);
  assert.equal(parsed.flags["max-credits"], "12");
});

test("schema introspection covers all 88 CLI subcommands and aligned enums without network", async () => {
  const res = await execCli(["schema", "proc3d", "build"]);
  assert.equal(res.code, EXIT_OK);
  const doc = JSON.parse(res.stdout);
  assert.equal(doc.command, "gamejoy proc3d build (--species <name> | --file <model.ts>)");
  assert.equal(doc.canvas_default, "source_and_results");
  assert.ok(doc.parameters["--species"]);
  assert.ok(doc.parameters["--no-canvas"]);

  const expectedCommands = [
    "auth login",
    "auth set-key",
    "auth status",
    "auth logout",
    "whoami",
    "init",
    "doctor",
    "update",
    "project list",
    "project use",
    "project create",
    "project instructions",
    "design list",
    "design get",
    "entity list",
    "entity get",
    "style get",
    "providers list",
    "billing status",
    "billing usage",
    "quote",
    "job list",
    "job get",
    "job wait",
    "job cancel",
    "asset upload",
    "asset list",
    "asset get",
    "asset download",
    "asset check",
    "asset export",
    "gen image",
    "gen video",
    "gen 3d",
    "gen music",
    "gen sfx",
    "gen voice",
    "image bg-remove",
    "image pixel-fix",
    "image upscale",
    "image crop",
    "image transform",
    "image slice-grid",
    "image process",
    "board detect",
    "board refine",
    "board cutout",
    "board export",
    "seq list",
    "seq get",
    "seq from-video",
    "seq clean",
    "seq mirror",
    "seq export-frames",
    "seq export-spine",
    "motion poses",
    "motion list",
    "motion run",
    "motion status",
    "motion wait",
    "motion cancel",
    "audio process",
    "video transcode",
    "proc3d catalog",
    "proc3d build",
    "proc3d update",
    "proc3d revisions",
    "proc3d get",
    "voice list",
    "map list",
    "map get",
    "map export",
    "stack list",
    "stack get",
    "vfx list",
    "vfx get",
    "model convert",
    "canvas list",
    "pull",
    "batch plan",
    "batch run",
    "webhook list",
    "webhook create",
    "webhook disable",
    "webhook test",
    "webhook deliveries",
    "skill install",
    "skill print",
  ];
  assert.equal(Object.keys(COMMAND_SCHEMAS).length, expectedCommands.length);
  for (const cmd of expectedCommands) {
    assert.ok(COMMAND_SCHEMAS[cmd], `COMMAND_SCHEMAS 缺少命令：${cmd}`);
  }
  assert.ok(COMMAND_SCHEMAS["providers list"].parameters["--capability"].enum.includes("voice_generation"));
  assert.ok(!COMMAND_SCHEMAS["providers list"].parameters["--capability"].enum.includes("dialogue_generation"));
  assert.deepEqual(COMMAND_SCHEMAS["gen video"].parameters["--chroma-backdrop"].enum, [
    "auto",
    "green",
    "magenta",
    "blue",
    "black",
  ]);
  assert.ok(COMMAND_SCHEMAS["proc3d catalog"].summary.includes("36 套 PBR"));
  assert.ok(COMMAND_SCHEMAS["billing usage"].parameters["--limit"]);
  assert.ok(COMMAND_SCHEMAS["gen image"].parameters["--style-profile"]);
  assert.ok(COMMAND_SCHEMAS["gen voice"].parameters["--profile"]);
  assert.ok(COMMAND_SCHEMAS["asset upload"].summary.includes("GLB"));
});

test("gen image auto-resolves default provider/model, supports --ref image_to_image, and respects --no-canvas & --max-credits", async () => {
  const seenQuotes = [];
  const seenJobs = [];
  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/api/v1/providers?capability=image_generation" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          {
            provider: "locked_vendor",
            label: "Locked Vendor",
            capability: "image_generation",
            models: [{ model: "pro-only-img", label: "Pro Only", entitled: false, locked: true, min_tier_label: "Pro" }],
          },
          {
            provider: "volcengine_seedream",
            label: "Seedream",
            capability: "image_generation",
            models: [
              { model: "seedream-v3", label: "Seedream 3.0", entitled: true, locked: false },
              {
                model: "seedream-v4",
                label: "Seedream 4.0",
                entitled: true,
                locked: false,
                is_platform_default: true,
                supports_image_input: true,
              },
            ],
          },
        ]),
      );
      return;
    }
    if (req.url.startsWith("/api/v1/assets") && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "asset-ref-1", original_name: "sketch.png", added_to_canvas: true }));
      return;
    }
    if (req.url === "/api/v1/quotes" && req.method === "POST") {
      seenQuotes.push(JSON.parse(bodyText));
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "quote-auto-1", credits: 2, enough: true }));
      return;
    }
    if (req.url === "/api/v1/jobs" && req.method === "POST") {
      seenJobs.push({
        projection: req.headers["x-gameknife-canvas-projection"],
        maxCredits: req.headers["x-gameknife-max-credits"],
        quoteId: req.headers["x-gameknife-quote-id"],
        idem: req.headers["idempotency-key"],
        body: bodyText ? JSON.parse(bodyText) : null,
      });
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "job-1", job_type: "image_generate", status: "pending" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-test-"));
  const sketchPath = join(tmp, "sketch.png");
  writeFileSync(sketchPath, Buffer.from("fake-png"));
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_0123456789abcdef0123456789abcdef.secretsecretsecretsecretsecret1234",
  };

  try {
    // 1. 默认自动选中平台默认且有权限的模型（跳过 locked），stderr 回显且 stdout 保持纯 JSON
    const r1 = await execCli(["gen", "image", "sword icon"], env);
    assert.equal(r1.code, EXIT_OK);
    assert.equal(JSON.parse(r1.stdout).id, "job-1");
    assert.ok(r1.stderr.includes("volcengine_seedream / seedream-v4"));
    assert.equal(seenQuotes[0].provider, "volcengine_seedream");
    assert.equal(seenQuotes[0].model, "seedream-v4");
    assert.equal(seenJobs[0].projection, "source_and_results");
    assert.equal(seenJobs[0].body.provider, "volcengine_seedream");
    assert.equal(seenJobs[0].body.model, "seedream-v4");
    assert.ok(seenJobs[0].idem);

    // 2. 显式 --no-canvas 关闭画布投影，且 --ref 自动切 image_to_image + variant_asset_id
    const r2 = await execCli(["gen", "image", "sword icon", "--ref", sketchPath, "--no-canvas"], env);
    assert.equal(r2.code, EXIT_OK);
    assert.equal(seenJobs[1].projection, "none");
    assert.equal(seenJobs[1].body.parameters.input_mode, "image_to_image");
    assert.equal(seenJobs[1].body.parameters.variant_asset_id, "asset-ref-1");

    // 3. 超出 --max-credits 返回标准预算退出码 4
    const r3 = await execCli(["gen", "image", "sword icon", "--max-credits", "1"], env);
    assert.equal(r3.code, EXIT_BUDGET);
    assert.equal(JSON.parse(r3.stdout).error.code, "MAX_CREDITS_EXCEEDED");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("gen 3d & gen video send exact backend input_mode and chroma_backdrop contracts", async () => {
  const submittedPayloads = [];
  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/api/v1/providers?capability=model_3d_generation") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          {
            provider: "tripo",
            label: "Tripo",
            capability: "model_3d_generation",
            models: [{ model: "tripo-v2", label: "Tripo v2", entitled: true, locked: false }],
          },
        ]),
      );
      return;
    }
    if (req.url === "/api/v1/providers?capability=video_generation") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          {
            provider: "kling",
            label: "Kling",
            capability: "video_generation",
            models: [{ model: "kling-v2", label: "Kling v2", entitled: true, locked: false }],
          },
        ]),
      );
      return;
    }
    if (req.url === "/api/v1/quotes" && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "q-1", credits: 3, enough: true }));
      return;
    }
    if (req.url === "/api/v1/jobs" && req.method === "POST") {
      submittedPayloads.push(JSON.parse(bodyText));
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: `job-${submittedPayloads.length}`, status: "pending" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-3d-vid-"));
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_0123456789abcdef0123456789abcdef.secretsecretsecretsecretsecret1234",
  };

  try {
    // 1. gen 3d 文生 3D -> input_mode === "text"
    const rText = await execCli(["gen", "3d", "wooden chest"], env);
    assert.equal(rText.code, EXIT_OK);
    assert.equal(submittedPayloads[0].provider, "tripo");
    assert.equal(submittedPayloads[0].model, "tripo-v2");
    assert.equal(submittedPayloads[0].parameters.input_mode, "text");

    // 2. gen 3d 四视图 -> input_mode === "multi_view"
    const rMulti = await execCli(
      ["gen", "3d", "--image", "a1", "--image", "a2", "--image", "a3", "--image", "a4"],
      env,
    );
    assert.equal(rMulti.code, EXIT_OK);
    assert.equal(submittedPayloads[1].parameters.input_mode, "multi_view");
    assert.deepEqual(submittedPayloads[1].parameters.image_asset_ids, ["a1", "a2", "a3", "a4"]);

    // 3. gen 3d 传 2 张图在客户端直接给出清晰校验错误（退出码 2）
    const rBadCount = await execCli(["gen", "3d", "--image", "a1", "--image", "a2"], env);
    assert.equal(rBadCount.code, EXIT_USAGE);

    // 4. gen video --chroma-backdrop magenta 透传；none 省略该字段；非法值退出码 2
    const rMagenta = await execCli(
      ["gen", "video", "--image", "hero-1", "--chroma-backdrop", "magenta"],
      env,
    );
    assert.equal(rMagenta.code, EXIT_OK);
    assert.equal(submittedPayloads[2].parameters.chroma_backdrop, "magenta");

    const rNone = await execCli(
      ["gen", "video", "--image", "hero-1", "--chroma-backdrop", "none"],
      env,
    );
    assert.equal(rNone.code, EXIT_OK);
    assert.equal("chroma_backdrop" in submittedPayloads[3].parameters, false);

    const rBadChroma = await execCli(
      ["gen", "video", "--image", "hero-1", "--chroma-backdrop", "purple"],
      env,
    );
    assert.equal(rBadChroma.code, EXIT_USAGE);
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("providers list --human expands nested models and billing usage passes ?limit=", async () => {
  const seenUrls = [];
  const mock = await startMockServer((req, res) => {
    seenUrls.push(req.url);
    if (req.url === "/api/v1/providers") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          {
            provider: "openai",
            label: "OpenAI",
            capability: "image_generation",
            models: [
              { model: "gpt-image-1", label: "GPT Image 1", is_platform_default: true, entitled: true, locked: false },
              { model: "gpt-image-pro", label: "GPT Image Pro", entitled: false, locked: true, min_tier_label: "Pro" },
            ],
          },
        ]),
      );
      return;
    }
    if (req.url.startsWith("/api/v1/usage")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify([{ id: "u-1", job_type: "image_generate", credits_delta: -3, created_at: "2026-12-23T00:00:00Z" }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-cat-"));
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_0123456789abcdef0123456789abcdef.secretsecretsecretsecretsecret1234",
  };

  try {
    const rProv = await execCli(["providers", "list", "--human"], env);
    assert.equal(rProv.code, EXIT_OK);
    assert.ok(rProv.stdout.includes("openai / gpt-image-1 (GPT Image 1 · 默认)"));
    assert.ok(rProv.stdout.includes("openai / gpt-image-pro (GPT Image Pro · 需Pro)"));

    const rUsage = await execCli(["billing", "usage", "--limit", "15"], env);
    assert.equal(rUsage.code, EXIT_OK);
    assert.ok(seenUrls.includes("/api/v1/usage?limit=15"));
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("proc3d build downloads GLB & inspection 2x2 PNG and defaults place_on_canvas=true", async () => {
  let receivedBody = null;
  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/api/v1/procedural-3d/models" && req.method === "POST") {
      receivedBody = JSON.parse(bodyText);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          asset_id: "glb-asset-1",
          cover_asset_id: "cov-asset-1",
          name: "Cherry Bloom",
          added_to_canvas: receivedBody.place_on_canvas,
          size_bytes: 12,
          metrics: { triangle_count: 99624, bounding_box: { width: 7, height: 7.5, depth: 7.8 } },
          inspection_png_base64: Buffer.from("PNGDATA").toString("base64"),
        }),
      );
      return;
    }
    if (req.url === "/api/v1/assets/glb-asset-1/download") {
      res.writeHead(200, { "Content-Type": "model/gltf-binary" });
      res.end(Buffer.from("glTF-BINARY!"));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-proc3d-"));
  const glbOut = join(tmp, "cherry.glb");
  const inspectOut = join(tmp, "cherry_2x2.png");
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_0123456789abcdef0123456789abcdef.secretsecretsecretsecretsecret1234",
  };

  try {
    const r = await execCli(
      ["proc3d", "build", "--species", "Cherry Bloom", "-o", glbOut, "--inspection-out", inspectOut],
      env,
    );
    assert.equal(r.code, EXIT_OK);
    assert.equal(receivedBody.species, "Cherry Bloom");
    assert.equal(receivedBody.place_on_canvas, true);
    assert.equal(receivedBody.include_inspection_base64, true);
    assert.equal(readFileSync(glbOut, "utf-8"), "glTF-BINARY!");
    assert.equal(readFileSync(inspectOut, "utf-8"), "PNGDATA");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("auth login browser flow polls token and writes config.json", async () => {
  let pollCount = 0;
  const mock = await startMockServer((req, res) => {
    if (req.url === "/api/v1/auth/cli-sessions" && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          session_id: "sess-1",
          device_code: "dev_secret_code_1234567890",
          user_code: "GJ-7K4M",
          verification_url: "http://127.0.0.1:5173/cli-auth?code=GJ-7K4M",
          expires_in: 600,
          interval: 0.05,
        }),
      );
      return;
    }
    if (req.url === "/api/v1/auth/cli-sessions/token" && req.method === "POST") {
      pollCount += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      if (pollCount === 1) {
        res.end(JSON.stringify({ status: "pending" }));
      } else {
        res.end(
          JSON.stringify({
            status: "approved",
            token: "gk_cli_0123456789abcdef0123456789abcdef.approvedsecret1234567890abcdef12",
            key_id: "0123456789abcdef0123456789abcdef",
            key_prefix: "gk_cli_01234567",
            project_id: "proj-1",
            project_name: "Demo Game",
            scopes: ["assets.read", "canvas.write"],
            user: { id: "u-1", email: "dev@example.com", display_name: "Dev" },
          }),
        );
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-auth-"));
  const cfgPath = join(tmp, "config.json");
  try {
    const r = await execCli(
      ["auth", "login", "--url", mock.baseUrl, "--no-browser"],
      { GAMEJOY_CONFIG_PATH: cfgPath, GAMEJOY_API_KEY: "", GAMEJOY_API_URL: "" },
    );
    assert.equal(r.code, EXIT_OK);
    assert.equal(existsSync(cfgPath), true);
    const saved = JSON.parse(readFileSync(cfgPath, "utf-8"));
    assert.equal(saved.project_id, "proj-1");
    assert.equal(saved.key_kind, "cli_user_token");
    assert.ok(saved.token.startsWith("gk_cli_"));
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("skill print outputs bundled SKILL.md and unknown command returns EXIT_USAGE (2)", async () => {
  const s = await execCli(["skill", "print"]);
  assert.equal(s.code, EXIT_OK);
  assert.ok(s.stdout.includes("name: gamejoy"));
  assert.ok(s.stdout.includes("gamejoy proc3d update"));
  assert.ok(s.stdout.includes("gamejoy batch run"));

  const u = await execCli(["nonexistent-cmd"]);
  assert.equal(u.code, EXIT_USAGE);
});

test("Phase 2A: init, .gamejoy.json upward discovery & precedence, design/entity/style, project create & instructions", async () => {
  const seenProjectHeaders = [];
  const mock = await startMockServer((req, res, bodyText) => {
    seenProjectHeaders.push({ url: req.url, project: req.headers["x-gameknife-project-id"] || null });
    if (req.url === "/api/v1/whoami") {
      const pid = req.headers["x-gameknife-project-id"] || "proj-default";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          key_kind: "cli_user_token",
          project: { id: pid, name: `Project ${pid}` },
          credits: { organization_available: 120 },
          capabilities: { pro_enabled: true, sandbox_ready: true },
        }),
      );
      return;
    }
    if (req.url === "/api/v1/agent-settings") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ project_id: "proj-local", content: "# Game Rules\nPixel art only.\n", revision: 2 }));
      return;
    }
    if (req.url === "/api/v1/projects" && req.method === "POST") {
      const body = JSON.parse(bodyText);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "proj-new-1", name: body.name, target_engine: body.target_engine }));
      return;
    }
    if (req.url === "/api/v1/projects/proj-local/design-documents") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          { id: "doc-1", key: "overview", title: "核心玩法", markdown: "# 核心玩法\nRoguelike 地牢", updated_at: "2026-12-26" },
        ]),
      );
      return;
    }
    if (req.url === "/api/v1/projects/proj-local/entities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          { id: "ent-1", category: "character", name: "火焰骑士", summary: "主角", properties: {}, archived_at: null, assets: [] },
          { id: "ent-2", category: "prop", name: "旧宝箱", summary: "归档", properties: {}, archived_at: "2026-12-01", assets: [] },
        ]),
      );
      return;
    }
    if (req.url === "/api/v1/style-profile") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          style_profile: {
            id: "sp-active-1",
            name: "16-bit Pixel",
            settings: { visual_style: "pixel_art", viewpoint: "top_down", palette: ["#111", "#f33"] },
            reference_assets: [],
          },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-p2a-"));
  const repoRoot = join(tmp, "my-game");
  const nestedDir = join(repoRoot, "src", "levels");
  mkdirSync(nestedDir, { recursive: true });
  const cfgPath = join(tmp, "config.json");
  writeFileSync(
    cfgPath,
    JSON.stringify({ base_url: mock.baseUrl, token: "gk_cli_testtoken", project_id: "proj-global" }),
  );
  const env = { GAMEJOY_CONFIG_PATH: cfgPath, GAMEJOY_API_KEY: "", GAMEJOY_API_URL: "", GAMEJOY_PROJECT_ID: "" };

  try {
    // 1. init 在 repoRoot 生成不含密钥的 .gamejoy.json 与 AGENTS.md
    const initRes = await execCli(
      ["init", "--project", "proj-local", "--engine", "godot", "--use-style-profile", "--with-instructions"],
      env,
      repoRoot,
    );
    assert.equal(initRes.code, EXIT_OK, initRes.stderr + initRes.stdout);
    const localCfg = JSON.parse(readFileSync(join(repoRoot, ".gamejoy.json"), "utf-8"));
    assert.equal(localCfg.project_id, "proj-local");
    assert.equal(localCfg.engine, "godot");
    assert.equal(localCfg.use_style_profile, true);
    assert.equal("token" in localCfg, false);
    assert.ok(readFileSync(join(repoRoot, "AGENTS.md"), "utf-8").includes("Pixel art only"));

    // 2. 子目录向上发现 .gamejoy.json，覆盖 global config.json；env > .gamejoy.json；--project > env
    const rNested = await execCli(["whoami"], env, nestedDir);
    assert.equal(rNested.code, EXIT_OK);
    assert.equal(JSON.parse(rNested.stdout).project.id, "proj-local");

    const rEnv = await execCli(["whoami"], { ...env, GAMEJOY_PROJECT_ID: "proj-env" }, nestedDir);
    assert.equal(JSON.parse(rEnv.stdout).project.id, "proj-env");

    const rFlag = await execCli(["whoami", "--project", "proj-flag"], { ...env, GAMEJOY_PROJECT_ID: "proj-env" }, nestedDir);
    assert.equal(JSON.parse(rFlag.stdout).project.id, "proj-flag");

    // 3. design / entity / style / project instructions / project create --use
    const gddOut = join(tmp, "gdd.md");
    const rDesign = await execCli(["design", "get", "overview", "-o", gddOut], env, nestedDir);
    assert.equal(rDesign.code, EXIT_OK);
    assert.ok(readFileSync(gddOut, "utf-8").includes("Roguelike"));

    const rEnt = await execCli(["entity", "list", "--category", "character"], env, nestedDir);
    assert.equal(rEnt.code, EXIT_OK);
    assert.equal(JSON.parse(rEnt.stdout).total, 1);

    const rStyle = await execCli(["style", "get"], env, nestedDir);
    assert.equal(rStyle.code, EXIT_OK);
    assert.equal(JSON.parse(rStyle.stdout).style_profile.id, "sp-active-1");

    const rCreate = await execCli(["project", "create", "New RPG", "--engine", "unity", "--use"], env, tmp);
    assert.equal(rCreate.code, EXIT_OK);
    assert.equal(JSON.parse(rCreate.stdout).id, "proj-new-1");
    assert.equal(JSON.parse(readFileSync(cfgPath, "utf-8")).project_id, "proj-new-1");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Phase 2B: style-profile injection, gen voice shortcut, proc3d update/revisions, map export, stack/vfx, asset export & model convert", async () => {
  const seenJobs = [];
  let proc3dUpdateBody = null;
  let mapExportRunCalls = 0;
  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/api/v1/style-profile") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ style_profile: { id: "sp-cur-9", name: "Hand-painted" } }));
      return;
    }
    if (req.url.startsWith("/api/v1/providers")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url.includes("voice_generation")) {
        res.end(JSON.stringify([{ provider: "elevenlabs", models: [{ model: "eleven-v2", entitled: true }] }]));
      } else if (req.url.includes("model_3d_generation")) {
        res.end(
          JSON.stringify([
            {
              provider: "tripo",
              models: [{ model: "tripo-v2.5", entitled: true, model_3d_operations: ["convert_fbx", "convert_obj"] }],
            },
          ]),
        );
      } else {
        res.end(JSON.stringify([{ provider: "openai", models: [{ model: "gpt-image-1", entitled: true, is_platform_default: true }] }]));
      }
      return;
    }
    if (req.url === "/api/v1/voices") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ profiles: [{ id: "vp-1", name: "Knight", character_name: "Arthur" }], dictionaries: [] }));
      return;
    }
    if (req.url.startsWith("/api/v1/assets") && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "glb-up-1", mime_type: "model/gltf-binary" }));
      return;
    }
    if (req.url === "/api/v1/quotes" && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "q-p2b", credits: 2, enough: true }));
      return;
    }
    if (req.url === "/api/v1/jobs" && req.method === "POST") {
      const payload = JSON.parse(bodyText);
      seenJobs.push(payload);
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: `job-p2b-${seenJobs.length}`, job_type: payload.job_type, status: "pending" }));
      return;
    }
    if (req.url.startsWith("/api/v1/jobs/job-p2b-") && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "job-p2b-done", status: "success", output_assets: [{ id: "out-asset-1" }] }));
      return;
    }
    if (req.url === "/api/v1/assets/out-asset-1/download") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.from("EXPORT-BINARY"));
      return;
    }
    if (req.url === "/api/v1/procedural-3d/models/p3d-1/update" && req.method === "POST") {
      proc3dUpdateBody = JSON.parse(bodyText);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ asset_id: "p3d-2", name: "Orb", mode: proc3dUpdateBody.mode, version_number: 2, added_to_canvas: true }));
      return;
    }
    if (req.url === "/api/v1/procedural-3d/models/p3d-2/revisions") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ model_id: "m-1", name: "Orb", revisions: [{ version_number: 2, asset_id: "p3d-2", is_current: true }] }));
      return;
    }
    if (req.url === "/api/v1/maps/map-1/export-quotes" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "mq-1", revision: 3, credits: 0, enough: true }));
      return;
    }
    if (req.url === "/api/v1/maps/map-1/export-runs" && req.method === "POST") {
      mapExportRunCalls += 1;
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "mrun-1", status: "pending" }));
      return;
    }
    if (req.url === "/api/v1/maps/map-1/export-runs/mrun-1" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "mrun-1", status: "success", asset_id: "map-zip-1" }));
      return;
    }
    if (req.url === "/api/v1/maps/map-1/export-runs/mrun-1/download") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(Buffer.from("PK-MAP-ZIP"));
      return;
    }
    if (req.url.startsWith("/api/v1/sprite-stacks")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(req.url.includes("stack-1") ? { id: "stack-1", name: "Car", revision: 1, document: { layers: [] } } : { items: [{ id: "stack-1", name: "Car", revision: 1 }] }));
      return;
    }
    if (req.url.startsWith("/api/v1/vfx")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(req.url.includes("vfx-1") ? { id: "vfx-1", name: "Boom", revision: 1, document: { emitters: [] } } : { items: [{ id: "vfx-1", name: "Boom", revision: 1 }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-p2b-"));
  const glbPath = join(tmp, "hero.glb");
  writeFileSync(glbPath, Buffer.from("glTF-LOCAL"));
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_testtoken",
  };

  try {
    // 1. --style-profile current 自动注入 style_profile_id
    const rImg = await execCli(["gen", "image", "forest shield", "--style-profile", "current"], env, tmp);
    assert.equal(rImg.code, EXIT_OK);
    assert.equal(seenJobs[0].parameters.style_profile_id, "sp-cur-9");

    // 2. voice list & gen voice 单句快捷模式
    const rVoices = await execCli(["voice", "list"], env, tmp);
    assert.equal(rVoices.code, EXIT_OK);
    assert.equal(JSON.parse(rVoices.stdout).profiles[0].id, "vp-1");

    const rVoice = await execCli(
      ["gen", "voice", "--profile", "vp-1", "--text", "勇者前进！", "--format", "wav_44100"],
      env,
      tmp,
    );
    assert.equal(rVoice.code, EXIT_OK);
    assert.equal(seenJobs[1].job_type, "dialogue_generate");
    assert.equal(seenJobs[1].parameters.output_format, "wav_44100");
    assert.equal(seenJobs[1].parameters.lines[0].voice_profile_id, "vp-1");
    assert.equal(seenJobs[1].parameters.lines[0].text, "勇者前进！");

    // 3. proc3d update (patches) & revisions
    const rUp = await execCli(
      ["proc3d", "update", "p3d-1", "--patches-json", '[{"old_str":"a","new_str":"b"}]', "--mode", "in_place"],
      env,
      tmp,
    );
    assert.equal(rUp.code, EXIT_OK);
    assert.equal(proc3dUpdateBody.mode, "in_place");
    assert.equal(proc3dUpdateBody.patches.length, 1);

    const rRevs = await execCli(["proc3d", "revisions", "p3d-2"], env, tmp);
    assert.equal(rRevs.code, EXIT_OK);
    assert.equal(JSON.parse(rRevs.stdout).revisions[0].version_number, 2);

    // 4. map export 下载 ZIP
    const mapZip = join(tmp, "dungeon.zip");
    const rMapExp = await execCli(["map", "export", "map-1", "--targets", "godot,tiled", "-o", mapZip], env, tmp);
    assert.equal(rMapExp.code, EXIT_OK);
    assert.equal(mapExportRunCalls, 1);
    assert.equal(readFileSync(mapZip, "utf-8"), "PK-MAP-ZIP");

    // 5. stack / vfx / asset export / model convert
    assert.equal((await execCli(["stack", "get", "stack-1"], env, tmp)).code, EXIT_OK);
    assert.equal((await execCli(["vfx", "get", "vfx-1"], env, tmp)).code, EXIT_OK);

    const packZip = join(tmp, "pack.zip");
    const rPack = await execCli(["asset", "export", "a1", "a2", "--preset", "godot", "-o", packZip], env, tmp);
    assert.equal(rPack.code, EXIT_OK);
    assert.equal(seenJobs[2].job_type, "project_export_package");
    assert.deepEqual(seenJobs[2].parameters.asset_ids, ["a1", "a2"]);
    assert.equal(readFileSync(packZip, "utf-8"), "EXPORT-BINARY");

    const fbxOut = join(tmp, "hero.fbx");
    const rFbx = await execCli(["model", "convert", glbPath, "--to", "fbx", "-o", fbxOut], env, tmp);
    assert.equal(rFbx.code, EXIT_OK);
    assert.equal(seenJobs[3].job_type, "model_3d_transform");
    assert.equal(seenJobs[3].parameters.operation, "convert_fbx");
    assert.equal(seenJobs[3].parameters.source_asset_id, "glb-up-1");
    assert.equal(readFileSync(fbxOut, "utf-8"), "EXPORT-BINARY");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Phase 2C: canvas pull SHA-256 skip, batch plan/run budget guard & resume, webhook, doctor & update --check", async () => {
  const fileBytes = Buffer.from("PNG-ICON-BYTES-V1");
  const fileSha = createHash("sha256").update(fileBytes).digest("hex");
  let downloadCount = 0;
  let batchJobsSubmitted = 0;
  let failItemIds = new Set();

  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/cli/version.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ name: "@gamejoy/cli", version: "0.3.0", tgz_url: "http://example.test/latest.tgz" }));
      return;
    }
    if (req.url === "/api/v1/whoami") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          project: { id: "proj-sync", name: "Sync Project" },
          credits: { organization_available: 500 },
          capabilities: { pro_enabled: true, sandbox_ready: true },
        }),
      );
      return;
    }
    if (req.url.startsWith("/api/v1/canvas")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          project_id: "proj-sync",
          groups: [{ id: "g1", title: "UI", collapsed: false }],
          nodes: [
            {
              target_type: "asset",
              target_id: "asset-icon-1",
              parent_group_id: "g1",
              group_title: "UI",
              name: "sword.png",
              kind: "image",
              mime_type: "image/png",
              size_bytes: fileBytes.length,
              checksum_sha256: fileSha,
              download_url: "/api/v1/assets/asset-icon-1/download",
            },
          ],
          total_nodes: 1,
        }),
      );
      return;
    }
    if (req.url === "/api/v1/assets/asset-icon-1/download") {
      downloadCount += 1;
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(fileBytes);
      return;
    }
    if (req.url.startsWith("/api/v1/providers")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify([{ provider: "openai", models: [{ model: "gpt-image-1", entitled: true, is_platform_default: true }] }]));
      return;
    }
    if (req.url === "/api/v1/quotes" && req.method === "POST") {
      const body = JSON.parse(bodyText);
      const credits = body.job_type === "image_generate" ? 5 : 0;
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "q-batch", credits, enough: true }));
      return;
    }
    if (req.url === "/api/v1/jobs" && req.method === "POST") {
      batchJobsSubmitted += 1;
      const body = JSON.parse(bodyText);
      const shouldFail = body.parameters?.prompt && failItemIds.has(body.parameters.prompt);
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: shouldFail ? "job-fail" : `job-ok-${batchJobsSubmitted}`, status: "pending" }));
      return;
    }
    if (req.url === "/api/v1/jobs/job-fail") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "job-fail", status: "failed", error_message: "mock failure" }));
      return;
    }
    if (req.url.startsWith("/api/v1/jobs/job-ok-")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "job-ok", status: "success", output_assets: [{ id: "asset-icon-1" }] }));
      return;
    }
    if (req.url === "/api/v1/procedural-3d/models" && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ asset_id: "asset-icon-1", name: "Cherry Bloom", added_to_canvas: true }));
      return;
    }
    if (req.url === "/api/v1/webhooks" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify([{ id: "wh-1", name: "CI", url: "https://hooks.example.com/gj", status: "active", events: ["job.succeeded"] }]));
      return;
    }
    if (req.url === "/api/v1/webhooks" && req.method === "POST") {
      const body = JSON.parse(bodyText);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "wh-2", ...body, status: "active", signing_secret: "whsec_secret_once" }));
      return;
    }
    if (req.url === "/api/v1/webhooks/wh-2/test" && req.method === "POST") {
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "del-1", status: "pending" }));
      return;
    }
    if (req.url.startsWith("/api/v1/webhooks/wh-2/deliveries")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify([{ id: "del-1", status: "delivered", event_type: "webhook.test", attempt_count: 1, last_status_code: 204 }]));
      return;
    }
    if (req.url === "/api/v1/webhooks/wh-2" && req.method === "DELETE") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "wh-2", status: "disabled" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-p2c-"));
  const pullDir = join(tmp, "pulled");
  const batchDir = join(tmp, "batch-out");
  const planFile = join(tmp, "plan.json");
  writeFileSync(
    planFile,
    JSON.stringify({
      name: "demo-pack",
      out_dir: batchDir,
      items: [
        { id: "hero", kind: "image", prompt: "pixel hero", out: "hero.png", post_process: [{ op: "bg_remove", method: "color_key" }] },
        { id: "boss", kind: "image", prompt: "pixel boss", out: "boss.png" },
        { id: "tree", kind: "proc3d", species: "Cherry Bloom", out: "tree.glb" },
      ],
    }),
  );

  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_testtoken",
  };

  try {
    // 1. canvas list & pull（首次下载、二次按 SHA-256 跳过、--force 强制重下）
    const rCanvas = await execCli(["canvas", "list"], env, tmp);
    assert.equal(rCanvas.code, EXIT_OK);
    assert.equal(JSON.parse(rCanvas.stdout).total_nodes, 1);

    const rDry = await execCli(["pull", "--out-dir", pullDir, "--dry-run"], env, tmp);
    assert.equal(rDry.code, EXIT_OK);
    assert.equal(JSON.parse(rDry.stdout).would_download, 1);
    assert.equal(downloadCount, 0);

    const rPull1 = await execCli(["pull", "--out-dir", pullDir], env, tmp);
    assert.equal(rPull1.code, EXIT_OK);
    assert.equal(JSON.parse(rPull1.stdout).downloaded, 1);
    assert.equal(downloadCount, 1);
    assert.ok(existsSync(join(pullDir, "UI", "sword.png")));
    assert.ok(existsSync(join(pullDir, "gamejoy-manifest.json")));

    const rPull2 = await execCli(["pull", "--out-dir", pullDir], env, tmp);
    assert.equal(rPull2.code, EXIT_OK);
    assert.equal(JSON.parse(rPull2.stdout).skipped, 1);
    assert.equal(downloadCount, 1);

    const rPullForce = await execCli(["pull", "--out-dir", pullDir, "--force"], env, tmp);
    assert.equal(rPullForce.code, EXIT_OK);
    assert.equal(JSON.parse(rPullForce.stdout).downloaded, 1);
    assert.equal(downloadCount, 2);

    // 2. batch plan + batch run 总预算强拦截（退出码 4 且 0 任务提交）
    const rPlan = await execCli(["batch", "plan", "-f", planFile], env, tmp);
    assert.equal(rPlan.code, EXIT_OK);
    assert.equal(JSON.parse(rPlan.stdout).total_credits, 10);

    const rOver = await execCli(["batch", "run", "-f", planFile, "--max-credits", "8"], env, tmp);
    assert.equal(rOver.code, EXIT_BUDGET);
    assert.equal(batchJobsSubmitted, 0);

    // 3. batch run 单项失败隔离 + --resume 续跑跳过已完成项
    failItemIds = new Set(["pixel boss"]);
    const rPartial = await execCli(["batch", "run", "-f", planFile, "--max-credits", "20", "--concurrency", "2"], env, tmp);
    assert.equal(rPartial.code, EXIT_FAILED);
    const partialDetails = JSON.parse(rPartial.stdout).error.details;
    assert.equal(partialDetails.succeeded, 2);
    assert.equal(partialDetails.failed, 1);

    // 修复失败项后 --resume 仅重跑 boss，hero 与 tree 被跳过
    failItemIds = new Set();
    const beforeResumeJobs = batchJobsSubmitted;
    const rResume = await execCli(["batch", "run", "-f", planFile, "--resume"], env, tmp);
    assert.equal(rResume.code, EXIT_OK, rResume.stdout + rResume.stderr);
    const resumeBody = JSON.parse(rResume.stdout);
    assert.equal(resumeBody.skipped, 2);
    assert.equal(resumeBody.succeeded, 1);
    assert.equal(batchJobsSubmitted, beforeResumeJobs + 1);

    // 4. webhook 全流程
    assert.equal((await execCli(["webhook", "list"], env, tmp)).code, EXIT_OK);
    const rWhCreate = await execCli(
      ["webhook", "create", "--name", "BuildHook", "--url", "https://hooks.example.com/build", "--events", "job.succeeded,job.failed"],
      env,
      tmp,
    );
    assert.equal(rWhCreate.code, EXIT_OK);
    assert.equal(JSON.parse(rWhCreate.stdout).signing_secret, "whsec_secret_once");
    assert.equal((await execCli(["webhook", "test", "wh-2"], env, tmp)).code, EXIT_OK);
    assert.equal((await execCli(["webhook", "deliveries", "wh-2"], env, tmp)).code, EXIT_OK);
    assert.equal((await execCli(["webhook", "disable", "wh-2"], env, tmp)).code, EXIT_OK);

    // 5. doctor & update --check
    const rDoc = await execCli(["doctor"], env, tmp);
    assert.equal(rDoc.code, EXIT_OK);
    const docBody = JSON.parse(rDoc.stdout);
    assert.equal(docBody.ok, true);
    assert.ok(docBody.checks.some((c) => c.name === "api_connection" && c.status === "ok"));

    const rUpd = await execCli(["update", "--check"], env, tmp);
    assert.equal(rUpd.code, EXIT_OK);
    const updBody = JSON.parse(rUpd.stdout);
    assert.equal(updBody.latest_version, "0.3.0");
    assert.equal(updBody.update_available, true);
    assert.equal(updBody.updated, false);
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("doctor detects duplicate PATH binaries and update performs atomic in-place upgrade for script_lightweight install", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-upd-"));
  const pkgRoot = dirname(dirname(CLI_BIN));
  const installDir = join(tmp, ".gamejoy", "cli");
  const nextPkgStage = join(tmp, "next-tar-root", "package");
  const tgzFile = join(tmp, "v9.tgz");
  const binA = join(tmp, "bin-a");
  const binB = join(tmp, "bin-b");

  // 1. 构造模拟的 install.sh 轻量安装目录（不含 src/cli.ts，且不在 node_modules 中）
  mkdirSync(installDir, { recursive: true });
  cpSync(join(pkgRoot, "dist"), join(installDir, "dist"), { recursive: true });
  cpSync(join(pkgRoot, "package.json"), join(installDir, "package.json"));

  // 2. 构造模拟新版 tarball（version 9.9.9）
  mkdirSync(join(nextPkgStage, "dist"), { recursive: true });
  cpSync(join(pkgRoot, "dist"), join(nextPkgStage, "dist"), { recursive: true });
  writeFileSync(
    join(nextPkgStage, "package.json"),
    JSON.stringify({ name: "@gamejoy/cli", version: "9.9.9" }),
  );
  execFileSync("tar", ["-czf", tgzFile, "-C", join(tmp, "next-tar-root"), "package"]);
  const tgzBytes = readFileSync(tgzFile);

  // 3. 构造两个不同真实文件的 PATH 遮蔽目录
  mkdirSync(binA, { recursive: true });
  mkdirSync(binB, { recursive: true });
  writeFileSync(join(binA, "gamejoy"), "#!/usr/bin/env sh\necho A\n");
  writeFileSync(join(binB, "gamejoy"), "#!/usr/bin/env sh\necho B\n");
  chmodSync(join(binA, "gamejoy"), 0o755);
  chmodSync(join(binB, "gamejoy"), 0o755);

  const mock = await startMockServer((req, res) => {
    if (req.url === "/cli/version.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          name: "@gamejoy/cli",
          version: "9.9.9",
          tgz_url: `${mock.baseUrl}/cli/latest.tgz`,
        }),
      );
      return;
    }
    if (req.url === "/cli/latest.tgz") {
      res.writeHead(200, { "Content-Type": "application/gzip" });
      res.end(tgzBytes);
      return;
    }
    if (req.url === "/api/v1/whoami") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ project: { id: "p1", name: "P1" }, credits: { organization_available: 10 }, capabilities: {} }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_testtoken",
    PATH: `${binA}:${binB}:${process.env.PATH || ""}`,
  };

  try {
    // 1. doctor 在存在重复 gamejoy 入口时发出 path_binaries warn
    const rDoc = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [join(installDir, "dist", "cli.js"), "doctor"], {
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const out = [];
      child.stdout.on("data", (d) => out.push(d));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out).toString("utf-8") }));
    });
    assert.equal(rDoc.code, EXIT_OK);
    const docBody = JSON.parse(rDoc.stdout);
    assert.equal(docBody.install_mode, "script_lightweight");
    const pathCheck = docBody.checks.find((c) => c.name === "path_binaries");
    assert.equal(pathCheck.status, "warn");
    assert.ok(pathCheck.details.binaries.length >= 2);

    // 2. script_lightweight 模式下执行 update 原地原子替换 ~/.gamejoy/cli 目录
    const rUpd = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [join(installDir, "dist", "cli.js"), "update"], {
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const out = [];
      const err = [];
      child.stdout.on("data", (d) => out.push(d));
      child.stderr.on("data", (d) => err.push(d));
      child.on("error", reject);
      child.on("close", (code) =>
        resolve({ code, stdout: Buffer.concat(out).toString("utf-8"), stderr: Buffer.concat(err).toString("utf-8") }),
      );
    });
    assert.equal(rUpd.code, EXIT_OK, rUpd.stderr + rUpd.stdout);
    const updBody = JSON.parse(rUpd.stdout);
    assert.equal(updBody.updated, true);
    assert.equal(updBody.mode, "script_lightweight");
    assert.ok(updBody.warning);
    const upgradedPkg = JSON.parse(readFileSync(join(installDir, "package.json"), "utf-8"));
    assert.equal(upgradedPkg.version, "9.9.9");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
