import type { ResolvedConfig } from "../config/config";
import type { ConfluenceClient } from "../confluence/client";

export interface CommandContext {
  config: ResolvedConfig;
  client: ConfluenceClient;
}

export interface CommandResult {
  target?: string;
  space?: string | null;
  columns: { name: string; type: string }[];
  rows: Record<string, unknown>[];
  rowCount: number;
  warnings?: string[];
  healthy?: boolean;
  /** Raw text (page body chunk) rendered instead of a table. */
  raw?: string;
  exitCode?: number;
}
