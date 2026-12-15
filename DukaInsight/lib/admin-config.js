"use strict";

const { meetsPasswordMinimum } = require("./password-policy");

function getAdminConfig(env) {
  const email = (env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = env.ADMIN_PASSWORD || "";
  if (Boolean(email) !== Boolean(password)) {
    throw new Error("Set both ADMIN_EMAIL and ADMIN_PASSWORD to configure the admin account.");
  }
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("ADMIN_EMAIL must be a valid email address.");
  }
  if (!meetsPasswordMinimum(password, (env.ADMIN_EMAIL || "").trim(), 12) || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("ADMIN_PASSWORD must contain at least 12 characters, or match ADMIN_EMAIL, and no more than 72 bytes.");
  }
  return { email, password };
}

module.exports = { getAdminConfig };
