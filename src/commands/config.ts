import { resolveConfigPath } from "../config/config";
import { removeSpace } from "../config/edit";
import { ConfigError, UsageError } from "../errors";

export interface ConfigCommandOptions {
  args: string[];
  configPath?: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface ConfigCommandResult {
  data: Record<string, unknown>;
  message: string;
}

export function runConfigCommand(options: ConfigCommandOptions): ConfigCommandResult {
  const { args } = options;
  const action = args[0];

  if (!action) {
    throw new UsageError("Usage: cfb config <path|remove-space> ...");
  }

  const configPath = resolveConfigPath({
    configPath: options.configPath,
    env: options.env,
    cwd: options.cwd,
    homeDir: options.homeDir,
    platform: options.platform,
  });

  if (!configPath) {
    throw new ConfigError("No config file found. Create cfb.config.json or set CFB_CONFIG.");
  }

  switch (action) {
    case "path": {
      if (args.length !== 1) {
        throw new UsageError("Usage: cfb config path");
      }
      return {
        data: { ok: true, command: "config", action: "path", configPath },
        message: configPath,
      };
    }

    case "remove-space": {
      if (args.length !== 2) {
        throw new UsageError("Usage: cfb config remove-space <space>");
      }
      const [, space] = args;
      const result = removeSpace(configPath, space);
      const remaining = result.remainingSpaces;

      return {
        data: {
          ok: true,
          command: "config",
          action: "remove-space",
          configPath,
          space,
          remainingSpaces: remaining,
        },
        message:
          `Removed space "${space}". ` +
          `Remaining: ${remaining.length > 0 ? remaining.join(", ") : "(none)"}.`,
      };
    }

    default:
      throw new UsageError(`Unknown config action "${action}". Use path or remove-space.`);
  }
}
