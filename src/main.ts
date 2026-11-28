import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { writeAuditLog, type AuditEntry } from "./audit";
import { runAttachmentsCommand } from "./commands/attachments";
import { runBodyCommand } from "./commands/body";
import { runCommentsCommand } from "./commands/comments";
import { runConfigCommand } from "./commands/config";
import { runDoctorCommand } from "./commands/doctor";
import { runDownloadCommand } from "./commands/download";
import { runPageCommand } from "./commands/page";
import { runSearchCommand } from "./commands/search";
import type { CommandContext, CommandResult } from "./commands/types";
import {
  loadConfig,
  OUTPUT_FORMATS,
  type ConfigOverrides,
  type OutputFormat,
  type ResolvedConfig,
} from "./config/config";
import { ConfluenceClient } from "./confluence/client";
import {
  ConfigError,
  describeError,
  GuardRejectError,
  HttpError,
  TimeoutError,
  UsageError,
  type ErrorCode,
} from "./errors";
import { resolveFormat, type ResolvedFormat, type SuccessEnvelope } from "./output/envelope";
import { renderSuccess } from "./output/format";
import { VERSION } from "./version";

const COMMANDS = new Set([
  "page",
  "body",
  "attachments",
  "comments",
  "comment-attachments",
  "download",
  "search",
  "doctor",
  "config",
]);

interface CliValues {
  config?: string;
  format?: string;
  timeout?: string;
  limit?: string;
  offset?: string;
  length?: string;
  out?: string;
  force?: boolean;
  body?: boolean;
  text?: string;
  space?: string;
  "audit-log"?: string;
  verbose?: boolean;
  help?: boolean;
  version?: boolean;
}

export interface CliDeps {
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  stdin?: NodeJS.ReadableStream;
  stdoutIsTTY?: boolean;
  stdinIsTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  clientFactory?: (config: ResolvedConfig) => ConfluenceClient;
}

export async function runCli(argv: string[], deps: CliDeps = {}): Promise<number> {
  const started = Date.now();
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const stdoutIsTTY = deps.stdoutIsTTY ?? Boolean(process.stdout.isTTY);

  let values: CliValues = {};
  let command = "cfb";
  let config: ResolvedConfig | undefined;
  let format: ResolvedFormat = stdoutIsTTY ? "table" : "json";
  let target: string | undefined;

  try {
    const parsed = parseCliArgs(argv);
    values = parsed.values;
    const positionals = parsed.positionals;

    if (values.format !== undefined && !isOutputFormat(values.format)) {
      throw new UsageError(`--format must be one of: ${OUTPUT_FORMATS.join(", ")}`);
    }
    format = resolveFormat(
      (values.format as OutputFormat | undefined) ?? envFormat(env) ?? "auto",
      stdoutIsTTY
    );

    if (values.version) {
      stdout.write(`cfb ${VERSION}\n`);
      return 0;
    }

    const requestedCommand = positionals[0];
    if (!requestedCommand || values.help || requestedCommand === "help") {
      stdout.write(`${HELP}\n`);
      return 0;
    }

    command = requestedCommand;
    if (!COMMANDS.has(command)) {
      throw new UsageError(`Unknown command "${command}"`);
    }

    const args = positionals.slice(1);
    validateCommandOptions(command, args, values);

    if (!deps.env) {
      loadDotEnv(cwd);
    }

    if (command === "config") {
      const options = {
        args,
        configPath: values.config,
        env,
        cwd,
        homeDir: deps.homeDir,
        platform: deps.platform,
      };
      const result = runConfigCommand(options);
      const durationMs = Date.now() - started;

      if (format === "json") {
        stdout.write(`${JSON.stringify({ ...result.data, durationMs }, null, 2)}\n`);
      } else {
        stdout.write(`${result.message}\n`);
      }
      return 0;
    }

    let limit = positiveInteger(values.limit, "--limit");
    if (limit !== undefined && limit > 100) {
      stderr.write("warning: --limit is capped at 100\n");
      limit = 100;
    }
    const offset = nonNegativeInteger(values.offset, "--offset");
    const length = positiveInteger(values.length, "--length");
    const timeout = positiveInteger(values.timeout, "--timeout");

    const overrides: ConfigOverrides = {
      configPath: values.config,
      timeout,
      format: values.format as OutputFormat | undefined,
      auditLog: values["audit-log"],
    };

    config = loadConfig(overrides, {
      env,
      cwd,
      homeDir: deps.homeDir,
      platform: deps.platform,
    });
    format = resolveFormat(config.output.format, stdoutIsTTY);

    const factory =
      deps.clientFactory ?? ((cfg: ResolvedConfig) => defaultClientFactory(cfg, deps.fetchImpl));
    const client = factory(config);
    const ctx: CommandContext = { config, client };

    target = args[0] ?? values.text ?? values.space;
    const result = await executeCommand(ctx, command, args, values, {
      limit,
      offset,
      length,
      cwd,
    });
    target = result.target;

    for (const warning of result.warnings ?? []) {
      stderr.write(`warning: ${warning}\n`);
    }

    const durationMs = Date.now() - started;
    const envelope: SuccessEnvelope = {
      ok: true,
      command,
      target: result.target,
      space: result.space,
      columns: result.columns,
      rows: result.rows,
      rowCount: result.rowCount,
      healthy: result.healthy,
      warnings: result.warnings && result.warnings.length > 0 ? result.warnings : undefined,
      durationMs,
    };

    if (result.raw !== undefined && format === "table") {
      if (result.raw.length > 0) stdout.write(result.raw.endsWith("\n") ? result.raw : `${result.raw}\n`);
    } else {
      const text = renderSuccess(envelope, format, {
        maxColWidth: config.output.maxColWidth,
      });
      if (text.length > 0) stdout.write(`${text}\n`);
    }

    await maybeAudit(
      config,
      {
        ts: new Date().toISOString(),
        command,
        target: result.target,
        ok: true,
        rowCount: result.rowCount,
        durationMs,
      },
      stderr
    );

    return result.exitCode ?? 0;
  } catch (err) {
    const durationMs = Date.now() - started;
    const code = errorCodeFor(err);
    const reason = describeError(err);

    if (config) {
      await maybeAudit(
        config,
        {
          ts: new Date().toISOString(),
          command,
          target,
          ok: false,
          code,
          reason: reason.slice(0, 500),
          durationMs,
        },
        stderr
      );
    }

    if (format === "json") {
      stdout.write(`${JSON.stringify({ ok: false, command, code, reason, durationMs }, null, 2)}\n`);
    } else {
      stderr.write(`cfb: ${reason}\n`);
      if (err instanceof UsageError) {
        stderr.write("Run 'cfb --help' for usage.\n");
      }
    }

    if (values.verbose && err instanceof Error && err.stack) {
      stderr.write(`${err.stack}\n`);
    }

    return exitCodeFor(err);
  }
}

function parseCliArgs(argv: string[]): { values: CliValues; positionals: string[] } {
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: "string", short: "c" },
        format: { type: "string" },
        timeout: { type: "string" },
        limit: { type: "string" },
        offset: { type: "string" },
        length: { type: "string" },
        out: { type: "string" },
        force: { type: "boolean" },
        body: { type: "boolean" },
        text: { type: "string" },
        space: { type: "string" },
        "audit-log": { type: "string" },
        verbose: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "V" },
      },
    });

    return { values: parsed.values as CliValues, positionals: parsed.positionals };
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
}

function validateCommandOptions(
  command: string,
  args: string[],
  values: CliValues
): void {
  if (command === "config") {
    const invalid = [
      values.limit !== undefined ? "--limit" : null,
      values.timeout !== undefined ? "--timeout" : null,
      values.offset !== undefined ? "--offset" : null,
      values.length !== undefined ? "--length" : null,
      values.out !== undefined ? "--out" : null,
      values.force ? "--force" : null,
      values.body ? "--body" : null,
      values.text !== undefined ? "--text" : null,
      values.space !== undefined ? "--space" : null,
      values["audit-log"] !== undefined ? "--audit-log" : null,
    ].filter((item): item is string => item !== null);
    if (invalid.length > 0) {
      throw new UsageError(`${invalid.join("/")} are not valid for ${command}`);
    }
    if (args.length === 0) {
      throw new UsageError("Usage: cfb config <path|remove-space> ...");
    }
    return;
  }

  const allowed = allowedFlags(command);
  const flagNames: Array<[keyof CliValues, string]> = [
    ["config", "--config"],
    ["format", "--format"],
    ["timeout", "--timeout"],
    ["limit", "--limit"],
    ["offset", "--offset"],
    ["length", "--length"],
    ["out", "--out"],
    ["force", "--force"],
    ["body", "--body"],
    ["text", "--text"],
    ["space", "--space"],
    ["audit-log", "--audit-log"],
    ["verbose", "--verbose"],
  ];

  for (const [key, label] of flagNames) {
    const value = values[key];
    const present = value !== undefined && value !== false;
    if (present && !allowed.has(label)) {
      throw new UsageError(`${label} is not valid for ${command}`);
    }
  }

  if (command === "doctor") {
    if (args.length > 0) {
      throw new UsageError(`Unexpected arguments: ${args.join(" ")}`);
    }
    return;
  }

  if (command === "search") {
    if (args.length > 1) {
      throw new UsageError(`Unexpected arguments: ${args.slice(1).join(" ")}`);
    }
    if (args.length === 1 && values.text !== undefined) {
      throw new UsageError("Use either a CQL argument or --text, not both");
    }
    if (values.text !== undefined && values.text.trim() === "") {
      throw new UsageError("--text must not be empty");
    }
    if (args.length === 0 && values.text === undefined) {
      throw new UsageError("Missing query. Pass CQL as an argument or use --text.");
    }
    return;
  }

  if (args.length !== 1) {
    throw new UsageError(`Usage: cfb ${command} <id|url>`);
  }
}

function allowedFlags(command: string): Set<string> {
  const common = ["--config", "--format", "--timeout", "--audit-log", "--verbose"];
  switch (command) {
    case "page":
      return new Set([...common, "--body"]);
    case "body":
      return new Set([...common, "--offset", "--length"]);
    case "attachments":
    case "comments":
    case "comment-attachments":
      return new Set([...common, "--limit"]);
    case "download":
      return new Set([...common, "--out", "--force"]);
    case "search":
      return new Set([...common, "--limit", "--text", "--space"]);
    case "doctor":
      return new Set(common);
    default:
      return new Set(common);
  }
}

interface ExecuteOptions {
  limit?: number;
  offset?: number;
  length?: number;
  cwd: string;
}

async function executeCommand(
  ctx: CommandContext,
  command: string,
  args: string[],
  values: CliValues,
  options: ExecuteOptions
): Promise<CommandResult> {
  switch (command) {
    case "page":
      return runPageCommand(ctx, {
        input: args[0],
        includeBody: Boolean(values.body),
      });
    case "body":
      return runBodyCommand(ctx, {
        pageId: args[0],
        offset: options.offset ?? 0,
        length: options.length ?? 50_000,
      });
    case "attachments":
      return runAttachmentsCommand(ctx, {
        contentId: args[0],
        limit: options.limit ?? 100,
        kind: "page",
      });
    case "comment-attachments":
      return runAttachmentsCommand(ctx, {
        contentId: args[0],
        limit: options.limit ?? 100,
        kind: "comment",
      });
    case "comments":
      return runCommentsCommand(ctx, {
        pageId: args[0],
        limit: options.limit ?? 100,
      });
    case "download":
      return runDownloadCommand(ctx, {
        attachmentId: args[0],
        out: values.out,
        force: Boolean(values.force),
        cwd: options.cwd,
      });
    case "search":
      return runSearchCommand(ctx, {
        cql: values.text === undefined ? args[0] : undefined,
        text: values.text,
        space: values.space,
        limit: options.limit ?? 25,
      });
    case "doctor":
      return runDoctorCommand(ctx);
    default:
      throw new UsageError(`Unknown command "${command}"`);
  }
}

function defaultClientFactory(
  config: ResolvedConfig,
  fetchImpl?: typeof fetch
): ConfluenceClient {
  const server = config.server;
  return new ConfluenceClient({
    baseUrl: server.baseUrl,
    username: server.username,
    password: server.password,
    pat: server.pat,
    isCloud: server.isCloud,
    timeoutMs: server.timeoutMs,
    fetchImpl,
  });
}

function loadDotEnv(cwd: string): void {
  const envPath = path.join(cwd, ".env");
  if (!fs.existsSync(envPath)) return;

  try {
    process.loadEnvFile(envPath);
  } catch (err) {
    throw new ConfigError(
      `Failed to load ${envPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function envFormat(env: NodeJS.ProcessEnv): OutputFormat | undefined {
  const value = env.CFB_FORMAT;
  return value && isOutputFormat(value) ? value : undefined;
}

function isOutputFormat(value: string): value is OutputFormat {
  return (OUTPUT_FORMATS as readonly string[]).includes(value);
}

function positiveInteger(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) <= 0) {
    throw new UsageError(`${flag} must be a positive integer`);
  }
  return Number(value);
}

function nonNegativeInteger(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new UsageError(`${flag} must be a non-negative integer`);
  }
  return Number(value);
}

async function maybeAudit(
  config: ResolvedConfig,
  entry: AuditEntry,
  stderr: NodeJS.WritableStream
): Promise<void> {
  if (!config.audit.enabled || !config.audit.path) return;
  const warning = await writeAuditLog(config.audit.path, entry);
  if (warning) stderr.write(`warning: ${warning}\n`);
}

function exitCodeFor(err: unknown): number {
  if (err instanceof GuardRejectError) return 3;
  if (err instanceof TimeoutError) return 4;
  if (err instanceof ConfigError || err instanceof UsageError) return 2;
  return 1;
}

function errorCodeFor(err: unknown): ErrorCode {
  if (err instanceof GuardRejectError) return "REJECTED";
  if (err instanceof TimeoutError) return "TIMEOUT";
  if (err instanceof ConfigError) return "CONFIG";
  if (err instanceof UsageError) return "USAGE";
  if (err instanceof HttpError) return "HTTP";

  if (err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string") {
    const code = (err as { code: string }).code;
    if (/^(ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR)/.test(code)) {
      return "CONNECTION";
    }
  }
  if (err instanceof Error && /fetch failed|network|socket/i.test(err.message)) {
    return "CONNECTION";
  }

  return "UNKNOWN";
}

const HELP = `cfb — read-only Confluence CLI for humans and AI agents

Usage:
  cfb <command> [arguments] [options]

Commands:
  page <id|url>            Get a page by id or Confluence URL
  body <pageId>            Read a page body in chunks
  attachments <pageId>     List attachments on a page
  comments <pageId>        List comments on a page
  comment-attachments <id> List attachments on a comment
  download <attachmentId>  Download attachment content to disk
  search <cql>             Search content with CQL (or use --text)
  doctor                   Check config, auth, connectivity and spaces
  config <action>          Manage cfb.config.json

Config actions:
  cfb config path
  cfb config remove-space <space>

Page arguments:
  Numeric id, ?pageId=ID, /spaces/SPACE/pages/ID/, /display/SPACE/Title,
  or /x/ID tiny URLs.

Options:
  -c, --config <path>     Config file
      --format <fmt>      auto|table|json|csv|tsv (default: auto)
      --timeout <ms>      Request timeout override
      --limit <n>         Max results for attachments/comments/search (max 100)
      --offset <n>        Body chunk start offset (body)
      --length <n>        Body chunk length, max 100000 (body)
      --body              Include body storage XHTML in page output
      --text <query>      Text search (search)
      --space <key>       Restrict search to a space (search)
      --out <path>        Output file or directory (download)
      --force             Overwrite an explicit --out file (download)
      --audit-log <path>  Append a JSONL audit record
  -v, --verbose           Print stack traces
  -h, --help              Show this help
  -V, --version           Show version

Exit codes:
  0 ok | 1 HTTP/network | 2 usage/config | 3 blocked by allow-list | 4 timeout | 130 interrupted

Config discovery:
  --config > $CFB_CONFIG > ./cfb.config.json > user config
  User config: %APPDATA%\\cfb\\config.json (Windows) or ~/.config/cfb/config.json

Environment:
  CFB_BASE_URL, CFB_USERNAME, CFB_PASSWORD, CFB_PAT
  CFB_ALLOW_INSECURE_HTTP, CFB_IS_CLOUD, CFB_ALLOWED_SPACES
  CFB_TIMEOUT_MS, CFB_FORMAT, CFB_DOWNLOAD_DIR, CFB_MAX_ATTACHMENT_BYTES
  .env in the current directory is loaded automatically

Examples:
  cfb doctor
  cfb page 123456
  cfb page "http://confluence.example.com/display/DEV/Release+Notes" --body
  cfb body 123456 --offset 0 --length 20000
  cfb attachments 123456
  cfb download att123456 --out ./downloads
  cfb search 'type=page AND space=DEV' --limit 10
  cfb search --text "deployment checklist" --space DEV
  cfb doctor --format json`;

export { HELP };
