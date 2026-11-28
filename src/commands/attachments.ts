import { assertSpaceAllowed } from "../config/config";
import { attachmentRow } from "./mappers";
import type { CommandContext, CommandResult } from "./types";

export interface AttachmentsOptions {
  contentId: string;
  limit: number;
  kind: "page" | "comment";
}

export async function runAttachmentsCommand(
  ctx: CommandContext,
  options: AttachmentsOptions
): Promise<CommandResult> {
  const spaceKey = await ctx.client.getContentSpace(options.contentId);
  assertSpaceAllowed(ctx.config.server, spaceKey);

  const result =
    options.kind === "page"
      ? await ctx.client.getPageAttachments(options.contentId, options.limit)
      : await ctx.client.getCommentAttachments(options.contentId, options.limit);

  const rows = result.items.map((content) => attachmentRow(content));
  const warnings = result.hasMore
    ? [
        `More attachments exist beyond the first ${rows.length}; increase --limit (max 100) or narrow the request.`,
      ]
    : undefined;

  return {
    target: options.contentId,
    space: spaceKey,
    columns: [
      { name: "id", type: "STRING" },
      { name: "title", type: "STRING" },
      { name: "mediaType", type: "STRING" },
      { name: "bytes", type: "NUMBER" },
      { name: "version", type: "NUMBER" },
      { name: "updated", type: "STRING" },
      { name: "author", type: "STRING" },
    ],
    rows,
    rowCount: rows.length,
    warnings,
  };
}
