"use strict";

// Fetch a sealed vault blob into ephemeral RAM. The Bare client never reads a
// .env file and never writes secrets to disk. In production the gateway proxies
// a Nillion retrieve operation; in a local demo it may return an explicit 501.
const { httpJson } = require("./http-json");

/**
 * @param {{gatewayUrl: string, storeId: string, names?: string[], timeoutMs?: number}} options
 * @returns {Promise<Record<string, unknown>>}
 */
async function fetchVaultBlob({ gatewayUrl, storeId, names, timeoutMs = 30_000 }) {
  const base = String(gatewayUrl).replace(/\/$/, "");
  const response = await httpJson(`${base}/v1/vault/fetch`, {
    method: "POST",
    body: { store_id: storeId, names: names || [] },
    timeoutMs,
  });
  const secrets = response && response.secrets ? response.secrets : response;
  return secrets || {};
}

/**
 * Return only the requested named values and drop the rest from this frame.
 * Values stay in memory and are never persisted by this module.
 */
function pickSecrets(values, names) {
  const picked = {};
  for (const name of names || []) {
    if (values && Object.prototype.hasOwnProperty.call(values, name)) {
      picked[name] = values[name];
    }
  }
  return picked;
}

module.exports = { fetchVaultBlob, pickSecrets };
