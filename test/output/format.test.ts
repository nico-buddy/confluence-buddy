import { renderSuccess } from "../../src/output/format";
import type { SuccessEnvelope } from "../../src/output/envelope";

const envelope: SuccessEnvelope = {
  ok: true,
  command: "page",
  columns: [
    { name: "id", type: "STRING" },
    { name: "n", type: "NUMBER" },
  ],
  rows: [
    { id: "1", n: 10 },
    { id: 'a,"b"', n: 2 },
  ],
  rowCount: 2,
  durationMs: 1,
};

const options = { maxColWidth: 60 };

describe("renderSuccess", () => {
  it("renders JSON", () => {
    const parsed = JSON.parse(renderSuccess(envelope, "json", options));
    expect(parsed.rows).toHaveLength(2);
  });

  it("renders an aligned table", () => {
    const text = renderSuccess(envelope, "table", options);
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^id\s+n$/);
    expect(lines[1]).toMatch(/^-+\s+-+$/);
    expect(lines[2]).toBe("1      10");
  });

  it("renders CSV with quoting", () => {
    const text = renderSuccess(envelope, "csv", options);
    expect(text.split("\n")).toEqual(["id,n", "1,10", '"a,""b""",2']);
  });

  it("renders TSV", () => {
    const text = renderSuccess(envelope, "tsv", options);
    expect(text.split("\n")[0]).toBe("id\tn");
  });

  it("escapes newlines in table cells", () => {
    const text = renderSuccess(
      {
        ...envelope,
        columns: [{ name: "body", type: "STRING" }],
        rows: [{ body: "a\nb" }],
      },
      "table",
      options
    );
    expect(text.split("\n")[2]).toBe("a\\nb");
  });
});
