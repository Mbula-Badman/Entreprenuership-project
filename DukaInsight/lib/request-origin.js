"use strict";

function isAllowedOrigin(origin, requestHost, forwardedHost, protocol, isProduction) {
  if (!origin) return true;

  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const expectedHost = (forwardedHost || requestHost || "").split(",")[0].trim();
  const expectedProtocol = isProduction ? "https:" : protocol + ":";
  return parsedOrigin.host.toLowerCase() === expectedHost.toLowerCase() &&
    parsedOrigin.protocol === expectedProtocol;
}

module.exports = { isAllowedOrigin };
