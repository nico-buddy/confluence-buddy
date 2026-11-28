import { ConfluenceClient } from "../../src/confluence/client";
import { TimeoutError } from "../../src/errors";

function makeClient(fetchImpl: typeof fetch): ConfluenceClient {
  return new ConfluenceClient({
    baseUrl: "http://example.test",
    username: "u",
    password: "p",
    pat: null,
    isCloud: false,
    timeoutMs: 1000,
    fetchImpl,
  });
}

describe("downloadBuffer", () => {
  it("maps a mid-stream abort to TimeoutError", async () => {
    const fetchImpl = (async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
          controller.error(Object.assign(new Error("aborted"), { name: "AbortError" }));
        },
      });
      return new Response(body, { status: 200, headers: { "content-length": "2" } });
    }) as typeof fetch;

    const client = makeClient(fetchImpl);
    const content = { _links: { base: "http://example.test", download: "/download/x" } };

    await expect(client.downloadBuffer(content, 1024)).rejects.toBeInstanceOf(TimeoutError);
  });

  it("refuses to fetch a cross-origin download link", async () => {
    const fetchImpl = (async () => {
      throw new Error("fetch should not be called");
    }) as typeof fetch;

    const client = makeClient(fetchImpl);
    const content = { _links: { base: "http://example.test", download: "http://evil.test/x" } };

    await expect(client.downloadBuffer(content, 1024)).rejects.toThrow(/different origin/);
  });
});
