import fs from "node:fs";
import { ConfigError } from "../errors";

export interface RemoveSpaceResult {
  configPath: string;
  space: string;
  remainingSpaces: string[];
}

export function removeSpace(configPath: string, space: string): RemoveSpaceResult {
  const config = readConfig(configPath);
  const spaces = config.spaces;

  if (spaces === undefined || spaces === "*") {
    throw new ConfigError(
      'The config allows all spaces; set "spaces" to an explicit list before removing one'
    );
  }
  if (!Array.isArray(spaces) || !spaces.every((item) => typeof item === "string")) {
    throw new ConfigError('spaces must be "*" or an array of strings');
  }

  const remaining = (spaces as string[]).filter((item) => item !== space);
  if (remaining.length === spaces.length) {
    throw new ConfigError(`Space "${space}" is not in the allow-list`);
  }

  config.spaces = remaining;
  writeConfig(configPath, config);

  return { configPath, space, remainingSpaces: remaining };
}

function readConfig(filePath: string): Record<string, any> {
  let raw: string;

  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new ConfigError(
      `Failed to read config file ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ConfigError(
      `Failed to parse config file ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`Config file ${filePath} must contain a single JSON object`);
  }

  return parsed as Record<string, any>;
}

function writeConfig(filePath: string, config: Record<string, any>): void {
  let mode = 0o600;
  try {
    mode = fs.statSync(filePath).mode & 0o777;
  } catch {
    // keep the restrictive default
  }
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;

  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, {
      encoding: "utf8",
      mode,
    });
    try {
      fs.chmodSync(tempPath, mode);
    } catch {
      // chmod is not meaningful on every platform/filesystem
    }
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // ignore cleanup failures
    }
    throw new ConfigError(
      `Failed to write config file ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
