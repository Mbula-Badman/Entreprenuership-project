"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { meetsPasswordMinimum } = require("../lib/password-policy");

test("accepts a password matching the email or meeting the usual minimum", () => {
  assert.equal(meetsPasswordMinimum("a@b.co", "a@b.co", 10), true);
  assert.equal(meetsPasswordMinimum("a-sufficient-password", "a@b.co", 10), true);
  assert.equal(meetsPasswordMinimum("short", "a@b.co", 10), false);
});

test("supports the longer minimum used for administrator passwords", () => {
  assert.equal(meetsPasswordMinimum("twelve-chars", "admin@example.com", 12), true);
  assert.equal(meetsPasswordMinimum("eleven-char", "admin@example.com", 12), false);
  assert.equal(meetsPasswordMinimum("admin@example.com", "admin@example.com", 12), true);
});
