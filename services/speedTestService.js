"use strict";
/**
 * Bounded speed-test endpoint for the DataFix app (PRD: "Test infrastructure
 * and cost"). The app never downloads or uploads more than the cap of the mode
 * the person picked, and the server enforces the same ceilings plus a per-IP
 * budget, so it cannot be used as a free bandwidth source.
 */

const MODES = Object.freeze({
  connectivity: { down: 0, up: 0 },
  lowData: { down: 3_000_000, up: 1_000_000 },
  standard: { down: 25_000_000, up: 8_000_000 },
});

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

const limits = () => ({
  maxDown: num(process.env.SPEED_MAX_DOWN_BYTES, MODES.standard.down),
  maxUp: num(process.env.SPEED_MAX_UP_BYTES, MODES.standard.up),
  windowMs: num(process.env.SPEED_WINDOW_MS, 10 * 60 * 1000),
  maxBytesPerWindow: num(process.env.SPEED_MAX_BYTES_PER_WINDOW, 150_000_000),
  maxRequestsPerWindow: num(process.env.SPEED_MAX_REQUESTS_PER_WINDOW, 120),
});

/** "bytes" query value to an integer in [0, max]; garbage becomes 0. */
function parseBytes(raw, max) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}

/** Per-key (IP) request and byte budget over a sliding window. */
function createLimiter(getLimits = limits, now = () => Date.now()) {
  const hits = new Map(); // key -> [{ at, bytes }]
  const prune = (key, t, windowMs) => {
    const list = (hits.get(key) || []).filter((h) => t - h.at < windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };
  return {
    /** Returns { ok } or { ok:false, retryAfterSec }. Reserves the bytes when ok. */
    take(key, bytes = 0) {
      const l = getLimits();
      const t = now();
      const list = prune(key, t, l.windowMs);
      const used = list.reduce((a, h) => a + h.bytes, 0);
      if (list.length >= l.maxRequestsPerWindow || used + bytes > l.maxBytesPerWindow) {
        const oldest = list[0]?.at ?? t;
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((oldest + l.windowMs - t) / 1000)) };
      }
      list.push({ at: t, bytes });
      hits.set(key, list);
      return { ok: true };
    },
    size: () => hits.size,
    sweep() {
      const l = getLimits();
      const t = now();
      for (const k of [...hits.keys()]) prune(k, t, l.windowMs);
    },
  };
}

module.exports = { MODES, limits, parseBytes, createLimiter };
