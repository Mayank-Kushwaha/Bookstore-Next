import assert from "node:assert/strict";
import test from "node:test";

import { GET } from "../app/api/books/route.js";

const request = () =>
  new Request(
    "http://localhost/api/books?mode=subject&subject=adventure%20fiction&orderBy=relevance&maxResults=15&requireCover=1"
  );

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
});

test("Adventure falls back when subject works have no usable covers and does not cache an empty result", async () => {
  const originalFetch = global.fetch;
  let upstreamAvailable = false;
  let fetchCalls = 0;

  global.fetch = async (url) => {
    fetchCalls += 1;
    const href = String(url);

    if (!upstreamAvailable) {
      if (href.includes("googleapis.com")) return jsonResponse({ items: [] });
      if (href.includes("/search.json")) return jsonResponse({ docs: [] });
      return jsonResponse({ works: [], work_count: 0 });
    }

    if (href.includes("/subjects/adventure_stories.json")) {
      return jsonResponse({
        work_count: 2,
        works: [
          { key: "/works/OL1W", title: "Coverless One", authors: [] },
          { key: "/works/OL2W", title: "Coverless Two", authors: [] },
        ],
      });
    }
    if (href.includes("/subjects/adventure_fiction.json")) {
      return jsonResponse({
        work_count: 5,
        works: Array.from({ length: 5 }, (_, index) => ({
          key: `/works/OL${index + 10}W`,
          title: `Adventure Book ${index + 1}`,
          authors: [{ name: "Real Author" }],
          cover_id: 1000 + index,
        })),
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    const emptyResponse = await GET(request());
    const emptyPayload = await emptyResponse.json();
    assert.equal(emptyPayload.items.length, 0);
    assert.equal(emptyResponse.headers.get("cache-control"), "no-store");
    const callsAfterEmpty = fetchCalls;
    assert.ok(callsAfterEmpty > 1);

    upstreamAvailable = true;
    const recoveredResponse = await GET(request());
    const recoveredPayload = await recoveredResponse.json();

    assert.ok(fetchCalls > callsAfterEmpty, "empty payload was cached");
    assert.equal(recoveredPayload.items.length, 5);
    assert.ok(recoveredPayload.items.every((item) => item.hasCover));
    assert.match(recoveredPayload.source, /openlibrary-subjects/);
  } finally {
    global.fetch = originalFetch;
  }
});
