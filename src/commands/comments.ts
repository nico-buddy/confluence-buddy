import { assertSpaceAllowed } from "../config/config";
import { commentRow } from "./mappers";
import type { CommandContext, CommandResult } from "./types";

export interface CommentsOptions {
  pageId: string;
  limit: number;
}

export async function runCommentsCommand(
  ctx: CommandContext,
  options: CommentsOptions
): Promise<CommandResult> {
  const spaceKey = await ctx.client.getContentSpace(options.pageId);
  assertSpaceAllowed(ctx.config.server, spaceKey);

  const result = await ctx.client.getPageComments(options.pageId, options.limit);
  const rows = result.items.map((comment) => commentRow(comment));
  const warnings = result.hasMore
    ? [
        `More comments exist beyond the first ${rows.length}; increase --limit (max 100) or narrow the request.`,
      ]
    : undefined;

  return {
    target: options.pageId,
    space: spaceKey,
    columns: [
      { name: "id", type: "STRING" },
      { name: "author", type: "STRING" },
      { name: "created", type: "STRING" },
      { name: "body", type: "STRING" },
    ],
    rows,
    rowCount: rows.length,
    warnings,
  };
}
