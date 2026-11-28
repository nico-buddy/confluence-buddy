import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { runCli } from "../../src/main";

const tempDirs: string[] = [];
let server: http.Server;
let baseUrl: string;
let dir: string;

let pageDev: Record<string, any>;
let pageOther: Record<string, any>;
let attachment: Record<string, any>;
let comment: Record<string, any>;

const expectedAuth = `Basic ${Buffer.from("user:pass").toString("base64")}`;

function tempDir(): string {
  const created = fs.mkdtempSync(path.join(os.tmpdir(), "cfb-cli-"));
  tempDirs.push(created);
  return created;
}

function writeConfig(targetDir: string, overrides: Record<string, unknown> = {}): void {
  const config = {
    baseUrl,
    username: "user",
    password: "pass",
    allowInsecureHttp: true,
    spaces: ["DEV"],
    download: { dir: "./downloads", maxBytes: 1024 },
    ...overrides,
  };
  fs.writeFileSync(path.join(targetDir, "cfb.config.json"), JSON.stringify(config), "utf8");
}

function capture(): { stream: NodeJS.WritableStream; text: () => string } {
  let text = "";
  const stream = new Writable({
    write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void) {
      text += chunk.toString();
      callback();
    },
  });
  return { stream, text: () => text };
}

interface RunOptions {
  tty?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

async function run(
  argv: string[],
  options: RunOptions = {}
): Promise<{ code: number; out: string; err: string }> {
  const out = capture();
  const err = capture();
  const code = await runCli(argv, {
    stdout: out.stream,
    stderr: err.stream,
    stdin: Readable.from([]),
    stdoutIsTTY: options.tty ?? false,
    stdinIsTTY: true,
    env: options.env ?? {},
    cwd: options.cwd ?? dir,
    homeDir: options.cwd ?? dir,
    platform: "linux",
  });
  return { code, out: out.text(), err: err.text() };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (body: unknown, status = 200): void => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };

    if (req.headers.authorization !== expectedAuth) {
      res.statusCode = 401;
      res.end("unauthorized");
      return;
    }

    const p = url.pathname;
    if (p === "/rest/api/user/current") return send({ displayName: "Tester", username: "tester" });
    if (p === "/rest/api/content") return send({ results: [pageDev] });
    if (p === "/rest/api/content/search") return send({ results: [pageDev, pageOther] });
    if (p === "/rest/api/content/123/child/attachment") return send({ results: [attachment] });
    if (p === "/rest/api/content/789/child/attachment") return send({ results: [attachment] });
    if (p === "/rest/api/content/321/child/attachment")
      return send({ results: [attachment], _links: { next: "/next" } });
    if (p === "/rest/api/content/123/child/comment") return send({ results: [comment] });
    if (p === "/rest/api/content/att1") return send(attachment);
    if (p === "/rest/api/content/789") return send({ id: "789", type: "comment", container: { id: "123" } });
    if (p === "/rest/api/content/999")
      return send({ id: "999", type: "page", title: "Unknown Space", version: { number: 1 } });
    if (p === "/rest/api/content/321") return send({ ...pageDev, id: "321", title: "Paged" });
    if (p === "/rest/api/content/123") return send(pageDev);
    if (p === "/rest/api/space/DEV") return send({ key: "DEV", name: "Development" });
    if (p === "/download/att1") {
      res.setHeader("content-type", "text/plain");
      res.end("hello world");
      return;
    }
    res.statusCode = 404;
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("failed to bind test server");
  baseUrl = `http://127.0.0.1:${address.port}`;

  pageDev = {
    id: "123",
    type: "page",
    title: "Release Notes",
    space: { key: "DEV", name: "Development" },
    version: { number: 7, when: "2026-10-01T00:00:00Z", by: { displayName: "Tester" } },
    body: { storage: { value: "hello\nworld", representation: "storage" } },
    _links: { base: baseUrl, webui: "/display/DEV/Release+Notes" },
  };
  pageOther = {
    id: "456",
    type: "page",
    title: "Ops Runbook",
    space: { key: "OPS", name: "Operations" },
    version: { number: 2, when: "2026-10-02T00:00:00Z" },
    _links: { base: baseUrl, webui: "/display/OPS/Runbook" },
  };
  attachment = {
    id: "att1",
    type: "attachment",
    title: "spec.txt",
    metadata: { mediaType: "text/plain" },
    extensions: { fileSize: 11 },
    version: { number: 1, when: "2026-10-03T00:00:00Z", by: { displayName: "Tester" } },
    container: { id: "123", space: { key: "DEV" } },
    _links: { base: baseUrl, download: "/download/att1" },
  };
  comment = {
    id: "789",
    type: "comment",
    body: { storage: { value: "Looks good" } },
    history: { createdBy: { displayName: "Reviewer" }, createdDate: "2026-10-04T00:00:00Z" },
    version: { number: 2, when: "2026-10-04T00:00:00Z" },
  };

  dir = tempDir();
  writeConfig(dir);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const item of tempDirs.splice(0)) {
    fs.rmSync(item, { recursive: true, force: true });
  }
});

describe("cfb CLI", () => {
  it("prints help and version", async () => {
    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("cfb — read-only Confluence CLI");

    const version = await run(["--version"]);
    expect(version.out.trim()).toMatch(/^cfb \d+\.\d+\.\d+$/);
  });

  it("gets a page by id", async () => {
    const result = await run(["page", "123", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    expect(parsed.ok).toBe(true);
    expect(parsed.rows[0].title).toBe("Release Notes");
    expect(parsed.rows[0].space).toBe("DEV");
    expect(parsed.rows[0].body).toBeUndefined();
    expect(parsed.rows[0].url).toBe(`${baseUrl}/display/DEV/Release+Notes`);
  });

  it("includes the body when --body is set", async () => {
    const result = await run(["page", "123", "--body", "--format", "json"]);
    expect(JSON.parse(result.out).rows[0].body).toBe("hello\nworld");
  });

  it("resolves /display/ URLs", async () => {
    const result = await run([
      "page",
      `${baseUrl}/display/DEV/Release+Notes`,
      "--format",
      "json",
    ]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out).rows[0].id).toBe("123");
  });

  it("prints raw body chunks on a TTY", async () => {
    const result = await run(["body", "123"], { tty: true });
    expect(result.code).toBe(0);
    expect(result.out).toBe("hello\nworld\n");
  });

  it("returns body chunk metadata in JSON", async () => {
    const result = await run([
      "body",
      "123",
      "--offset",
      "6",
      "--length",
      "5",
      "--format",
      "json",
    ]);
    const parsed = JSON.parse(result.out);
    expect(parsed.rows[0].chunk).toBe("world");
    expect(parsed.rows[0].offset).toBe(6);
    expect(parsed.rows[0].totalLength).toBe(11);
    expect(parsed.rows[0].hasMore).toBe(false);
  });

  it("lists attachments", async () => {
    const result = await run(["attachments", "123", "--format", "json"]);
    const parsed = JSON.parse(result.out);
    expect(parsed.rows[0].id).toBe("att1");
    expect(parsed.rows[0].mediaType).toBe("text/plain");
  });

  it("lists comments", async () => {
    const result = await run(["comments", "123", "--format", "json"]);
    const parsed = JSON.parse(result.out);
    expect(parsed.rows[0].author).toBe("Reviewer");
    expect(parsed.rows[0].body).toBe("Looks good");
  });

  it("lists comment attachments via the container space", async () => {
    const result = await run(["comment-attachments", "789", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    expect(parsed.space).toBe("DEV");
    expect(parsed.rows[0].id).toBe("att1");
  });

  it("downloads an attachment to disk", async () => {
    const result = await run(["download", "att1", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    const savedTo = parsed.rows[0].savedTo as string;
    expect(fs.readFileSync(savedTo, "utf8")).toBe("hello world");
    expect(parsed.rows[0].sizeBytes).toBe(11);
  });

  it("filters search results by the space allow-list", async () => {
    const result = await run(["search", "--text", "runbook", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    expect(parsed.rowCount).toBe(1);
    expect(parsed.rows[0].space).toBe("DEV");
    expect(parsed.warnings[0]).toMatch(/Filtered out 1 result/);
    expect(result.err).toContain("warning:");
  });

  it("rejects a disallowed --space", async () => {
    const result = await run(["search", "--text", "runbook", "--space", "OPS"]);
    expect(result.code).toBe(3);
    expect(JSON.parse(result.out).code).toBe("REJECTED");
  });

  it("fails closed when the content space cannot be determined", async () => {
    const page = await run(["page", "999", "--format", "json"]);
    expect(page.code).toBe(3);
    expect(JSON.parse(page.out).reason).toMatch(/Cannot determine the space/);

    const attachments = await run(["attachments", "999", "--format", "json"]);
    expect(attachments.code).toBe(3);
    expect(JSON.parse(attachments.out).code).toBe("REJECTED");
  });

  it("warns when more list results exist", async () => {
    const result = await run(["attachments", "321", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    expect(parsed.warnings[0]).toMatch(/More attachments exist/);
    expect(result.err).toContain("warning:");
  });

  it("warns when --limit is capped", async () => {
    const result = await run(["attachments", "123", "--limit", "500", "--format", "json"]);
    expect(result.code).toBe(0);
    expect(result.err).toContain("--limit is capped at 100");
  });

  it("does not overwrite an explicit --out file without --force", async () => {
    const target = path.join(dir, "existing.txt");
    fs.writeFileSync(target, "original", "utf8");

    const result = await run(["download", "att1", "--out", "existing.txt"]);
    expect(result.code).toBe(2);
    expect(fs.readFileSync(target, "utf8")).toBe("original");
  });

  it("runs doctor checks", async () => {
    const result = await run(["doctor", "--format", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.out);
    expect(parsed.healthy).toBe(true);
    const checks = parsed.rows.map((row: { check: string }) => row.check);
    expect(checks).toContain("server");
    expect(checks).toContain("connection");
    expect(checks).toContain("space DEV");
  });

  it("prints the config path", async () => {
    const result = await run(["config", "path", "--format", "table"]);
    expect(result.code).toBe(0);
    expect(result.out.trim()).toBe(path.join(dir, "cfb.config.json"));
  });

  it("rejects insecure http when not allowed", async () => {
    const other = tempDir();
    writeConfig(other, { allowInsecureHttp: false });
    const result = await run(["page", "123", "--format", "json"], { cwd: other });
    expect(result.code).toBe(2);
    expect(JSON.parse(result.out).code).toBe("CONFIG");
  });

  it("rejects unknown commands", async () => {
    const result = await run(["nope"]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.out).code).toBe("USAGE");
  });
});
