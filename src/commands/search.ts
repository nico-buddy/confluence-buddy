import { assertSpaceAllowed } from "../config/config";
import { buildTextCql, escapeCqlString } from "../confluence/urls";
import { contentRow } from "./mappers";
import type { CommandContext, CommandResult } from "./types";

export interface SearchOptions {
  cql?: string;
  text?: string;
  space?: string;
  limit: number;
}

export async function runSearchCommand(
  ctx: CommandContext,
  options: SearchOptions
): Promise<CommandResult> {
  const server = ctx.config.server;

  if (options.space) {
    assertSpaceAllowed(server, options.space);
  }

  let cql: string;
  if (options.text !== undefined) {
    cql = buildTextCql(options.text, options.space);
  } else {
    cql = options.cql!;
    if (options.space) {
      cql = `(${cql}) AND space="${escapeCqlString(options.space)}"`;
    }
  }

  const result = await ctx.client.searchContent(cql, options.limit);

  const warnings: string[] = result.hasMore
    ? [`More results exist beyond the first ${result.items.length}; increase --limit (max 100).`]
    : [];
  let rows = result.items.map((content) => contentRow(content, ctx.client.webUrl(content)));

  if (server.allowedSpaces !== "*") {
    const allowed = server.allowedSpaces;
    const before = rows.length;
    rows = rows.filter((row) => allowed.includes(String(row.space)));
    const removed = before - rows.length;
    if (removed > 0) {
      warnings.push(
        `Filtered out ${removed} result(s) from spaces outside the allow-list (${allowed.join(", ") || "(none)"})`
      );
    }
  }

  return {
    target: cql,
    space: options.space ?? null,
    columns: [
      { name: "id", type: "STRING" },
      { name: "type", type: "STRING" },
      { name: "title", type: "STRING" },
      { name: "space", type: "STRING" },
      { name: "version", type: "NUMBER" },
      { name: "updated", type: "STRING" },
      { name: "url", type: "STRING" },
    ],
    rows,
    rowCount: rows.length,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
