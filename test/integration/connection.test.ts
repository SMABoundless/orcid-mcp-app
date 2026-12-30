// What the expert search does when OpenAlex's reply is cut off or cannot be read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHarness, textOf, type Harness } from "../helpers/harness.js";

type Fetch = typeof fetch;

/** The connection closes partway through the reply. */
const cutOff: Fetch = (async () => new Response(new ReadableStream({
  start: controller => controller.enqueue(new TextEncoder().encode('{"a":[')),
  pull: controller => controller.error(new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })),
}, { highWaterMark: 0 }), { headers: { "content-type": "application/json" } })) as Fetch;

/** A web page, with a status that says all is well. */
const page: Fetch = (async () => new Response("<html><body>Down for maintenance</body></html>", { headers: { "content-type": "text/html" } })) as Fetch;

async function withFetch(replacement: Fetch, run: (h: Harness) => Promise<void>): Promise<void> {
  const h = await startHarness([]);
  // The harness puts the real fetch back when it closes
  globalThis.fetch = replacement;
  try {
    await run(h);
  } finally {
    await h.close();
  }
}

for (const [what, replacement, reason] of [
  ["a reply cut off partway", cutOff, "OpenAlex could not be reached (other side closed)."],
  ["a web page in place of the reply", page, "OpenAlex sent a reply that could not be read."],
] as const) {
  test(`${what} from OpenAlex is not taken as nobody found: ORCID is searched instead`, () => withFetch(
    (async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "api.openalex.org") return replacement(input, init);
      return Response.json({ "expanded-result": [], "num-found": 0 });
    }) as Fetch,
    async ({ client }) => {
      const result = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", source: "openalex" } });
      assert.notEqual(result.isError, true, textOf(result));
      assert.ok(textOf(result).includes(`Note: OpenAlex was asked for but could not be used: ${reason} Ranked instead by reading ORCID records.`), textOf(result));
    },
  ));
}
