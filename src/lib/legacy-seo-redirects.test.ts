import assert from "node:assert/strict";
import test from "node:test";
import { legacySeoRedirectRows, legacySeoRedirects } from "./legacy-seo-redirects.ts";

test("only the 13 client-confirmed similar-product rows are configured", () => {
  assert.deepEqual(
    legacySeoRedirects.map(({ row }) => row),
    [6, 8, 12, 23, 29, 31, 39, 44, 48, 53, 55, 57, 61],
  );
});

test("all selected old URLs use an HTTP 301 and a product detail destination", () => {
  assert.equal(legacySeoRedirectRows.length, 13);
  assert.equal(new Set(legacySeoRedirectRows.map(({ source }) => source)).size, 13);
  const base = "http://localhost:3000";
  for (const rule of legacySeoRedirectRows) {
    assert.equal(rule.statusCode, 301);
    assert.match(rule.source, /^\//);
    assert.match(rule.destination, /^\/productDetail\//);
    assert.equal(rule.source.includes("?"), false);
    assert.equal(new URL(rule.destination, base).pathname, rule.destination);
  }
});
