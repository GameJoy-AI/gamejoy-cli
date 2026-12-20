/**
 * 面向外部智能体（AX）与开发者的标准化输出与退出码契约：
 * - 0：成功
 * - 2：参数或 Schema 校验错误（可调 `gamejoy schema` 修正）
 * - 3：认证失败 / Scope 不足 / Pro 权限不足
 * - 4：余额不足或超出 --max-credits 预算上限
 * - 5：任务执行失败或构建失败
 * - 6：限流、网络中断或瞬态服务故障（可退避重试）
 */

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_AUTH = 3;
export const EXIT_BUDGET = 4;
export const EXIT_FAILED = 5;
export const EXIT_RETRYABLE = 6;

export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly httpStatus?: number;
  readonly details?: unknown;

  constructor(
    message: string,
    options: {
      code?: string;
      exitCode?: number;
      httpStatus?: number;
      details?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "CliError";
    this.code = options.code || "CLI_ERROR";
    this.exitCode = options.exitCode ?? EXIT_FAILED;
    this.httpStatus = options.httpStatus;
    this.details = options.details;
  }
}

export function isJsonOutputMode(explicitFlag?: boolean): boolean {
  if (explicitFlag === true) return true;
  if (explicitFlag === false) return false;
  // 非 TTY 管道（外部智能体子进程调用）自动输出纯 JSON，确保 stdout 100% 可解析。
  return !process.stdout.isTTY;
}

export function logStderr(message: string): void {
  process.stderr.write(`${message}\n`);
}

export function writeOutput(
  data: unknown,
  options: { json?: boolean; formatHuman?: (value: unknown) => string } = {},
): void {
  if (isJsonOutputMode(options.json)) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  if (options.formatHuman) {
    process.stdout.write(`${options.formatHuman(data)}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function writeError(err: unknown, options: { json?: boolean } = {}): number {
  const cliErr =
    err instanceof CliError
      ? err
      : new CliError(err instanceof Error ? err.message : String(err), {
          code: "UNEXPECTED_ERROR",
          exitCode: EXIT_FAILED,
        });

  if (isJsonOutputMode(options.json)) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: false,
          error: {
            code: cliErr.code,
            message: cliErr.message,
            ...(cliErr.httpStatus !== undefined ? { http_status: cliErr.httpStatus } : {}),
            ...(cliErr.details !== undefined ? { details: cliErr.details } : {}),
          },
        },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stderr.write(`错误 [${cliErr.code}]: ${cliErr.message}\n`);
    if (cliErr.details && typeof cliErr.details === "object") {
      process.stderr.write(`${JSON.stringify(cliErr.details, null, 2)}\n`);
    }
  }
  return cliErr.exitCode;
}

export function mapHttpErrorToExitCode(httpStatus: number, code: string): number {
  const upper = code.toUpperCase();
  if (
    httpStatus === 402 ||
    upper.includes("CREDIT") ||
    upper.includes("BALANCE") ||
    upper.includes("BUDGET") ||
    upper.includes("QUOTA")
  ) {
    return EXIT_BUDGET;
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return EXIT_AUTH;
  }
  if (httpStatus === 400 || httpStatus === 422 || upper.includes("VALIDATION") || upper.includes("INVALID")) {
    return EXIT_USAGE;
  }
  if (httpStatus === 429 || httpStatus >= 500) {
    return EXIT_RETRYABLE;
  }
  return EXIT_FAILED;
}
