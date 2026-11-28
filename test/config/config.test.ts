import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertSpaceAllowed,
  loadConfig,
  resolveConfigPath,
} from "../../src/config/config";
import { GuardRejectError } from "../../src/errors";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cfb-config-"));
  tempDirs.push(dir);
  return dir;
}

function writeConfig(dir: string, config: unknown): string {
  const file = path.join(dir, "cfb.config.json");
  fs.writeFileSync(file, JSON.stringify(config), "utf8");
  return file;
}

const baseConfig = {
  baseUrl: "http://confluence.internal:8090/",
  username: "tester",
  password: "secret",
  allowInsecureHttp: true,
  spaces: ["DEV", "DOCS"],
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("config resolution", () => {
  it("resolves a flat config and normalizes values", () => {
    const dir = tempDir();
    writeConfig(dir, baseConfig);

    const config = loadConfig(
      {},
      { env: {}, cwd: dir, homeDir: dir, platform: "linux" }
    );

    expect(config.server.baseUrl).toBe("http://confluence.internal:8090");
    expect(config.server.allowedSpaces).toEqual(["DEV", "DOCS"]);
    expect(config.server.allowInsecureHttp).toBe(true);
    expect(config.configPath).toBe(path.join(dir, "cfb.config.json"));
    expect(config.download.dir).toBe(path.join(dir, "downloads"));
  });

  it("works from environment variables alone", () => {
    const dir = tempDir();

    const config = loadConfig(
      {},
      {
        env: {
          CFB_BASE_URL: "https://example.atlassian.net",
          CFB_USERNAME: "me@example.com",
          CFB_PAT: "token",
        },
        cwd: dir,
        homeDir: dir,
        platform: "linux",
      }
    );

    expect(config.configPath).toBeNull();
    expect(config.server.baseUrl).toBe("https://example.atlassian.net");
    expect(config.server.isCloud).toBe(true);
    expect(config.server.pat).toBe("token");
  });

  it("rejects insecure http unless explicitly allowed", () => {
    const dir = tempDir();
    writeConfig(dir, { ...baseConfig, allowInsecureHttp: undefined });

    expect(() =>
      loadConfig({}, { env: {}, cwd: dir, homeDir: dir, platform: "linux" })
    ).toThrow(/allowInsecureHttp/);
  });

  it("reads the password from passwordEnv", () => {
    const dir = tempDir();
    writeConfig(dir, {
      ...baseConfig,
      password: undefined,
      passwordEnv: "CFB_TEST_PASSWORD",
    });

    const config = loadConfig(
      {},
      {
        env: { CFB_TEST_PASSWORD: "from-env" },
        cwd: dir,
        homeDir: dir,
        platform: "linux",
      }
    );

    expect(config.server.password).toBe("from-env");
  });

  it("falls back to .env next to the config file", () => {
    const dir = tempDir();
    writeConfig(dir, {
      ...baseConfig,
      password: undefined,
      passwordEnv: "CFB_TEST_PASSWORD",
    });
    fs.writeFileSync(path.join(dir, ".env"), "CFB_TEST_PASSWORD=from-file\n", "utf8");

    const config = loadConfig({}, { env: {}, cwd: dir, homeDir: dir, platform: "linux" });

    expect(config.server.password).toBe("from-file");
  });

  it("lets CFB_ALLOWED_SPACES override the file allow-list", () => {
    const dir = tempDir();
    writeConfig(dir, baseConfig);

    const config = loadConfig(
      {},
      {
        env: { CFB_ALLOWED_SPACES: "DOCS, OPS" },
        cwd: dir,
        homeDir: dir,
        platform: "linux",
      }
    );

    expect(config.server.allowedSpaces).toEqual(["DOCS", "OPS"]);
  });

  it("fails closed when the space cannot be determined", () => {
    const dir = tempDir();
    writeConfig(dir, baseConfig);
    const config = loadConfig({}, { env: {}, cwd: dir, homeDir: dir, platform: "linux" });

    expect(() => assertSpaceAllowed(config.server, null)).toThrow(GuardRejectError);
    expect(() => assertSpaceAllowed(config.server, undefined)).toThrow(/Cannot determine/);

    const unrestricted = loadConfig(
      {},
      {
        env: { CFB_ALLOWED_SPACES: "*" },
        cwd: dir,
        homeDir: dir,
        platform: "linux",
      }
    );
    expect(() => assertSpaceAllowed(unrestricted.server, null)).not.toThrow();
  });

  it("prefers CFB_CONFIG over the local config file", () => {
    const dir = tempDir();
    const customDir = tempDir();
    writeConfig(dir, { ...baseConfig, baseUrl: "http://local:8090" });
    const custom = writeConfig(customDir, baseConfig);

    const resolved = resolveConfigPath({
      env: { CFB_CONFIG: custom },
      cwd: dir,
      homeDir: dir,
      platform: "linux",
    });

    expect(resolved).toBe(custom);
  });

  it("rejects a Cloud API token without the account email", () => {
    const dir = tempDir();
    writeConfig(dir, {
      baseUrl: "https://example.atlassian.net",
      pat: "token",
    });

    expect(() =>
      loadConfig({}, { env: {}, cwd: dir, homeDir: dir, platform: "linux" })
    ).toThrow(/Cloud API tokens require username/);
  });
});
