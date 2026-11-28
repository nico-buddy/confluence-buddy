import { UsageError } from "../errors";

export type PageRef =
  | { kind: "id"; id: string }
  | { kind: "title"; spaceKey: string; title: string }
  | { kind: "url"; url: string };

/**
 * Accepts a numeric page id, a Confluence URL, or a /display/SPACE/Title path.
 * Tiny URLs (/x/...) are returned as urls for the client to resolve.
 */
export function parsePageRef(input: string): PageRef {
  const value = input.trim();
  if (!value) {
    throw new UsageError("Page id or URL is empty");
  }

  if (/^\d+$/.test(value)) {
    return { kind: "id", id: value };
  }

  const pageIdMatch = value.match(/[?&]pageId=(\d+)/);
  if (pageIdMatch) {
    return { kind: "id", id: pageIdMatch[1] };
  }

  const cloudMatch = value.match(/\/(?:wiki\/)?spaces\/[^/]+\/pages\/(\d+)/);
  if (cloudMatch) {
    return { kind: "id", id: cloudMatch[1] };
  }

  const plainPagesMatch = value.match(/\/pages\/(\d+)(?:[/?#]|$)/);
  if (plainPagesMatch) {
    return { kind: "id", id: plainPagesMatch[1] };
  }

  const displayMatch = value.match(/\/display\/([^/?#]+)\/([^?#]+)/);
  if (displayMatch) {
    return {
      kind: "title",
      spaceKey: safeDecode(displayMatch[1]),
      title: safeDecode(displayMatch[2].replace(/\+/g, " ")),
    };
  }

  if (/\/(?:wiki\/)?x\/[A-Za-z0-9_-]+\s*$/.test(value)) {
    if (!/^https?:\/\//i.test(value)) {
      throw new UsageError(
        "Tiny URLs must be absolute (for example https://confluence.example.com/x/AbCdEf)"
      );
    }
    return { kind: "url", url: value };
  }

  if (/^https?:\/\//i.test(value)) {
    throw new UsageError(
      "Unsupported Confluence URL format. Supported: ?pageId=ID, /spaces/SPACE/pages/ID/, " +
        "/display/SPACE/Title, /x/ID (tiny URL)"
    );
  }

  throw new UsageError(
    `"${value}" is not a page id or a supported Confluence URL. Pass a numeric page id or a page URL.`
  );
}

export function buildTextCql(text: string, spaceKey?: string | null): string {
  let cql = `type=page AND text~"${escapeCqlString(text)}"`;
  if (spaceKey) {
    cql += ` AND space="${escapeCqlString(spaceKey)}"`;
  }
  return cql;
}

export function escapeCqlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function ensureSameOrigin(candidate: string, baseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(candidate, baseUrl);
  } catch {
    throw new UsageError(`Not a valid URL: ${candidate}`);
  }
  const base = new URL(baseUrl);
  if (parsed.origin !== base.origin) {
    throw new UsageError(
      `Refusing to send credentials to a different origin: ${parsed.origin} (base: ${base.origin})`
    );
  }
  return parsed;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
