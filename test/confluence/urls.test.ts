import { UsageError } from "../../src/errors";
import {
  buildTextCql,
  ensureSameOrigin,
  escapeCqlString,
  parsePageRef,
} from "../../src/confluence/urls";

describe("parsePageRef", () => {
  it("accepts a numeric id", () => {
    expect(parsePageRef("123456")).toEqual({ kind: "id", id: "123456" });
  });

  it("accepts ?pageId=", () => {
    expect(parsePageRef("http://c/display/DEV/Home?pageId=42")).toEqual({ kind: "id", id: "42" });
  });

  it("accepts cloud page URLs", () => {
    expect(parsePageRef("https://x.atlassian.net/wiki/spaces/DEV/pages/987/Title")).toEqual({
      kind: "id",
      id: "987",
    });
  });

  it("accepts /display/ URLs with plus-encoded titles", () => {
    expect(parsePageRef("http://c/display/DEV/Release+Notes")).toEqual({
      kind: "title",
      spaceKey: "DEV",
      title: "Release Notes",
    });
  });

  it("accepts percent-encoded titles", () => {
    expect(parsePageRef("http://c/display/DEV/Release%20Notes")).toEqual({
      kind: "title",
      spaceKey: "DEV",
      title: "Release Notes",
    });
  });

  it("returns tiny URLs for resolution", () => {
    expect(parsePageRef("http://c/x/AbCdEf")).toEqual({
      kind: "url",
      url: "http://c/x/AbCdEf",
    });
  });

  it("rejects relative tiny URLs", () => {
    expect(() => parsePageRef("/x/AbCdEf")).toThrow(UsageError);
  });

  it("rejects unsupported absolute URLs", () => {
    expect(() => parsePageRef("http://c/random/path")).toThrow(UsageError);
  });
});

describe("CQL helpers", () => {
  it("escapes quotes and backslashes", () => {
    expect(escapeCqlString('say "hi" \\ bye')).toBe('say \\"hi\\" \\\\ bye');
  });

  it("builds a text search CQL with an optional space", () => {
    expect(buildTextCql("deploy checklist")).toBe('type=page AND text~"deploy checklist"');
    expect(buildTextCql("deploy", "DEV")).toBe(
      'type=page AND text~"deploy" AND space="DEV"'
    );
  });
});

describe("ensureSameOrigin", () => {
  it("resolves same-origin paths", () => {
    expect(ensureSameOrigin("/download/x", "http://c:8090").toString()).toBe(
      "http://c:8090/download/x"
    );
  });

  it("rejects cross-origin URLs so credentials never leak", () => {
    expect(() => ensureSameOrigin("http://evil.example/x", "http://c:8090")).toThrow(
      /different origin/
    );
  });
});
