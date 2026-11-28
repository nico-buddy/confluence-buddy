import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { removeSpace } from "../../src/config/edit";
import { ConfigError } from "../../src/errors";

const tempDirs: string[] = [];

function writeConfig(config: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cfb-edit-"));
  tempDirs.push(dir);
  const file = path.join(dir, "cfb.config.json");
  fs.writeFileSync(file, JSON.stringify(config), "utf8");
  return file;
}

function readConfig(file: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("removeSpace", () => {
  it("removes an allowed space and rewrites the file", () => {
    const file = writeConfig({ spaces: ["DEV", "DOCS"] });

    const result = removeSpace(file, "DEV");

    expect(result.remainingSpaces).toEqual(["DOCS"]);
    expect(readConfig(file).spaces).toEqual(["DOCS"]);
  });

  it("keeps an empty list after removing the last space (fail closed)", () => {
    const file = writeConfig({ spaces: ["DEV"] });

    const result = removeSpace(file, "DEV");

    expect(result.remainingSpaces).toEqual([]);
    expect(readConfig(file).spaces).toEqual([]);
  });

  it("rejects a wildcard allow-list", () => {
    const file = writeConfig({ spaces: "*" });
    expect(() => removeSpace(file, "DEV")).toThrow(ConfigError);
  });

  it("rejects a space outside the allow-list", () => {
    const file = writeConfig({ spaces: ["DEV"] });
    expect(() => removeSpace(file, "OPS")).toThrow(/not in the allow-list/);
  });
});
