"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getAdminConfig } = require("../lib/admin-config");

test("admin access is disabled when credentials are not configured", () => {
  assert.equal(getAdminConfig({}), null);
  assert.equal(getAdminConfig({ ADMIN_EMAIL: " ", ADMIN_PASSWORD: "" }), null);
});

test("normalizes the configured email without changing the password", () => {
  assert.deepEqual(getAdminConfig({
    ADMIN_EMAIL: " Admin@DukaInsight.com ",
    ADMIN_PASSWORD: "a-unique-admin-password"
  }), {
    email: "admin@dukainsight.com",
    password: "a-unique-admin-password"
  });
});

test("accepts the configured email address as the admin password", () => {
  assert.deepEqual(getAdminConfig({
    ADMIN_EMAIL: "a@b.co",
    ADMIN_PASSWORD: "a@b.co"
  }), {
    email: "a@b.co",
    password: "a@b.co"
  });
});

test("rejects partial, invalid, and weak admin credentials", () => {
  assert.throws(() => getAdminConfig({ ADMIN_EMAIL: "admin@example.com" }), /Set both/);
  assert.throws(() => getAdminConfig({ ADMIN_PASSWORD: "a-unique-admin-password" }), /Set both/);
  assert.throws(() => getAdminConfig({
    ADMIN_EMAIL: "not-an-email",
    ADMIN_PASSWORD: "a-unique-admin-password"
  }), /valid email/);
  assert.throws(() => getAdminConfig({
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "short"
  }), /at least 12 characters/);
  assert.throws(() => getAdminConfig({
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "é".repeat(37)
  }), /72 bytes/);
});
