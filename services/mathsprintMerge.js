"use strict";
/**
 * Merging two copies of an account's MathSprint data (two devices, or one that
 * was offline). The data is what the app keeps under `save.mathsprint`:
 *   { v, settings, profiles: [PlayerProfile], deletedProfiles: [id] }
 * (see lib/data/models.dart). Anything earned is combined from both copies;
 * choices (settings, name, avatar) follow the newer copy.
 */

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const obj = (v) => (isObj(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const union = (a, b) => [...new Set([...list(a), ...list(b)])];

function maxMap(a, b) {
  const out = { ...obj(a) };
  for (const [k, v] of Object.entries(obj(b))) out[k] = Math.max(num(out[k]), num(v));
  return out;
}

/** Best stars per Adventure stage (-1 = not played). */
function mergeStars(a, b) {
  const out = {};
  for (const world of union(Object.keys(obj(a)), Object.keys(obj(b)))) {
    const x = list(obj(a)[world]);
    const y = list(obj(b)[world]);
    out[world] = Array.from({ length: Math.max(x.length, y.length) }, (_, i) =>
      Math.max(num(x[i], -1), num(y[i], -1))
    );
  }
  return out;
}

const COUNTERS = ["answered", "correct", "rounds", "perfect", "bestStreak", "hints"];
const MAX_MAPS = [
  "bestScores",
  "secondsByDay",
  "answersByDay",
  "arcadeBest",
  "arcadePlays",
  "similar",
  "bonus",
];

function mergeProfile(older, newer) {
  const out = { ...older, ...newer };
  for (const k of COUNTERS) out[k] = Math.max(num(older[k]), num(newer[k]));
  for (const k of MAX_MAPS) out[k] = maxMap(older[k], newer[k]);
  out.adventure = mergeStars(older.adventure, newer.adventure);
  out.bosses = union(older.bosses, newer.bosses);
  out.chars = union(older.chars, newer.chars);
  out.seenChars = union(older.seenChars, newer.seenChars);
  // The Daily puzzle counts once: a day already recorded is never replaced.
  out.daily = { ...obj(newer.daily), ...obj(older.daily) };
  // The learning model and battle record only move forward: keep whichever
  // copy has seen more.
  out.learn = num(obj(older.learn).qCount) > num(obj(newer.learn).qCount) ? older.learn : newer.learn;
  out.battle = num(obj(older.battle).played) > num(obj(newer.battle).played) ? older.battle : newer.battle;
  return out;
}

/** [existing] is the stored copy, [incoming] the one being saved. */
function mergeMathSprint(existing, incoming, incomingNewer = true) {
  if (!isObj(existing)) return incoming;
  if (!isObj(incoming)) return existing;
  const [older, newer] = incomingNewer ? [existing, incoming] : [incoming, existing];
  const deleted = union(existing.deletedProfiles, incoming.deletedProfiles);

  const byId = new Map();
  for (const p of list(older.profiles)) if (isObj(p)) byId.set(p.id, p);
  for (const p of list(newer.profiles)) {
    if (!isObj(p)) continue;
    byId.set(p.id, byId.has(p.id) ? mergeProfile(byId.get(p.id), p) : p);
  }
  const profiles = [...byId.values()].filter((p) => !deleted.includes(p.id));

  const settings = { ...obj(older.settings), ...obj(newer.settings) };
  if (profiles.length && !profiles.some((p) => p.id === settings.active)) settings.active = profiles[0].id;

  return { ...older, ...newer, settings, profiles, deletedProfiles: deleted };
}

module.exports = { mergeMathSprint, mergeProfile };
