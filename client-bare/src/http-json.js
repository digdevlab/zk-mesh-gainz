"use strict";

// Minimal JSON-over-HTTP helper built only on Bare's built-in HTTP modules.
const http = require("bare-http1");

function transportFor(protocol) {
  if (protocol === "https:") {
    // Loaded lazily so a plain localhost setup needs no TLS module.
    return require("bare-https");
  }
  return http;
}

function httpJson(urlString, options = {}) {
  const url = new URL(urlString);
  const transport = transportFor(url.protocol);
  const body = options.body === undefined ? null : JSON.stringify(options.body);
  const headers = {
    accept: "application/json",
    ...(options.headers || {}),
  };
  if (body !== null) {
    headers["content-type"] = "application/json";
    headers["content-length"] = Buffer.byteLength(body);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: options.method || "GET",
        headers,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let payload = null;
          if (text.length > 0) {
            try {
              payload = JSON.parse(text);
            } catch {
              payload = { raw: text };
            }
          }
          const status = response.statusCode || 0;
          if (status < 200 || status >= 300) {
            const error = new Error(
              (payload && payload.error) || `HTTP ${status} from ${url.pathname}`,
            );
            error.status = status;
            error.payload = payload;
            finish(reject, error);
            return;
          }
          finish(resolve, payload);
        });
        response.on("error", (error) => finish(reject, error));
      },
    );

    const timer = setTimeout(() => {
      try {
        request.destroy();
      } catch {}
      finish(reject, new Error(`request timed out: ${url.pathname}`));
    }, options.timeoutMs || 60_000);

    request.on("error", (error) => finish(reject, error));
    if (body !== null) request.write(body);
    request.end();
  });
}

module.exports = { httpJson };
