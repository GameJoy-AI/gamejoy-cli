import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(pkgRoot));
const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf-8"));
const version = String(pkgJson.version || "0.1.0");
const buildBinaries = process.argv.includes("--binaries");
const outDirArgIndex = process.argv.indexOf("--out-dir");
const releaseDir =
  outDirArgIndex >= 0 && process.argv[outDirArgIndex + 1]
    ? process.argv[outDirArgIndex + 1]
    : join(pkgRoot, "release");

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function findTscBinary() {
  const candidates = [
    join(pkgRoot, "node_modules", ".bin", "tsc"),
    join(repoRoot, "node_modules", ".bin", "tsc"),
    "tsc",
  ];
  for (const candidate of candidates) {
    if (candidate === "tsc" || existsSync(candidate)) {
      return candidate;
    }
  }
  return "tsc";
}

function run(cmd, args, cwd = pkgRoot) {
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}

// 1. 生成内联版本与 SKILL.md，并编译 TypeScript
run(process.execPath, [join(pkgRoot, "scripts", "prepare-build.mjs")]);
run(findTscBinary(), ["-p", join(pkgRoot, "tsconfig.json")]);
chmodSync(join(pkgRoot, "dist", "cli.js"), 0o755);

// 2. 准备 release 目录并打包 30KB 零依赖 tarball
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

const packStdout = execFileSync("npm", ["pack", "--silent"], {
  cwd: pkgRoot,
  encoding: "utf-8",
}).trim();
const packedFile = packStdout.split(/\r?\n/).pop().trim();
const packedSource = join(pkgRoot, packedFile);
const versionedTgzName = `gamejoy-cli-${version}.tgz`;
const versionedTgzPath = join(releaseDir, versionedTgzName);
const latestTgzPath = join(releaseDir, "latest.tgz");
copyFileSync(packedSource, versionedTgzPath);
copyFileSync(packedSource, latestTgzPath);
rmSync(packedSource, { force: true });

// 3. 复制一键安装脚本到 release 目录，便于静态服务器直接托管
copyFileSync(join(pkgRoot, "install", "install.sh"), join(releaseDir, "install.sh"));
copyFileSync(join(pkgRoot, "install", "install.ps1"), join(releaseDir, "install.ps1"));

const checksumLines = [
  `${sha256File(versionedTgzPath)}  ${versionedTgzName}`,
  `${sha256File(latestTgzPath)}  latest.tgz`,
];

const binaries = {};
if (buildBinaries) {
  const targets = [
    { key: "darwin-arm64", bunTarget: "bun-darwin-arm64", ext: "", archive: "tar.gz" },
    { key: "darwin-x64", bunTarget: "bun-darwin-x64", ext: "", archive: "tar.gz" },
    { key: "linux-x64", bunTarget: "bun-linux-x64", ext: "", archive: "tar.gz" },
    { key: "windows-x64", bunTarget: "bun-windows-x64", ext: ".exe", archive: "zip" },
  ];
  const stagingRoot = join(releaseDir, "_bin_stage");
  for (const t of targets) {
    const stageDir = join(stagingRoot, t.key);
    mkdirSync(stageDir, { recursive: true });
    const binName = `gamejoy${t.ext}`;
    const binPath = join(stageDir, binName);
    run("bun", [
      "build",
      join(pkgRoot, "src", "cli.ts"),
      "--compile",
      `--target=${t.bunTarget}`,
      "--outfile",
      binPath,
    ]);
    if (!t.ext) {
      chmodSync(binPath, 0o755);
    }
    const archiveName = `gamejoy-${t.key}.${t.archive}`;
    const archivePath = join(releaseDir, archiveName);
    if (t.archive === "tar.gz") {
      run("tar", ["-czf", archivePath, "-C", stageDir, binName]);
    } else {
      // 优先使用 zip，若环境无 zip 则回退 python3 zipfile（跨平台零额外依赖）
      try {
        run("zip", ["-j", "-q", archivePath, binPath]);
      } catch {
        run("python3", [
          "-c",
          `import zipfile, sys; z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED); z.write(sys.argv[2], sys.argv[3]); z.close()`,
          archivePath,
          binPath,
          binName,
        ]);
      }
    }
    const hash = sha256File(archivePath);
    const size = statSync(archivePath).size;
    binaries[t.key] = {
      filename: archiveName,
      sha256: hash,
      size_bytes: size,
    };
    checksumLines.push(`${hash}  ${archiveName}`);
  }
  rmSync(stagingRoot, { recursive: true, force: true });
}

const manifest = {
  name: String(pkgJson.name || "@gamejoy/cli"),
  version,
  built_at: new Date().toISOString(),
  github_repo: "https://github.com/GameJoy-AI/gamejoy-cli",
  tgz: {
    filename: versionedTgzName,
    latest_filename: "latest.tgz",
    sha256: sha256File(versionedTgzPath),
    size_bytes: statSync(versionedTgzPath).size,
  },
  binaries,
};

writeFileSync(join(releaseDir, "version.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
writeFileSync(join(releaseDir, "checksums.txt"), `${checksumLines.join("\n")}\n`, "utf-8");

console.log(`Release artifacts written to ${releaseDir}`);
console.log(JSON.stringify(manifest, null, 2));
