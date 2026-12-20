import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import { type GameJoyCliConfig } from "./config.js";
import {
  CliError,
  EXIT_AUTH,
  EXIT_FAILED,
  EXIT_RETRYABLE,
  EXIT_USAGE,
  logStderr,
  mapHttpErrorToExitCode,
} from "./output.js";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
};

export interface RequestOptions {
  method?: string;
  query?: Record<string, string | number | boolean | string[] | undefined | null>;
  body?: unknown;
  headers?: Record<string, string | undefined>;
  requireAuth?: boolean;
  idempotencyKey?: string;
  canvasProjection?: "source_and_results" | "none";
  maxCredits?: number;
  quoteId?: string;
}

export interface JobWaitOptions {
  timeoutSeconds?: number;
  pollIntervalMs?: number;
  quiet?: boolean;
}

export class GameJoyApiClient {
  readonly baseUrl: string;
  readonly token?: string;
  readonly projectId?: string;

  constructor(config: Pick<GameJoyCliConfig, "base_url" | "token" | "project_id">) {
    this.baseUrl = config.base_url.replace(/\/+$/, "");
    this.token = config.token?.trim() || undefined;
    this.projectId = config.project_id?.trim() || undefined;
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | string[] | undefined | null>,
  ): string {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === "") continue;
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item !== undefined && item !== null && item !== "") {
              url.searchParams.append(key, String(item));
            }
          }
        } else {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private buildHeaders(options: RequestOptions, isJsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (options.requireAuth !== false) {
      if (!this.token) {
        throw new CliError(
          "尚未登录或未配置 API Key。请先运行 `gamejoy auth login`（浏览器一键授权）或 `gamejoy auth set-key <gk_live_...>`。",
          { code: "NOT_AUTHENTICATED", exitCode: EXIT_AUTH },
        );
      }
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (this.projectId) {
      headers["X-GameKnife-Project-Id"] = this.projectId;
    }
    if (options.canvasProjection) {
      headers["X-GameKnife-Canvas-Projection"] = options.canvasProjection;
    }
    if (options.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }
    if (options.quoteId) {
      headers["X-GameKnife-Quote-Id"] = options.quoteId;
    }
    if (options.maxCredits !== undefined) {
      headers["X-GameKnife-Max-Credits"] = String(options.maxCredits);
    }
    if (isJsonBody) {
      headers["Content-Type"] = "application/json";
    }
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        if (v !== undefined) headers[k] = v;
      }
    }
    return headers;
  }

  async requestJson<T = Record<string, unknown>>(
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const method = options.method || "GET";
    const hasBody = options.body !== undefined;
    const url = this.buildUrl(path, options.query);
    const headers = this.buildHeaders(options, hasBody);

    let resp: Response;
    try {
      resp = await fetch(url, {
        method,
        headers,
        body: hasBody ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      throw new CliError(
        `无法连接到 GameJoy 服务 (${this.baseUrl})：${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR", exitCode: EXIT_RETRYABLE },
      );
    }

    const rawText = await resp.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { raw: rawText };
      }
    }

    if (!resp.ok) {
      throw this.toCliError(resp.status, parsed, rawText);
    }
    return parsed as T;
  }

  async uploadFile(
    filePath: string,
    options: { placeOnCanvas?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new CliError(`本地文件不存在：${filePath}`, {
        code: "FILE_NOT_FOUND",
        exitCode: EXIT_USAGE,
      });
    }
    const ext = extname(filePath).toLowerCase();
    const mimeType = MIME_BY_EXT[ext];
    if (!mimeType) {
      throw new CliError(
        `不支持上传的文件格式 (${ext || "无扩展名"})，当前支持 PNG / JPG / WEBP / GIF / MP4。`,
        { code: "ASSET_TYPE_UNSUPPORTED", exitCode: EXIT_USAGE },
      );
    }
    const bytes = readFileSync(filePath);
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: mimeType }), basename(filePath));
    const url = this.buildUrl("/api/v1/assets", {
      ...(options.placeOnCanvas !== undefined ? { place_on_canvas: options.placeOnCanvas } : {}),
    });
    const headers = this.buildHeaders({ requireAuth: true }, false);

    let resp: Response;
    try {
      resp = await fetch(url, { method: "POST", headers, body: form });
    } catch (err) {
      throw new CliError(
        `上传文件失败：${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR", exitCode: EXIT_RETRYABLE },
      );
    }
    const rawText = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = { raw: rawText };
    }
    if (!resp.ok) {
      throw this.toCliError(resp.status, parsed, rawText);
    }
    return parsed as Record<string, unknown>;
  }

  /**
   * 接受已有的 Asset ID 或本地文件路径：若为本地存在的文件则自动上传后返回 asset_id。
   */
  async resolveAssetInput(
    idOrPath: string,
    options: { placeOnCanvas?: boolean; quiet?: boolean } = {},
  ): Promise<{ assetId: string; uploaded: boolean; uploadResult?: Record<string, unknown> }> {
    const trimmed = idOrPath.trim();
    if (existsSync(trimmed) && statSync(trimmed).isFile()) {
      if (!options.quiet) {
        logStderr(`正在上传本地文件 ${trimmed} …`);
      }
      const uploaded = await this.uploadFile(trimmed, { placeOnCanvas: options.placeOnCanvas });
      return {
        assetId: String(uploaded.id),
        uploaded: true,
        uploadResult: uploaded,
      };
    }
    return { assetId: trimmed, uploaded: false };
  }

  async downloadAsset(assetId: string, outPath: string): Promise<{ path: string; bytes: number }> {
    const url = this.buildUrl(`/api/v1/assets/${encodeURIComponent(assetId)}/download`);
    const headers = this.buildHeaders({ requireAuth: true }, false);
    delete headers.Accept;

    let resp: Response;
    try {
      resp = await fetch(url, { method: "GET", headers });
    } catch (err) {
      throw new CliError(
        `下载素材失败：${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR", exitCode: EXIT_RETRYABLE },
      );
    }
    if (!resp.ok) {
      const text = await resp.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { raw: text };
      }
      throw this.toCliError(resp.status, parsed, text);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    return { path: outPath, bytes: buf.byteLength };
  }

  async createQuote(payload: {
    job_type: string;
    provider?: string;
    model?: string;
    parameters: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return await this.requestJson("/api/v1/quotes", {
      method: "POST",
      body: payload,
    });
  }

  async submitJob(
    payload: {
      job_type: string;
      provider?: string;
      model?: string;
      parameters: Record<string, unknown>;
    },
    options: {
      noCanvas?: boolean;
      maxCredits?: number;
      quoteId?: string;
      idempotencyKey?: string;
    } = {},
  ): Promise<Record<string, unknown>> {
    let resolvedQuoteId = options.quoteId;
    if (!resolvedQuoteId) {
      // 自动先向服务端获取 0 积分报价以锁定 X-GameKnife-Quote-Id，并在客户端先拦一次预算上限。
      const quote = await this.createQuote(payload);
      const estimated = Number(quote.credits ?? 0);
      if (options.maxCredits !== undefined && estimated > options.maxCredits) {
        throw new CliError(
          `本次任务预计消耗 ${estimated} 积分，超出设定的预算上限 ${options.maxCredits} 积分。`,
          {
            code: "MAX_CREDITS_EXCEEDED",
            exitCode: 4,
            details: { estimated_credits: estimated, max_credits: options.maxCredits, quote },
          },
        );
      }
      if (typeof quote.id === "string" && quote.id) {
        resolvedQuoteId = quote.id;
      }
    }

    const idem = options.idempotencyKey || `cli-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    // 用户约定：CLI 默认将产出结果投影到画布，仅显式传 --no-canvas 时关闭。
    const canvasProjection: "source_and_results" | "none" = options.noCanvas
      ? "none"
      : "source_and_results";
    try {
      return await this.requestJson("/api/v1/jobs", {
        method: "POST",
        body: payload,
        idempotencyKey: idem,
        quoteId: resolvedQuoteId,
        maxCredits: options.maxCredits,
        canvasProjection,
      });
    } catch (err) {
      // 兼容尚未勾选 canvas.write 的旧项目级 API Key：自动提示并回退 none，避免卡死旧脚本。
      if (
        !options.noCanvas &&
        err instanceof CliError &&
        err.code === "CANVAS_PROJECTION_FORBIDDEN"
      ) {
        logStderr(
          "提示：当前项目 API Key 未授予 canvas.write 权限，已自动回退为不投影画布（如需默认上画布请在「开发者 API」勾选 canvas.write 或使用 `gamejoy auth login`）。",
        );
        return await this.requestJson("/api/v1/jobs", {
          method: "POST",
          body: payload,
          idempotencyKey: `${idem}-nc`.slice(0, 64),
          quoteId: resolvedQuoteId,
          maxCredits: options.maxCredits,
          canvasProjection: "none",
        });
      }
      throw err;
    }
  }

  async waitForJob(jobId: string, options: JobWaitOptions = {}): Promise<Record<string, unknown>> {
    const timeoutMs = Math.max(5, options.timeoutSeconds ?? 600) * 1000;
    const deadline = Date.now() + timeoutMs;
    let intervalMs = Math.max(500, options.pollIntervalMs ?? 1200);
    let lastStatus = "";

    while (Date.now() < deadline) {
      const job = await this.requestJson<Record<string, unknown>>(
        `/api/v1/jobs/${encodeURIComponent(jobId)}`,
      );
      const status = String(job.status || "");
      if (status !== lastStatus && !options.quiet) {
        logStderr(`任务 ${jobId} 状态：${status}`);
        lastStatus = status;
      }
      if (status === "success") {
        return job;
      }
      if (status === "failed" || status === "cancelled") {
        const errMsg =
          String(job.error_message || "") ||
          (status === "cancelled" ? "任务已取消。" : "任务执行失败。");
        throw new CliError(errMsg, {
          code: String(job.error_code || (status === "cancelled" ? "JOB_CANCELLED" : "JOB_FAILED")),
          exitCode: EXIT_FAILED,
          details: job,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      intervalMs = Math.min(3500, Math.round(intervalMs * 1.25));
    }
    throw new CliError(`等待任务 ${jobId} 超时，请稍后运行 \`gamejoy job get ${jobId}\` 查看状态。`, {
      code: "JOB_WAIT_TIMEOUT",
      exitCode: EXIT_RETRYABLE,
    });
  }

  private toCliError(httpStatus: number, parsed: unknown, rawText: string): CliError {
    let code = `HTTP_${httpStatus}`;
    let message = rawText || `请求失败 (${httpStatus})`;
    let details: unknown = undefined;

    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const detail = obj.detail;
      if (detail && typeof detail === "object") {
        const d = detail as Record<string, unknown>;
        if (typeof d.code === "string") code = d.code;
        if (typeof d.message === "string") message = d.message;
        details = d;
      } else if (typeof detail === "string") {
        message = detail;
      } else if (typeof obj.message === "string") {
        message = obj.message;
      }
    }
    return new CliError(message, {
      code,
      exitCode: mapHttpErrorToExitCode(httpStatus, code),
      httpStatus,
      details,
    });
  }
}
