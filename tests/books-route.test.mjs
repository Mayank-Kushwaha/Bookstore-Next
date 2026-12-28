import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

    if (href.includes("googleapis.com")) return jsonResponse({ items: [] });
    if (href.includes("/search.json")) return jsonResponse({ docs: [] });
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

test("Adventure See All uses fast Open Library search before slow subject slugs", async () => {
  const originalFetch = global.fetch;
  const calls = [];

  global.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.includes("/search.json")) {
      const subject = new URL(href).searchParams.get("subject");
      assert.equal(subject, "adventure fiction");
      return jsonResponse({
        numFound: 40,
        docs: Array.from({ length: 40 }, (_, index) => ({
          key: `/works/OL${index + 100}W`,
          title: `See All Adventure ${index + 1}`,
          author_name: ["Real Author"],
          cover_i: 2000 + index,
        })),
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    const response = await GET(
      new Request(
        "http://localhost/api/books?mode=subject&subject=adventure%20fiction&orderBy=relevance&maxResults=40&requireCover=1"
      )
    );
    const payload = await response.json();
    assert.equal(payload.items.length, 40);
    assert.ok(payload.items.every((item) => item.hasCover));
    assert.equal(payload.source, "openlibrary");
    assert.equal(calls.length, 1);
    assert.match(calls[0], /\/search\.json/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("category headings map to canonical search subjects without slow fallbacks", async () => {
  const originalFetch = global.fetch;
  const calls = [];

  global.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.includes("/search.json")) {
      assert.equal(new URL(href).searchParams.get("subject"), "science fiction");
      return jsonResponse({
        numFound: 12,
        docs: Array.from({ length: 12 }, (_, index) => ({
          key: `/works/OL${index + 200}W`,
          title: `Science Fiction ${index + 1}`,
          author_name: ["Real Author"],
          cover_i: 3000 + index,
        })),
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    const response = await GET(
      new Request(
        "http://localhost/api/books?mode=subject&subject=science%20and%20fiction&orderBy=relevance&maxResults=40&requireCover=1"
      )
    );
    const payload = await response.json();
    assert.equal(payload.items.length, 12);
    assert.equal(calls.length, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("See All requests cover-bearing cards like the homepage", async () => {
  const page = await readFile(new URL("../app/SeeAll/page.jsx", import.meta.url), "utf8");
  assert.match(page, /requireCover=1/);
  assert.match(page, /<Card books=\{books\} hideOnImageError \/>/);
});

test("History maps to world history, never the slow bare history subject", async () => {
  const originalFetch = global.fetch;
  const calls = [];

  global.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    assert.ok(!href.includes("subject=history&"), `slow subject used: ${href}`);
    assert.ok(!href.includes("/subjects/history.json"), `slow slug used: ${href}`);
    if (href.includes("/search.json")) {
      assert.equal(new URL(href).searchParams.get("subject"), "world history");
      return jsonResponse({
        numFound: 12,
        docs: Array.from({ length: 12 }, (_, index) => ({
          key: `/works/OL${index + 400}W`,
          title: `World History ${index + 1}`,
          author_name: ["Real Author"],
          cover_i: 5000 + index,
        })),
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    const response = await GET(
      new Request(
        "http://localhost/api/books?mode=subject&subject=history&orderBy=relevance&maxResults=40&requireCover=1"
      )
    );
    const payload = await response.json();
    assert.equal(payload.items.length, 12);
    assert.equal(calls.length, 1);
  } finally {
    global.fetch = originalFetch;
  }
});
