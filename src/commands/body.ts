import { assertSpaceAllowed } from "../config/config";
import { pageRow } from "./mappers";
import type { CommandContext, CommandResult } from "./types";

export interface BodyOptions {
  pageId: string;
  offset: number;
  length: number;
}

export async function runBodyCommand(
  ctx: CommandContext,
  options: BodyOptions
): Promise<CommandResult> {
  const chunk = await ctx.client.getPageBodyChunk(options.pageId, options.offset, options.length);
  assertSpaceAllowed(ctx.config.server, chunk.spaceKey);

  const row = {
    pageId: chunk.pageId,
    title: chunk.title,
    version: chunk.version,
    offset: chunk.offset,
    length: chunk.length,
    totalLength: chunk.totalLength,
    totalLines: chunk.totalLines,
    hasMore: chunk.hasMore,
    chunk: chunk.chunk,
  };

  return {
    target: options.pageId,
    space: chunk.spaceKey,
    columns: [
      { name: "pageId", type: "STRING" },
      { name: "title", type: "STRING" },
      { name: "version", type: "NUMBER" },
      { name: "offset", type: "NUMBER" },
      { name: "length", type: "NUMBER" },
      { name: "totalLength", type: "NUMBER" },
      { name: "totalLines", type: "NUMBER" },
      { name: "hasMore", type: "STRING" },
      { name: "chunk", type: "STRING" },
    ],
    rows: [row],
    rowCount: 1,
    raw: chunk.chunk,
  };
}
