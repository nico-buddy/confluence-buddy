import fs from "node:fs";
import path from "node:path";
import { assertSpaceAllowed } from "../config/config";
import { ConfigError, UsageError } from "../errors";
import type { CommandContext, CommandResult } from "./types";

export interface DownloadOptions {
  attachmentId: string;
  out?: string;
  force: boolean;
  cwd: string;
}

export async function runDownloadCommand(
  ctx: CommandContext,
  options: DownloadOptions
): Promise<CommandResult> {
  const meta = await ctx.client.getAttachment(options.attachmentId);

  const spaceKey =
    meta?.space?.key ??
    meta?.container?.space?.key ??
    (meta?.container?.id ? await ctx.client.getContentSpace(String(meta.container.id)) : null);
  assertSpaceAllowed(ctx.config.server, spaceKey);

  const title = String(meta?.title ?? options.attachmentId);
  const mediaType = String(meta?.metadata?.mediaType ?? "application/octet-stream");

  const target = resolveTarget(ctx, options, sanitizeFilename(title));
  if (target.explicit && fs.existsSync(target.filePath) && !options.force) {
    throw new UsageError(`File already exists: ${target.filePath}. Use --force to overwrite.`);
  }

  const buffer = await ctx.client.downloadBuffer(meta, ctx.config.download.maxBytes);
  const savedTo = writeAttachment(target, buffer, options.force);

  const downloadLink = meta?._links?.download;
  const sourceUrl =
    typeof downloadLink === "string" ? ctx.client.resolveLink(meta, downloadLink) : null;

  const row = {
    attachmentId: options.attachmentId,
    title,
    mediaType,
    sizeBytes: buffer.length,
    savedTo,
    sourceUrl,
  };

  return {
    target: options.attachmentId,
    space: spaceKey,
    columns: [
      { name: "attachmentId", type: "STRING" },
      { name: "title", type: "STRING" },
      { name: "mediaType", type: "STRING" },
      { name: "sizeBytes", type: "NUMBER" },
      { name: "savedTo", type: "STRING" },
      { name: "sourceUrl", type: "STRING" },
    ],
    rows: [row],
    rowCount: 1,
  };
}

interface Target {
  filePath: string;
  explicit: boolean;
}

function resolveTarget(
  ctx: CommandContext,
  options: DownloadOptions,
  filename: string
): Target {
  if (options.out) {
    const resolved = path.resolve(options.cwd, options.out);
    const looksLikeDir = /[\\/]$/.test(options.out);
    if (looksLikeDir || (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory())) {
      return { filePath: path.join(resolved, filename), explicit: false };
    }
    return { filePath: resolved, explicit: true };
  }
  return { filePath: path.join(ctx.config.download.dir, filename), explicit: false };
}

function writeAttachment(target: Target, buffer: Buffer, force: boolean): string {
  fs.mkdirSync(path.dirname(target.filePath), { recursive: true });

  let filePath = target.filePath;
  if (fs.existsSync(filePath)) {
    if (target.explicit && !force) {
      throw new UsageError(`File already exists: ${filePath}. Use --force to overwrite.`);
    }
    if (!force) {
      const ext = path.extname(filePath);
      const stem = path.basename(filePath, ext);
      filePath = path.join(path.dirname(filePath), `${stem}-${Date.now()}${ext}`);
    }
  }

  try {
    fs.writeFileSync(filePath, buffer);
  } catch (err) {
    throw new ConfigError(
      `Failed to write ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return filePath;
}

export function sanitizeFilename(name: string): string {
  const cleaned = String(name || "attachment")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/^\.+$/, "_")
    .slice(0, 200);
  return cleaned || "attachment";
}
