"use strict";
const express = require("express");
const crypto = require("crypto");
const { limits, parseBytes, createLimiter, MODES } = require("../services/speedTestService");

const router = express.Router();
const limiter = createLimiter();
setInterval(() => limiter.sweep(), 5 * 60 * 1000).unref();

// One random block reused for every response (random bytes do not compress).
const BLOCK = crypto.randomBytes(64 * 1024);

function noStore(res) {
  res.set({
    "Cache-Control": "no-store, no-transform",
    "Content-Encoding": "identity",
    "Access-Control-Allow-Origin": "*",
  });
}

function download(req, res) {
  const max = limits().maxDown;
  const bytes = parseBytes(req.query.bytes, max);
  const gate = limiter.take(req.ip, bytes);
  if (!gate.ok) {
    res.set("Retry-After", String(gate.retryAfterSec));
    return res.status(429).json({ error: "Too many speed tests. Try again later." });
  }
  noStore(res);
  res.set({ "Content-Type": "application/octet-stream", "Content-Length": String(bytes) });
  if (bytes === 0) return res.status(200).end();

  let sent = 0;
  const pump = () => {
    while (sent < bytes) {
      const n = Math.min(BLOCK.length, bytes - sent);
      sent += n;
      if (!res.write(n === BLOCK.length ? BLOCK : BLOCK.subarray(0, n))) {
        res.once("drain", pump);
        return;
      }
    }
    res.end();
  };
  res.on("close", () => { sent = bytes; }); // client cancelled: stop writing
  pump();
}

function upload(req, res) {
  const max = limits().maxUp;
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) {
    return res.status(413).json({ error: "Upload larger than the test cap", maxBytes: max });
  }
  const gate = limiter.take(req.ip, Number.isFinite(declared) ? declared : max);
  if (!gate.ok) {
    res.set("Retry-After", String(gate.retryAfterSec));
    return res.status(429).json({ error: "Too many speed tests. Try again later." });
  }
  noStore(res);
  let received = 0;
  let aborted = false;
  req.on("data", (chunk) => {
    received += chunk.length; // counted and discarded, never stored
    if (received > max && !aborted) {
      aborted = true;
      res.status(413).json({ error: "Upload larger than the test cap", maxBytes: max });
      req.destroy();
    }
  });
  req.on("end", () => { if (!aborted) res.json({ received }); });
  req.on("error", () => {});
}

const health = (req, res) => { noStore(res); res.json({ ok: true, at: Date.now() }); };
const config = (req, res) => {
  noStore(res);
  const l = limits();
  res.json({ modes: MODES, maxDownBytes: l.maxDown, maxUpBytes: l.maxUp });
};

// Cloudflare-compatible paths (what the app's SPEED_TEST_URL expects) ...
router.get("/__down", download);
router.post("/__up", upload);
router.get("/__health", health);
// ... and the same under /api/speedtest.
router.get("/api/speedtest/down", download);
router.post("/api/speedtest/up", upload);
router.get("/api/speedtest/ping", health);
router.get("/api/speedtest/config", config);

module.exports = router;
