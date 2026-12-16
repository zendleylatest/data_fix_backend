"use strict";
const { MODES } = require("./speedTestService");

/** What the app uses when the server has nothing newer. */
const DEFAULTS = Object.freeze({
  // Bumped when the bundled fix-action / audit library changes materially.
  rulesVersion: 1,
  minSupportedVersion: "1.0.0",
  speedTest: { caps: MODES },
  announcement: { active: false, title: "", body: "" },
  // Fix actions the app should hide or relabel after an iOS / app update.
  disabledActionIds: [],
});

const isStr = (v, max) => typeof v === "string" && v.length <= max;

/**
 * Validates an admin update and returns only known keys. Throws Error with a
 * readable message so a bad edit never reaches the app.
 */
function sanitizeConfig(input) {
  const out = {};
  if (input == null || typeof input !== "object") throw new Error("Body must be an object");
  if ("rulesVersion" in input) {
    const n = Number(input.rulesVersion);
    if (!Number.isInteger(n) || n < 1) throw new Error("rulesVersion must be a positive integer");
    out.rulesVersion = n;
  }
  if ("minSupportedVersion" in input) {
    if (!/^\d+\.\d+\.\d+$/.test(String(input.minSupportedVersion))) throw new Error("minSupportedVersion must look like 1.2.3");
    out.minSupportedVersion = String(input.minSupportedVersion);
  }
  if ("announcement" in input) {
    const a = input.announcement || {};
    if (!isStr(a.title ?? "", 80) || !isStr(a.body ?? "", 400)) throw new Error("announcement title max 80 and body max 400 characters");
    out.announcement = { active: a.active === true, title: a.title ?? "", body: a.body ?? "" };
  }
  if ("disabledActionIds" in input) {
    if (!Array.isArray(input.disabledActionIds) || input.disabledActionIds.some((x) => !isStr(x, 60))) {
      throw new Error("disabledActionIds must be an array of short strings");
    }
    out.disabledActionIds = [...new Set(input.disabledActionIds)].slice(0, 200);
  }
  if ("speedTest" in input) {
    const caps = input.speedTest?.caps || {};
    const clean = {};
    for (const mode of ["lowData", "standard"]) {
      const c = caps[mode];
      if (!c) continue;
      const down = Number(c.down);
      const up = Number(c.up);
      // Never advertise more than the server will serve.
      if (!(down >= 0 && down <= MODES.standard.down) || !(up >= 0 && up <= MODES.standard.up)) {
        throw new Error(`${mode} caps must stay within the server ceilings`);
      }
      clean[mode] = { down: Math.floor(down), up: Math.floor(up) };
    }
    out.speedTest = { caps: { ...MODES, ...clean } };
  }
  return out;
}

const merged = (stored) => ({ ...DEFAULTS, ...(stored || {}) });

module.exports = { DEFAULTS, sanitizeConfig, merged };
