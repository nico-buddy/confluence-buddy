import { VERSION } from "../src/version";

describe("version", () => {
  it("matches package.json", () => {
    const pkg = require("../package.json") as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
