"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { meetsPasswordMinimum } = require("../lib/password-policy");

test("accepts a password matching the email or meeting the usual minimum", () => {
  assert.equal(meetsPasswordMinimum("a@b.co", "a@b.co", 10), true);
  assert.equal(meetsPasswordMinimum("a-sufficient-password", "a@b.co", 10), true);
  assert.equal(meetsPasswordMinimum("short", "a@b.co", 10), false);
});
