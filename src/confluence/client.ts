import { HttpError, TimeoutError, UsageError } from "../errors";
import { ensureSameOrigin, parsePageRef, type PageRef } from "./urls";

export interface ClientOptions {
  baseUrl: string;
  username: string | null;
  password: string | null;
  pat: string | null;
  isCloud: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export interface PageSnapshot {
  id: string;
  title: string;
  version: number | null;
  spaceKey: string | null;
  body: string;
}

export type JsonRecord = Record<string, any>;

export interface ListResult<T> {
  items: T[];
  hasMore: boolean;
}

const MAX_LIMIT = 100;

export class ConfluenceClient {
  private readonly baseUrl: string;
  private readonly baseOrigin: string;
  private readonly username: string | null;
  private readonly password: string | null;
  private readonly pat: string | null;
  private readonly isCloud: boolean;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.baseOrigin = new URL(this.baseUrl).origin;
    this.username = options.username;
    this.password = options.password;
    this.pat = options.pat?.replace(/^Bearer\s+/i, "") ?? null;
    this.isCloud = options.isCloud;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getApiPrefix(): string {
    return this.isCloud ? "/wiki" : "";
  }

  getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.pat) {
      if (this.isCloud && this.username) {
        headers.Authorization = `Basic ${Buffer.from(`${this.username}:${this.pat}`).toString("base64")}`;
      } else {
        headers.Authorization = `Bearer ${this.pat}`;
      }
    } else if (this.username && this.password) {
      headers.Authorization = `Basic ${Buffer.from(`${this.username}:${this.password}`).toString("base64")}`;
    }
    return headers;
  }

  webUrl(content: JsonRecord): string | null {
    const webui = content?._links?.webui;
    if (typeof webui !== "string" || !webui) return null;
    const base = typeof content?._links?.base === "string" ? content._links.base : this.baseUrl;
    try {
      return new URL(webui, base).toString();
    } catch {
      return null;
    }
  }

  resolveLink(content: JsonRecord, link: string): string {
    const base = typeof content?._links?.base === "string" ? content._links.base : this.baseUrl + this.getApiPrefix();
    return ensureSameOrigin(link, base).toString();
  }

  async request<T = JsonRecord>(
    endpoint: string,
    options: { method?: string; body?: unknown; absoluteUrl?: string } = {}
  ): Promise<T> {
    const url = options.absoluteUrl
      ? ensureSameOrigin(options.absoluteUrl, this.baseUrl).toString()
      : `${this.baseUrl}${this.getApiPrefix()}${endpoint}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = { ...this.getAuthHeaders() };
      if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
      }

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: options.method ?? "GET",
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new TimeoutError(this.timeoutMs, `Request timed out after ${this.timeoutMs}ms: ${url}`);
        }
        throw err;
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new HttpError(response.status, this.sanitizeErrorMessage(response, text));
      }

      if (response.status === 204) return {} as T;
      const text = await response.text();
      if (!text.trim()) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new HttpError(response.status, `Confluence returned non-JSON response for ${url}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async getPage(pageId: string, includeBody = true): Promise<JsonRecord> {
    const expand = includeBody ? "body.storage,version,space" : "version,space";
    return this.request(`/rest/api/content/${encodeURIComponent(pageId)}?expand=${expand}`);
  }

  async getPageByTitle(spaceKey: string, title: string): Promise<JsonRecord | null> {
    const response = await this.request<{ results?: JsonRecord[] }>(
      `/rest/api/content?spaceKey=${encodeURIComponent(spaceKey)}&title=${encodeURIComponent(title)}` +
        `&expand=body.storage,version,space`
    );
    return response.results?.[0] ?? null;
  }

  async resolvePageRef(ref: PageRef): Promise<JsonRecord | null> {
    if (ref.kind === "id") return this.getPage(ref.id);
    if (ref.kind === "title") return this.getPageByTitle(ref.spaceKey, ref.title);
    return this.getPageByUrl(ref.url);
  }

  async getPageByUrl(pageUrl: string): Promise<JsonRecord | null> {
    const parsed = parsePageRef(pageUrl);
    if (parsed.kind !== "url") {
      return this.resolvePageRef(parsed);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(
        ensureSameOrigin(parsed.url, this.baseUrl).toString(),
        { headers: this.getAuthHeaders(), redirect: "follow", signal: controller.signal }
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new HttpError(response.status, this.sanitizeErrorMessage(response, text));
      }

      const finalUrl = response.url || parsed.url;
      ensureSameOrigin(finalUrl, this.baseUrl);
      const resolved = parsePageRef(finalUrl);
      if (resolved.kind === "url") {
        throw new UsageError("Could not resolve tiny URL to a page id");
      }
      return this.resolvePageRef(resolved);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new TimeoutError(this.timeoutMs, `Request timed out after ${this.timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async getPageSnapshot(pageId: string): Promise<PageSnapshot> {
    const page = await this.getPage(pageId, true);
    const version = Number(page?.version?.number);
    return {
      id: String(page?.id ?? pageId),
      title: typeof page?.title === "string" ? page.title : "",
      version: Number.isInteger(version) && version > 0 ? version : null,
      spaceKey: typeof page?.space?.key === "string" ? page.space.key : null,
      body: typeof page?.body?.storage?.value === "string" ? page.body.storage.value : "",
    };
  }

  async getPageBodyChunk(
    pageId: string,
    offset = 0,
    length = 50_000
  ): Promise<{
    pageId: string;
    title: string;
    version: number | null;
    spaceKey: string | null;
    offset: number;
    length: number;
    totalLength: number;
    totalLines: number;
    hasMore: boolean;
    chunk: string;
  }> {
    const snapshot = await this.getPageSnapshot(pageId);
    const safeOffset = Math.max(0, Math.trunc(offset));
    const safeLength =
      Number.isFinite(length) && length > 0 ? Math.min(Math.trunc(length), 100_000) : 50_000;
    const chunk = snapshot.body.slice(safeOffset, safeOffset + safeLength);
    return {
      pageId: snapshot.id,
      title: snapshot.title,
      version: snapshot.version,
      spaceKey: snapshot.spaceKey,
      offset: safeOffset,
      length: chunk.length,
      totalLength: snapshot.body.length,
      totalLines: countLines(snapshot.body),
      hasMore: safeOffset + safeLength < snapshot.body.length,
      chunk,
    };
  }

  async getPageAttachments(pageId: string, limit = MAX_LIMIT): Promise<ListResult<JsonRecord>> {
    return this.list(
      `/rest/api/content/${encodeURIComponent(pageId)}/child/attachment?limit=${clampLimit(limit)}&expand=version,metadata`
    );
  }

  async getCommentAttachments(
    commentId: string,
    limit = MAX_LIMIT
  ): Promise<ListResult<JsonRecord>> {
    return this.list(
      `/rest/api/content/${encodeURIComponent(commentId)}/child/attachment?limit=${clampLimit(limit)}&expand=version,metadata`
    );
  }

  async getPageComments(pageId: string, limit = MAX_LIMIT): Promise<ListResult<JsonRecord>> {
    return this.list(
      `/rest/api/content/${encodeURIComponent(pageId)}/child/comment?limit=${clampLimit(limit)}&expand=body.storage,version,history`
    );
  }

  async searchContent(cql: string, limit = 25): Promise<ListResult<JsonRecord>> {
    return this.list(
      `/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=${clampLimit(limit)}&expand=space,version`
    );
  }

  private async list(endpoint: string): Promise<ListResult<JsonRecord>> {
    const response = await this.request<{
      results?: JsonRecord[];
      _links?: { next?: string };
    }>(endpoint);
    return {
      items: response.results ?? [],
      hasMore: typeof response._links?.next === "string" && response._links.next.length > 0,
    };
  }

  async getContentSpace(contentId: string): Promise<string | null> {
    const base = `/rest/api/content/${encodeURIComponent(contentId)}`;
    let content: JsonRecord;
    try {
      content = await this.request<JsonRecord>(`${base}?expand=space,container.space`);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 400) throw err;
      content = await this.request<JsonRecord>(`${base}?expand=container.space`);
    }
    const direct = content?.space?.key;
    if (typeof direct === "string" && direct) return direct;
    const containerSpace = content?.container?.space?.key;
    if (typeof containerSpace === "string" && containerSpace) return containerSpace;
    const containerId = content?.container?.id;
    if (containerId) {
      const container = await this.request<JsonRecord>(
        `/rest/api/content/${encodeURIComponent(String(containerId))}?expand=space`
      );
      const key = container?.space?.key;
      if (typeof key === "string" && key) return key;
    }
    return null;
  }

  async getAttachment(attachmentId: string): Promise<JsonRecord> {
    return this.request(
      `/rest/api/content/${encodeURIComponent(attachmentId)}?expand=version,metadata,container.space`
    );
  }

  async downloadBuffer(content: JsonRecord, maxBytes: number): Promise<Buffer> {
    const download = content?._links?.download;
    if (typeof download !== "string" || !download) {
      throw new Error("Attachment metadata is missing _links.download");
    }
    const url = this.resolveLink(content, download);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          headers: this.getAuthHeaders(),
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new TimeoutError(this.timeoutMs, `Download timed out after ${this.timeoutMs}ms`);
        }
        throw err;
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new HttpError(response.status, this.sanitizeErrorMessage(response, text));
      }

      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new Error(
          `Attachment is ${declared} bytes, exceeding download.maxBytes (${maxBytes})`
        );
      }

      const body = response.body as ReadableStream<Uint8Array> | null;
      if (!body) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > maxBytes) {
          throw new Error(`Attachment is ${buffer.length} bytes, exceeding download.maxBytes (${maxBytes})`);
        }
        return buffer;
      }

      const reader = body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Attachment exceeds download.maxBytes (${maxBytes})`);
          }
          chunks.push(Buffer.from(value));
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new TimeoutError(this.timeoutMs, `Download timed out after ${this.timeoutMs}ms`);
        }
        throw err;
      }
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timer);
    }
  }

  async getCurrentUser(): Promise<JsonRecord> {
    return this.request("/rest/api/user/current");
  }

  async getSpace(spaceKey: string): Promise<JsonRecord> {
    return this.request(`/rest/api/space/${encodeURIComponent(spaceKey)}`);
  }

  private sanitizeErrorMessage(response: Response, responseText: string): string {
    const truncated =
      responseText.length > 500 ? `${responseText.slice(0, 500)}... [truncated]` : responseText;
    const cleaned = truncated.replace(/[<>]/g, "").trim();
    return `Confluence API error (${response.status} ${response.statusText}): ${cleaned || "No details available"}`;
  }
}

export function clampLimit(limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 25;
  return Math.min(Math.trunc(limit), MAX_LIMIT);
}

function countLines(value: string): number {
  if (!value) return 0;
  return value.split("\n").length;
}
