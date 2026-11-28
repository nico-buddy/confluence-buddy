import fs from "node:fs";
import path from "node:path";
import { describeError } from "../errors";
import type { CommandContext, CommandResult } from "./types";

type CheckStatus = "ok" | "warn" | "fail";

interface CheckRow {
  check: string;
  status: CheckStatus;
  detail: string;
}

export async function runDoctorCommand(ctx: CommandContext): Promise<CommandResult> {
  const checks: CheckRow[] = [];
  let exitCode = 0;

  checks.push({
    check: "config",
    status: "ok",
    detail: ctx.config.configPath ?? "environment only",
  });

  const server = ctx.config.server;
  checks.push({
    check: "server",
    status: "ok",
    detail: `${server.baseUrl}${server.isCloud ? " (cloud)" : ""}`,
  });

  checks.push({
    check: "auth",
    status: "ok",
    detail: server.pat
      ? "pat"
      : server.username
        ? `basic (${server.username})`
        : "none",
  });

  try {
    const user = await ctx.client.getCurrentUser();
    const name = user?.displayName ?? user?.username ?? user?.accountId ?? "unknown";
    checks.push({ check: "connection", status: "ok", detail: `authenticated as ${String(name)}` });
  } catch (err) {
    checks.push({ check: "connection", status: "fail", detail: describeError(err) });
    return toResult(checks, 1);
  }

  if (server.allowedSpaces === "*") {
    checks.push({
      check: "space allow-list",
      status: "warn",
      detail: "all spaces allowed",
    });
  } else if (server.allowedSpaces.length === 0) {
    checks.push({ check: "space allow-list", status: "warn", detail: "(empty)" });
  } else {
    for (const key of server.allowedSpaces) {
      try {
        const space = await ctx.client.getSpace(key);
        checks.push({
          check: `space ${key}`,
          status: "ok",
          detail: String(space?.name ?? key),
        });
      } catch (err) {
        checks.push({
          check: `space ${key}`,
          status: "fail",
          detail: describeError(err),
        });
        exitCode = 1;
      }
    }
  }

  const writable = checkDownloadDir(ctx.config.download.dir);
  checks.push({
    check: "download dir",
    status: writable.ok ? "ok" : "fail",
    detail: writable.detail,
  });
  if (!writable.ok) exitCode = 1;

  return toResult(checks, exitCode);
}

function checkDownloadDir(dir: string): { ok: boolean; detail: string } {
  const probe = path.join(dir, `.cfb-write-test-${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return { ok: true, detail: dir };
  } catch (err) {
    return { ok: false, detail: `${dir}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function toResult(checks: CheckRow[], exitCode: number): CommandResult {
  return {
    columns: [
      { name: "check", type: "STRING" },
      { name: "status", type: "STRING" },
      { name: "detail", type: "STRING" },
    ],
    rows: checks.map((check) => ({ ...check })),
    rowCount: checks.length,
    healthy: exitCode === 0,
    exitCode,
  };
}
