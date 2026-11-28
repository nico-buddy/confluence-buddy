import type { JsonRecord } from "../confluence/client";

export function pageRow(content: JsonRecord, includeBody: boolean): Record<string, unknown> {
  const body = typeof content?.body?.storage?.value === "string" ? content.body.storage.value : "";
  const row: Record<string, unknown> = {
    id: String(content?.id ?? ""),
    title: String(content?.title ?? ""),
    type: String(content?.type ?? ""),
    space: String(content?.space?.key ?? ""),
    version: content?.version?.number ?? null,
    updated: String(content?.version?.when ?? ""),
    bodyLength: body.length,
    url: null,
  };
  if (includeBody) row.body = body;
  return row;
}

export function attachmentRow(content: JsonRecord, pageUrl?: string | null): Record<string, unknown> {
  return {
    id: String(content?.id ?? ""),
    title: String(content?.title ?? ""),
    mediaType: String(content?.metadata?.mediaType ?? content?.extensions?.mediaType ?? ""),
    bytes: content?.extensions?.fileSize ?? null,
    version: content?.version?.number ?? null,
    updated: String(content?.version?.when ?? ""),
    author: String(content?.version?.by?.displayName ?? ""),
    pageUrl: pageUrl ?? null,
  };
}

export function commentRow(content: JsonRecord): Record<string, unknown> {
  return {
    id: String(content?.id ?? ""),
    author: String(
      content?.history?.createdBy?.displayName ??
        content?.version?.by?.displayName ??
        ""
    ),
    created: String(content?.history?.createdDate ?? content?.version?.when ?? ""),
    body: typeof content?.body?.storage?.value === "string" ? content.body.storage.value : "",
  };
}

export function contentRow(content: JsonRecord, webUrl: string | null): Record<string, unknown> {
  return {
    id: String(content?.id ?? ""),
    type: String(content?.type ?? ""),
    title: String(content?.title ?? ""),
    space: String(content?.space?.key ?? ""),
    version: content?.version?.number ?? null,
    updated: String(content?.version?.when ?? ""),
    url: webUrl,
  };
}
