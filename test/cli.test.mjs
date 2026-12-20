import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseArgv } from "../dist/args.js";
import { EXIT_BUDGET, EXIT_OK, EXIT_USAGE } from "../dist/output.js";

const CLI_BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");

function execCli(args, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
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

test("schema introspection returns machine-readable JSON without network or auth", async () => {
  const res = await execCli(["schema", "proc3d", "build"]);
  assert.equal(res.code, EXIT_OK);
  const doc = JSON.parse(res.stdout);
  assert.equal(doc.command, "gamejoy proc3d build (--species <name> | --file <model.ts>)");
  assert.equal(doc.canvas_default, "source_and_results");
  assert.ok(doc.parameters["--species"]);
  assert.ok(doc.parameters["--no-canvas"]);
});

test("gen image defaults to X-GameKnife-Canvas-Projection=source_and_results and respects --no-canvas & --max-credits", async () => {
  const seenHeaders = [];
  const mock = await startMockServer((req, res, bodyText) => {
    if (req.url === "/api/v1/quotes" && req.method === "POST") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "quote-auto-1", credits: 2, enough: true }));
      return;
    }
    seenHeaders.push({
      url: req.url,
      method: req.method,
      projection: req.headers["x-gameknife-canvas-projection"],
      maxCredits: req.headers["x-gameknife-max-credits"],
      quoteId: req.headers["x-gameknife-quote-id"],
      idem: req.headers["idempotency-key"],
      body: bodyText ? JSON.parse(bodyText) : null,
    });
    res.writeHead(202, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "job-1", job_type: "image_generate", status: "pending" }));
  });

  const tmp = mkdtempSync(join(tmpdir(), "gj-cli-test-"));
  const env = {
    GAMEJOY_CONFIG_PATH: join(tmp, "config.json"),
    GAMEJOY_API_URL: mock.baseUrl,
    GAMEJOY_API_KEY: "gk_cli_0123456789abcdef0123456789abcdef.secretsecretsecretsecretsecret1234",
  };

  try {
    // 1. 默认上画布（且非 TTY 自动输出纯 JSON）
    const r1 = await execCli(["gen", "image", "sword icon"], env);
    assert.equal(r1.code, EXIT_OK);
    assert.equal(JSON.parse(r1.stdout).id, "job-1");
    assert.equal(seenHeaders[0].projection, "source_and_results");
    assert.ok(seenHeaders[0].idem);

    // 2. 显式 --no-canvas 关闭画布投影
    const r2 = await execCli(["gen", "image", "sword icon", "--no-canvas"], env);
    assert.equal(r2.code, EXIT_OK);
    assert.equal(seenHeaders[1].projection, "none");

    // 3. 超出 --max-credits 返回标准预算退出码 4
    const r3 = await execCli(["gen", "image", "sword icon", "--max-credits", "1"], env);
    assert.equal(r3.code, EXIT_BUDGET);
    assert.equal(JSON.parse(r3.stdout).error.code, "MAX_CREDITS_EXCEEDED");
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
  assert.ok(s.stdout.includes("gamejoy proc3d build"));

  const u = await execCli(["nonexistent-cmd"]);
  assert.equal(u.code, EXIT_USAGE);
});
