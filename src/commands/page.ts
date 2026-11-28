import { assertSpaceAllowed } from "../config/config";
import { parsePageRef } from "../confluence/urls";
import { pageRow } from "./mappers";
import type { CommandContext, CommandResult } from "./types";

export interface PageOptions {
  input: string;
  includeBody: boolean;
}

export async function runPageCommand(
  ctx: CommandContext,
  options: PageOptions
): Promise<CommandResult> {
  const ref = parsePageRef(options.input);
  const page = await ctx.client.resolvePageRef(ref);
  if (!page) {
    throw new Error(`Page not found: ${options.input}`);
  }

  const spaceKey = typeof page?.space?.key === "string" ? page.space.key : null;
  assertSpaceAllowed(ctx.config.server, spaceKey);

  const row = pageRow(page, options.includeBody);
  row.url = ctx.client.webUrl(page);

  const columns = [
    { name: "id", type: "STRING" },
    { name: "title", type: "STRING" },
    { name: "type", type: "STRING" },
    { name: "space", type: "STRING" },
    { name: "version", type: "NUMBER" },
    { name: "updated", type: "STRING" },
    { name: "bodyLength", type: "NUMBER" },
    { name: "url", type: "STRING" },
    ...(options.includeBody ? [{ name: "body", type: "STRING" }] : []),
  ];

  return {
    target: options.input,
    space: spaceKey,
    columns,
    rows: [row],
    rowCount: 1,
  };
}
