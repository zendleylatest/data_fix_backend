"use strict";
/**
 * Privacy-first product analytics for DataFix (PRD: "Conversion & retention
 * measurements"). Only whitelisted event names and a coarse variant are
 * accepted, and only daily counters are stored: no user id, no device id, no
 * IP, no screenshot content and no usage values.
 */

// Funnel order, used by the admin report.
const FUNNEL = Object.freeze([
  "welcome_viewed",
  "questionnaire_started",
  "questionnaire_completed",
  "plan_previewed",
  "locked_tool_tapped",
  "paywall_viewed",
  "purchase_verified",
  "first_action_completed",
]);

const OTHER_EVENTS = Object.freeze([
  "questionnaire_skipped",
  "purchase_restored",
  "reading_added",
  "screenshot_import_confirmed",
  "audit_completed",
  "action_completed",
  "speed_test_completed",
  "budget_saved",
  "alert_enabled",
  "report_shared",
  "renewed",
  "repeat_audit",
]);

const EVENTS = new Set([...FUNNEL, ...OTHER_EVENTS]);
// Coarse category only (plan mix, source, network kind). Anything else is dropped.
const VARIANTS = new Set(["", "monthly", "yearly", "wifi", "cellular", "manual", "screenshot", "balance"]);
const PLATFORMS = new Set(["ios", "android", "amazon", "unknown"]);
const MAX_EVENTS_PER_REQUEST = 25;

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

/** Raw request body to clean { name, variant, count } entries and a platform. */
function sanitizeBatch(body) {
  const platform = PLATFORMS.has(String(body?.platform)) ? String(body.platform) : "unknown";
  const raw = Array.isArray(body?.events) ? body.events.slice(0, MAX_EVENTS_PER_REQUEST) : [];
  const events = [];
  for (const e of raw) {
    const name = typeof e === "string" ? e : e?.name;
    if (!EVENTS.has(name)) continue;
    let variant = typeof e === "object" && typeof e?.variant === "string" ? e.variant : "";
    if (!VARIANTS.has(variant)) variant = "";
    const count = typeof e === "object" ? Math.min(Math.max(Math.floor(Number(e?.count)) || 1, 1), 50) : 1;
    events.push({ name, variant, count });
  }
  return { platform, events };
}

/** Funnel with step-to-step and overall conversion from per-event totals. */
function buildFunnel(totals) {
  const first = totals[FUNNEL[0]] || 0;
  return FUNNEL.map((name, i) => {
    const count = totals[name] || 0;
    const prev = i === 0 ? null : totals[FUNNEL[i - 1]] || 0;
    return {
      name,
      count,
      fromPrevious: prev ? Math.round((count / prev) * 1000) / 10 : null,
      fromStart: first ? Math.round((count / first) * 1000) / 10 : null,
    };
  });
}

module.exports = { FUNNEL, EVENTS, VARIANTS, MAX_EVENTS_PER_REQUEST, dayKey, sanitizeBatch, buildFunnel };
