import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { ConfigError, GuardRejectError } from "../errors";

export type OutputFormat = "auto" | "table" | "json" | "csv" | "tsv";

export const OUTPUT_FORMATS: readonly OutputFormat[] = ["auto", "table", "json", "csv", "tsv"];

export interface ColumnMeta {
  name: string;
  type: string;
}

export interface ServerSettings {
  baseUrl: string;
  username: string | null;
  password: string | null;
  pat: string | null;
  isCloud: boolean;
  allowInsecureHttp: boolean;
  allowedSpaces: string[] | "*";
  timeoutMs: number;
}

export interface OutputSettings {
  format: OutputFormat;
  maxColWidth: number;
}

export interface DownloadSettings {
  dir: string;
  maxBytes: number;
}

export interface AuditSettings {
  enabled: boolean;
  path: string | null;
}

export interface ResolvedConfig {
  server: ServerSettings;
  output: OutputSettings;
  download: DownloadSettings;
  audit: AuditSettings;
  configPath: string | null;
}

export interface ConfigOverrides {
  configPath?: string;
  timeout?: number;
  format?: OutputFormat;
  auditLog?: string;
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface ConfigPathOptions extends LoadConfigOptions {
  configPath?: string;
}

interface ConfigFile {
  baseUrl?: unknown;
  username?: unknown;
  password?: unknown;
  passwordEnv?: unknown;
  pat?: unknown;
  patEnv?: unknown;
  isCloud?: unknown;
  allowInsecureHttp?: unknown;
  spaces?: unknown;
  timeoutMs?: unknown;
  http?: unknown;
  output?: unknown;
  download?: unknown;
  audit?: unknown;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

export function loadConfig(
  overrides: ConfigOverrides = {},
  options: LoadConfigOptions = {}
): ResolvedConfig {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;

  const configPath = resolveConfigPath({
    configPath: overrides.configPath,
    env,
    cwd,
    homeDir,
    platform,
  });
  const file = configPath ? readConfigFile(configPath) : {};
  const configDir = configPath ? path.dirname(configPath) : cwd;

  const server = resolveServer(file, overrides, env, configDir);
  const output = resolveOutputSettings(file, env, overrides);
  const download = resolveDownloadSettings(file, env, configDir);
  const audit = resolveAuditSettings(file, env, overrides);

  return { server, output, download, audit, configPath };
}

export function assertSpaceAllowed(
  server: ServerSettings,
  spaceKey: string | null | undefined
): void {
  if (server.allowedSpaces === "*") return;
  const list = server.allowedSpaces.length > 0 ? server.allowedSpaces.join(", ") : "(none)";
  if (!spaceKey) {
    throw new GuardRejectError(
      `Cannot determine the space of this content. The allow-list (${list}) requires a known space.`
    );
  }
  if (!server.allowedSpaces.includes(spaceKey)) {
    throw new GuardRejectError(`Space "${spaceKey}" is not allowed. Allowed spaces: ${list}`);
  }
}

/** Locate the config file without requiring credentials. */
export function resolveConfigPath(options: ConfigPathOptions = {}): string | null {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;
  return discoverConfigPath(options.configPath, env, cwd, homeDir, platform);
}

function discoverConfigPath(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv,
  cwd: string,
  homeDir: string,
  platform: NodeJS.Platform
): string | null {
  if (explicit) {
    const resolved = path.resolve(cwd, explicit);
    if (!fs.existsSync(resolved)) {
      throw new ConfigError(`Config file not found: ${resolved}`);
    }
    return resolved;
  }

  if (env.CFB_CONFIG) {
    const resolved = path.resolve(cwd, env.CFB_CONFIG);
    if (!fs.existsSync(resolved)) {
      throw new ConfigError(`Config file from CFB_CONFIG not found: ${resolved}`);
    }
    return resolved;
  }

  const local = path.join(cwd, "cfb.config.json");
  if (fs.existsSync(local)) return local;

  const userConfig =
    platform === "win32"
      ? path.join(env.APPDATA ?? path.join(homeDir, "AppData", "Roaming"), "cfb", "config.json")
      : path.join(env.XDG_CONFIG_HOME ?? path.join(homeDir, ".config"), "cfb", "config.json");

  return fs.existsSync(userConfig) ? userConfig : null;
}

function readConfigFile(filePath: string): ConfigFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Failed to parse config file ${filePath}: ${message}`);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`Config file ${filePath} must contain a single JSON object`);
  }

  return parsed as ConfigFile;
}

function resolveServer(
  file: ConfigFile,
  overrides: ConfigOverrides,
  env: NodeJS.ProcessEnv,
  configDir: string
): ServerSettings {
  const baseUrl = envString(env, "CFB_BASE_URL") ?? asString(file.baseUrl, "baseUrl");
  if (!baseUrl) {
    throw new ConfigError(
      "Missing Confluence baseUrl. Set baseUrl in cfb.config.json or CFB_BASE_URL."
    );
  }
  validateBaseUrl(baseUrl);

  const username =
    envString(env, "CFB_USERNAME") ?? asString(file.username, "username") ?? null;

  const passwordEnv = asString(file.passwordEnv, "passwordEnv");
  const passwordFromEnv = passwordEnv
    ? env[passwordEnv] ?? readEnvFileValue(configDir, passwordEnv)
    : undefined;
  if (
    passwordEnv &&
    passwordFromEnv === undefined &&
    env.CFB_PASSWORD === undefined &&
    file.password === undefined
  ) {
    throw new ConfigError(
      `Environment variable ${passwordEnv} referenced by passwordEnv is not set`
    );
  }
  const password =
    passwordFromEnv ?? envString(env, "CFB_PASSWORD") ?? asString(file.password, "password") ?? null;

  const patEnv = asString(file.patEnv, "patEnv");
  const patFromEnv = patEnv ? env[patEnv] ?? readEnvFileValue(configDir, patEnv) : undefined;
  if (patEnv && patFromEnv === undefined && env.CFB_PAT === undefined && file.pat === undefined) {
    throw new ConfigError(`Environment variable ${patEnv} referenced by patEnv is not set`);
  }
  const pat =
    patFromEnv ?? envString(env, "CFB_PAT") ?? asString(file.pat, "pat") ?? null;

  const isCloud =
    envBoolean(env, "CFB_IS_CLOUD") ?? asBoolean(file.isCloud, "isCloud") ?? defaultIsCloud(baseUrl);

  const allowInsecureHttp =
    envBoolean(env, "CFB_ALLOW_INSECURE_HTTP") ??
    asBoolean(file.allowInsecureHttp, "allowInsecureHttp") ??
    false;

  if (new URL(baseUrl).protocol === "http:" && !allowInsecureHttp) {
    throw new ConfigError(
      "baseUrl uses http. Set allowInsecureHttp: true (or CFB_ALLOW_INSECURE_HTTP=true) to allow credential-bearing plaintext connections."
    );
  }

  if (!pat && !(username && password)) {
    throw new ConfigError(
      "Missing credentials. Set username + password/passwordEnv, or pat/patEnv."
    );
  }

  if (isCloud && pat && !username) {
    throw new ConfigError(
      "Cloud API tokens require username (the Atlassian account email) for Basic authentication."
    );
  }

  const allowedSpaces = resolveAllowedSpaces(file.spaces, envString(env, "CFB_ALLOWED_SPACES"));

  const timeoutMs = toInteger(
    overrides.timeout ??
      env.CFB_TIMEOUT_MS ??
      file.timeoutMs ??
      asObject(file.http, "http")?.timeoutMs ??
      DEFAULT_TIMEOUT_MS,
    "timeoutMs"
  );
  if (timeoutMs <= 0) {
    throw new ConfigError("timeoutMs must be > 0");
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    username,
    password,
    pat,
    isCloud,
    allowInsecureHttp,
    allowedSpaces,
    timeoutMs,
  };
}

function validateBaseUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(`baseUrl is not a valid URL: ${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ConfigError("baseUrl must use http or https");
  }
  if (parsed.username || parsed.password) {
    throw new ConfigError("baseUrl must not contain embedded credentials");
  }
}

function defaultIsCloud(baseUrl: string): boolean {
  const hostname = new URL(baseUrl).hostname.toLowerCase();
  return hostname === "atlassian.net" || hostname.endsWith(".atlassian.net");
}

function resolveAllowedSpaces(
  value: unknown,
  envValue: string | undefined
): string[] | "*" {
  if (envValue !== undefined) {
    const trimmed = envValue.trim();
    if (trimmed === "*") return "*";
    return trimmed
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  if (value === undefined) return "*";
  if (value === "*") return "*";
  if (Array.isArray(value)) {
    return value.map((item, index) => {
      if (typeof item !== "string" || item.trim() === "") {
        throw new ConfigError(`spaces[${index}] must be a non-empty string`);
      }
      return item.trim();
    });
  }
  throw new ConfigError(`spaces must be "*" or an array of strings`);
}

function resolveOutputSettings(
  file: ConfigFile,
  env: NodeJS.ProcessEnv,
  overrides: ConfigOverrides
): OutputSettings {
  const output = asObject(file.output, "output") ?? {};
  const rawFormat = overrides.format ?? env.CFB_FORMAT ?? output.format ?? "auto";

  if (typeof rawFormat !== "string" || !OUTPUT_FORMATS.includes(rawFormat as OutputFormat)) {
    throw new ConfigError(`output.format must be one of: ${OUTPUT_FORMATS.join(", ")}`);
  }

  const maxColWidth = toInteger(
    env.CFB_MAX_COL_WIDTH ?? output.maxColWidth ?? 60,
    "output.maxColWidth"
  );
  if (maxColWidth < 4) {
    throw new ConfigError("output.maxColWidth must be >= 4");
  }

  return { format: rawFormat as OutputFormat, maxColWidth };
}

function resolveDownloadSettings(
  file: ConfigFile,
  env: NodeJS.ProcessEnv,
  configDir: string
): DownloadSettings {
  const download = asObject(file.download, "download") ?? {};
  const rawDir = envString(env, "CFB_DOWNLOAD_DIR") ?? download.dir ?? "./downloads";
  if (typeof rawDir !== "string" || rawDir.trim() === "") {
    throw new ConfigError("download.dir must be a non-empty string");
  }
  const dir = path.isAbsolute(rawDir) ? rawDir : path.resolve(configDir, rawDir);

  const maxBytes = toInteger(
    env.CFB_MAX_ATTACHMENT_BYTES ?? download.maxBytes ?? DEFAULT_MAX_BYTES,
    "download.maxBytes"
  );
  if (maxBytes <= 0) {
    throw new ConfigError("download.maxBytes must be > 0");
  }

  return { dir, maxBytes };
}

function resolveAuditSettings(
  file: ConfigFile,
  env: NodeJS.ProcessEnv,
  overrides: ConfigOverrides
): AuditSettings {
  const audit = asObject(file.audit, "audit") ?? {};

  const overridePath = overrides.auditLog ?? envString(env, "CFB_AUDIT_LOG");
  const configuredPath = asString(audit.path, "audit.path") || null;
  const pathValue = overridePath ?? configuredPath;

  const explicitEnabled = audit.enabled;
  if (explicitEnabled !== undefined && typeof explicitEnabled !== "boolean") {
    throw new ConfigError("audit.enabled must be a boolean");
  }
  if (explicitEnabled === true && !pathValue) {
    throw new ConfigError("audit.enabled is true but audit.path is not set");
  }

  const enabled = overridePath
    ? true
    : explicitEnabled === false
      ? false
      : Boolean(pathValue);

  return { enabled: enabled && Boolean(pathValue), path: pathValue };
}

function envString(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  return value === undefined || value === "" ? undefined : value;
}

/** Fallback for user-level configs: read a key from .env next to the config file. */
function readEnvFileValue(dir: string, key: string): string | undefined {
  const file = path.join(dir, ".env");
  if (!fs.existsSync(file)) return undefined;
  try {
    const parsed = parseEnv(fs.readFileSync(file, "utf8"));
    const value = parsed[key];
    return value === undefined || value === "" ? undefined : value;
  } catch (err) {
    throw new ConfigError(
      `Failed to parse ${file}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function envBoolean(env: NodeJS.ProcessEnv, key: string): boolean | undefined {
  const value = envString(env, key);
  return value === undefined ? undefined : toBoolean(value, key);
}

function asObject(value: unknown, field: string): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ConfigError(`${field} must be a string`);
  }
  return value;
}

function asBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ConfigError(`${field} must be a boolean`);
  }
  return value;
}

function toInteger(value: unknown, field: string): number {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(parsed)) {
    throw new ConfigError(`${field} must be an integer (got ${JSON.stringify(value)})`);
  }
  return parsed;
}

function toBoolean(value: unknown, field: string): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  throw new ConfigError(`${field} must be a boolean`);
}
