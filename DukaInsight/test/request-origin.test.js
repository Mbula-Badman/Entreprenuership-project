"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isAllowedOrigin } = require("../lib/request-origin");

test("accepts same-origin requests behind a production proxy", () => {
  assert.equal(isAllowedOrigin(
    "https://duka-insight.vercel.app",
    "internal-function-host",
    "duka-insight.vercel.app",
    "http",
    true
  ), true);
});

test("rejects malformed, cross-host, and insecure production origins", () => {
  assert.equal(isAllowedOrigin("not a URL", "duka-insight.vercel.app", "", "https", true), false);
  assert.equal(isAllowedOrigin("https://attacker.example", "duka-insight.vercel.app", "", "https", true), false);
  assert.equal(isAllowedOrigin("http://duka-insight.vercel.app", "duka-insight.vercel.app", "", "https", true), false);
});

test("allows requests without an Origin header and checks the local protocol", () => {
  assert.equal(isAllowedOrigin(undefined, "localhost:3000", "", "http", false), true);
  assert.equal(isAllowedOrigin("http://localhost:3000", "localhost:3000", "", "http", false), true);
  assert.equal(isAllowedOrigin("https://localhost:3000", "localhost:3000", "", "http", false), false);
});
