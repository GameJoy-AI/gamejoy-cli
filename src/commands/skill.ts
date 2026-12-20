import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { flagString, type ParsedArgs } from "../args.js";
import { BUNDLED_SKILL_MARKDOWN } from "../generated/bundledAssets.js";
import { CliError, EXIT_USAGE, writeOutput } from "../output.js";

function loadBundledSkillMarkdown(): string {
  if (BUNDLED_SKILL_MARKDOWN && BUNDLED_SKILL_MARKDOWN.trim().length > 0) {
    return BUNDLED_SKILL_MARKDOWN;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "skills", "gamejoy", "SKILL.md"),
    join(here, "..", "..", "skills", "gamejoy", "SKILL.md"),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      return readFileSync(file, "utf-8");
    }
  }
  throw new CliError("未找到内置 SKILL.md 模板文件。", {
    code: "SKILL_TEMPLATE_MISSING",
    exitCode: EXIT_USAGE,
  });
}

export function resolveSkillTargetPaths(target: string): string[] {
  const home = homedir();
  const normalized = target.trim().toLowerCase() || "auto";
  if (normalized === "agents") {
    return [join(home, ".agents", "skills", "gamejoy", "SKILL.md")];
  }
  if (normalized === "claude") {
    return [join(home, ".claude", "skills", "gamejoy", "SKILL.md")];
  }
  if (normalized === "codex") {
    return [join(home, ".codex", "skills", "gamejoy", "SKILL.md")];
  }
  if (normalized === "cursor") {
    return [join(process.cwd(), ".cursor", "rules", "gamejoy.mdc")];
  }
  if (normalized === "auto") {
    return [
      join(home, ".agents", "skills", "gamejoy", "SKILL.md"),
      join(home, ".claude", "skills", "gamejoy", "SKILL.md"),
    ];
  }
  throw new CliError(`不支持的 --target：${target}（可选：auto / agents / claude / codex / cursor）`, {
    code: "INVALID_ARGUMENTS",
    exitCode: EXIT_USAGE,
  });
}

export async function handleSkillCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  jsonMode?: boolean,
): Promise<void> {
  const markdown = loadBundledSkillMarkdown();
  if (sub === "print") {
    process.stdout.write(markdown);
    return;
  }
  if (!sub || sub === "install") {
    const target = flagString(parsed.flags, "target") || "auto";
    const paths = resolveSkillTargetPaths(target);
    for (const dest of paths) {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, markdown, "utf-8");
    }
    writeOutput(
      { ok: true, target, installed_paths: paths },
      {
        json: jsonMode,
        formatHuman: () =>
          `已安装 GameJoy Agent Skill：\n${paths.map((p) => `  - ${p}`).join("\n")}`,
      },
    );
    return;
  }
  throw new CliError(`未知 skill 子命令：${sub}（可选：install / print）`, {
    code: "UNKNOWN_SUBCOMMAND",
    exitCode: EXIT_USAGE,
  });
}
