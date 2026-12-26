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
  ".glb": "model/gltf-binary",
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

export interface ResolvedProviderModel {
  provider: string;
  model: string;
  modelLabel?: string;
  autoSelected: boolean;
}

interface ProviderModelCandidate {
  provider: string;
  model: string;
  modelLabel: string;
  isDefault: boolean;
  entitled: boolean;
  locked: boolean;
  minTierLabel: string;
  raw: Record<string, unknown>;
}

export class GameJoyApiClient {
  readonly baseUrl: string;
  readonly token?: string;
  readonly projectId?: string;
  private cachedProjectId?: string;

  constructor(config: Pick<GameJoyCliConfig, "base_url" | "token" | "project_id">) {
    this.baseUrl = config.base_url.replace(/\/+$/, "");
    this.token = config.token?.trim() || undefined;
    this.projectId = config.project_id?.trim() || undefined;
    this.cachedProjectId = this.projectId;
  }

  async resolveActiveProjectId(): Promise<string> {
    if (this.cachedProjectId) return this.cachedProjectId;
    const whoami = await this.requestJson<Record<string, unknown>>("/api/v1/whoami");
    const pid = String(((whoami.project || {}) as Record<string, unknown>).id || "").trim();
    if (!pid) {
      throw new CliError("未能从当前凭据解析到活跃项目 ID，请通过 --project 指定。", {
        code: "PROJECT_ID_MISSING",
        exitCode: EXIT_USAGE,
      });
    }
    this.cachedProjectId = pid;
    return pid;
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
        `不支持上传的文件格式 (${ext || "无扩展名"})，当前支持 PNG / JPG / WEBP / GIF / MP4 / GLB。`,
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
    return await this.downloadPath(`/api/v1/assets/${encodeURIComponent(assetId)}/download`, outPath);
  }

  async downloadPath(path: string, outPath: string): Promise<{ path: string; bytes: number }> {
    const url = this.buildUrl(path);
    const headers = this.buildHeaders({ requireAuth: true }, false);
    delete headers.Accept;

    let resp: Response;
    try {
      resp = await fetch(url, { method: "GET", headers });
    } catch (err) {
      throw new CliError(
        `下载文件失败：${err instanceof Error ? err.message : String(err)}`,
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

  /**
   * 为外部生成任务解析 provider 与 model：
   * 若调用方已同时显式传入则直接透传；缺省时自动查 `/api/v1/providers` 挑选当前账号可用的默认模型，
   * 并在 stderr 回显选中结果，确保后续 `/quotes` 与 `/jobs` 仍严格绑定精确模型与单价。
   */
  async resolveProviderAndModel(
    capability: string,
    options: {
      provider?: string;
      model?: string;
      inputMode?: string;
      requiredOperation?: string;
      requiresImageInput?: boolean;
      quiet?: boolean;
    } = {},
  ): Promise<ResolvedProviderModel> {
    const requestedProvider = options.provider?.trim();
    const requestedModel = options.model?.trim();
    if (requestedProvider && requestedModel) {
      return {
        provider: requestedProvider,
        model: requestedModel,
        autoSelected: false,
      };
    }

    const groups = await this.requestJson<Array<Record<string, unknown>>>("/api/v1/providers", {
      query: { capability },
    });
    const candidates: ProviderModelCandidate[] = [];
    for (const group of Array.isArray(groups) ? groups : []) {
      const provider = String(group.provider || "").trim();
      const models = Array.isArray(group.models)
        ? (group.models as Array<Record<string, unknown>>)
        : [];
      if (models.length > 0) {
        for (const m of models) {
          const model = String(m.model || m.id || "").trim();
          if (!provider || !model) continue;
          candidates.push({
            provider,
            model,
            modelLabel: String(m.label || m.display_name || "").trim(),
            isDefault:
              m.is_platform_default === true || m.is_default === true || m.default === true,
            entitled: m.entitled !== false,
            locked: m.locked === true,
            minTierLabel: String(m.min_tier_label || "").trim(),
            raw: m,
          });
        }
      } else if (provider && (group.model || group.id)) {
        const model = String(group.model || group.id).trim();
        candidates.push({
          provider,
          model,
          modelLabel: String(group.display_name || group.label || "").trim(),
          isDefault:
            group.is_platform_default === true ||
            group.is_default === true ||
            group.default === true,
          entitled: group.entitled !== false,
          locked: group.locked === true,
          minTierLabel: String(group.min_tier_label || "").trim(),
          raw: group,
        });
      }
    }

    const matched = candidates.filter((c) => {
      if (requestedProvider && c.provider !== requestedProvider) return false;
      if (requestedModel && c.model !== requestedModel) return false;
      return true;
    });

    if (matched.length === 0) {
      throw new CliError(
        `未找到能力 ${capability} 对应的可用模型。请运行 \`gamejoy providers list --capability ${capability}\` 查看可用模型并显式传入 --provider 与 --model。`,
        { code: "NO_PROVIDER_AVAILABLE", exitCode: EXIT_USAGE },
      );
    }

    const entitled = matched.filter((c) => c.entitled && !c.locked);
    if (entitled.length === 0) {
      const tierHint = matched.find((c) => c.minTierLabel)?.minTierLabel;
      throw new CliError(
        `当前账号暂无权使用能力 ${capability} 下的已匹配模型${tierHint ? `（需升级至 ${tierHint}）` : ""}。请运行 \`gamejoy providers list --capability ${capability}\` 查看权限状态。`,
        { code: "MODEL_ENTITLEMENT_REQUIRED", exitCode: EXIT_AUTH },
      );
    }

    let preferred = entitled;
    if (options.requiresImageInput) {
      const imgReady = preferred.filter((c) => c.raw.supports_image_input !== false);
      if (imgReady.length > 0) preferred = imgReady;
    }
    if (options.inputMode && capability === "video_generation") {
      const modeReady = preferred.filter(
        (c) =>
          !Array.isArray(c.raw.video_input_modes) ||
          c.raw.video_input_modes.includes(options.inputMode),
      );
      if (modeReady.length > 0) preferred = modeReady;
    }
    if (options.inputMode && capability === "model_3d_generation") {
      const modeReady = preferred.filter(
        (c) =>
          !Array.isArray(c.raw.model_3d_input_modes) ||
          c.raw.model_3d_input_modes.includes(options.inputMode),
      );
      if (modeReady.length > 0) preferred = modeReady;
    }
    if (options.requiredOperation) {
      const opReady = preferred.filter(
        (c) =>
          Array.isArray(c.raw.model_3d_operations) &&
          c.raw.model_3d_operations.includes(options.requiredOperation),
      );
      if (opReady.length > 0) {
        preferred = opReady;
      } else if (options.requiredOperation === "convert_fbx" || options.requiredOperation === "convert_obj") {
        const tripoReady = preferred.filter((c) => c.provider === "tripo");
        if (tripoReady.length > 0) preferred = tripoReady;
      }
    }

    const chosen = preferred.find((c) => c.isDefault) || preferred[0];
    if (!options.quiet) {
      logStderr(
        `未显式指定完整 --provider/--model，已自动选择默认模型：${chosen.provider} / ${chosen.model}${chosen.modelLabel ? ` (${chosen.modelLabel})` : ""}`,
      );
    }
    return {
      provider: chosen.provider,
      model: chosen.model,
      modelLabel: chosen.modelLabel || undefined,
      autoSelected: true,
    };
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
