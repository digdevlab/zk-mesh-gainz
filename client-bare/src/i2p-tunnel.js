"use strict";

// I2P SAM v3 tunnel helper for Bare. Uses only bare-tcp (libuv sockets).
// The gateway URL is normally 127.0.0.1; for an I2P-only deployment pass the
// .b32.i2p destination and the gateway Host header through i2pJson().
const tcp = require("bare-tcp");

function onceConnect(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("SAM TCP connect timed out"));
    }, timeoutMs);
    const onConnect = () => {
      cleanup();
      resolve();
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onError);
    };
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

function createLineReader(socket) {
  let buffer = Buffer.alloc(0);
  let failure = null;
  const waiters = [];

  const flush = () => {
    while (waiters.length > 0) {
      const newline = buffer.indexOf(0x0a);
      if (newline === -1) return;
      const line = buffer.subarray(0, newline).toString("utf8").replace(/\r$/, "");
      buffer = buffer.subarray(newline + 1);
      waiters.shift().resolve(line);
    }
  };
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    flush();
  };
  const onError = (error) => {
    failure = error;
    while (waiters.length > 0) waiters.shift().reject(error);
  };
  const onClose = () => {
    if (!failure) failure = new Error("SAM socket closed before reply");
    while (waiters.length > 0) waiters.shift().reject(failure);
  };
  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", onClose);

  return {
    nextLine(timeoutMs = 15_000) {
      if (failure) return Promise.reject(failure);
      const newline = buffer.indexOf(0x0a);
      if (newline !== -1) {
        const line = buffer.subarray(0, newline).toString("utf8").replace(/\r$/, "");
        buffer = buffer.subarray(newline + 1);
        return Promise.resolve(line);
      }
      return new Promise((resolve, reject) => {
        const waiter = { resolve, reject };
        waiters.push(waiter);
        setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) {
            waiters.splice(index, 1);
            reject(new Error("SAM reply timed out"));
          }
        }, timeoutMs);
      });
    },
    detach() {
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
      const remainder = buffer;
      buffer = Buffer.alloc(0);
      return remainder;
    },
  };
}

function parseSamReply(line) {
  const fields = {};
  for (const match of line.matchAll(/([A-Z]+)=("([^"]*)"|\S+)/g)) {
    fields[match[1]] = match[3] !== undefined ? match[3] : match[2];
  }
  return fields;
}

/**
 * Open a byte stream to an I2P destination through the SAM v3 bridge.
 * @param {{samHost?: string, samPort?: number, destination: string, timeoutMs?: number}} options
 */
async function openSamStream({
  samHost = "127.0.0.1",
  samPort = 4447,
  destination,
  timeoutMs = 20_000,
}) {
  if (!destination) throw new Error("I2P destination is required");
  const socket = tcp.createConnection({ host: samHost, port: samPort });
  await onceConnect(socket, timeoutMs);
  const reader = createLineReader(socket);
  try {
    socket.write("HELLO VERSION MIN=3.0 MAX=3.3\n");
    const hello = parseSamReply(await reader.nextLine(timeoutMs));
    if (hello.RESULT !== "OK") throw new Error(`SAM HELLO failed: ${hello.MESSAGE || hello.RESULT}`);

    const id = `zkm${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    socket.write(`STREAM CONNECT ID=${id} DESTINATION="${destination}" SILENT=false\n`);
    const status = parseSamReply(await reader.nextLine(timeoutMs));
    if (status.RESULT !== "OK") throw new Error(`SAM STREAM CONNECT failed: ${status.MESSAGE || status.RESULT}`);
    const leftover = reader.detach();
    return { socket, leftover, sessionId: id };
  } catch (error) {
    try {
      socket.destroy();
    } catch {}
    throw error;
  }
}

function readRawHttpResponse(socket, leftover, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = leftover && leftover.length ? Buffer.from(leftover) : Buffer.alloc(0);
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
      if (error) reject(error);
      else resolve(value);
    };
    const tryParse = () => {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return false;
      const headerText = buffer.subarray(0, headerEnd).toString("utf8");
      const lines = headerText.split("\r\n");
      const statusMatch = /^HTTP\/\d\.\d\s+(\d+)/.exec(lines[0] || "");
      if (!statusMatch) throw new Error("invalid HTTP response from I2P destination");
      const headers = {};
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(":");
        if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }
      const length = headers["content-length"] ? Number(headers["content-length"]) : null;
      if (length !== null && buffer.length - (headerEnd + 4) < length) return false;
      const body = buffer.subarray(headerEnd + 4, length === null ? undefined : headerEnd + 4 + length);
      finish(null, { status: Number(statusMatch[1]), headers, body: Buffer.from(body).toString("utf8") });
      return true;
    };
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
      try {
        if (tryParse()) return;
      } catch (error) {
        finish(error);
      }
    };
    const onError = (error) => finish(error);
    const onClose = () => {
      try {
        if (!tryParse()) finish(null, { status: 0, headers: {}, body: buffer.toString("utf8") });
      } catch (error) {
        finish(error);
      }
    };
    const timer = setTimeout(() => finish(new Error("I2P HTTP response timed out")), timeoutMs);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    try {
      if (tryParse()) return;
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * Send one HTTP/1.1 request over an I2P SAM stream and return parsed JSON.
 * @param {{destination: string, samHost?: string, samPort?: number, hostHeader?: string,
 *          path?: string, method?: string, headers?: Record<string,string>, body?: unknown,
 *          timeoutMs?: number}} options
 */
async function i2pJson(options) {
  const { socket, leftover, sessionId } = await openSamStream(options);
  const timeoutMs = options.timeoutMs || 45_000;
  try {
    const payload = options.body === undefined ? null : JSON.stringify(options.body);
    const headers = {
      host: options.hostHeader || options.destination,
      connection: "close",
      accept: "application/json",
      ...(options.headers || {}),
    };
    if (payload !== null) {
      headers["content-type"] = "application/json";
      headers["content-length"] = Buffer.byteLength(payload);
    }
    const path = options.path || "/";
    const request = [
      `${options.method || "GET"} ${path} HTTP/1.1`,
      ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
      "",
      payload || "",
    ].join("\r\n");
    const responsePromise = readRawHttpResponse(socket, leftover, timeoutMs);
    socket.write(request);
    const response = await responsePromise;
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`I2P HTTP ${response.status}: ${response.body.slice(0, 300)}`);
    }
    return JSON.parse(response.body);
  } finally {
    try {
      socket.destroy();
    } catch {}
  }
}

module.exports = { openSamStream, i2pJson, sessionIdHint: "SAMv3" };
