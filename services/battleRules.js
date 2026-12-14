"use strict";
/** Pure Math Battle rules (mirrors lib/engine/game.dart). */
const crypto = require("crypto");

const ROUND_MS = 60 * 1000;
const COUNTDOWN_MS = 5 * 1000;
// After the round, how long to wait for a player who never reports back.
const GRACE_MS = 15 * 1000;
const K = 32;
const MAX_SCORE = 60 * 40;
const MAX_ANSWERS = 90;
const EMOTES = 5;

const ADJECTIVES = ["Swift", "Clever", "Brave", "Lucky", "Cosmic", "Sunny", "Mighty", "Happy", "Turbo", "Witty", "Jolly", "Zesty"];
const ANIMALS = ["Fox", "Panda", "Otter", "Falcon", "Koala", "Tiger", "Dolphin", "Owl", "Gecko", "Llama", "Badger", "Lynx"];
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const pick = (a) => a[crypto.randomInt(a.length)];
const randomCode = (n = 6) => Array.from({ length: n }, () => pick(CODE_CHARS)).join("");
const generatedName = () => `${pick(ADJECTIVES)} ${pick(ANIMALS)} ${10 + crypto.randomInt(90)}`;

/** Child safety: other players only ever see names built from the word lists. */
function safeName(name) {
  const m = /^(\w+) (\w+) (\d{2})$/.exec(String(name || ""));
  return m && ADJECTIVES.includes(m[1]) && ANIMALS.includes(m[2]) ? m[0] : null;
}
const safeAvatar = (a) => (/^[a-z]{2,12}$/.test(String(a || "")) ? String(a) : "sprinty");

const levelForRating = (a, b) => Math.min(10, Math.max(1, Math.trunc(((a + b) / 2 - 600) / 100)));
const clampLevel = (l) => Math.min(10, Math.max(1, Math.round(Number(l) || 3)));

function eloDelta(me, opponent, result) {
  const expected = 1 / (1 + Math.pow(10, (opponent - me) / 400));
  return Math.round(K * (result - expected));
}

/** Validates a score report; null when it is not believable. */
function plausible(body) {
  const score = Number(body?.score);
  const correct = Number(body?.correct);
  const answered = Number(body?.answered);
  if (![score, correct, answered].every((n) => Number.isInteger(n) && n >= 0)) return null;
  if (score > MAX_SCORE || answered > MAX_ANSWERS || correct > answered || score > correct * 40) return null;
  return { score, correct, answered };
}

/** Both finished, or the round is long over. */
function readyToSettle(room, nowMs = Date.now()) {
  if (room.status !== "countdown" || room.players.length !== 2 || !room.startAt) return false;
  if (room.players.every((p) => p.finished)) return true;
  return nowMs > new Date(room.startAt).getTime() + ROUND_MS + GRACE_MS;
}

/** Rating changes by battle profile id (ranked rooms only). */
function ratingDeltas(room) {
  if (!room.ranked || room.players.length !== 2) return null;
  const [a, b] = room.players;
  const result = a.score > b.score ? 1 : a.score < b.score ? 0 : 0.5;
  return {
    [a.profileId]: eloDelta(a.rating, b.rating, result),
    [b.profileId]: eloDelta(b.rating, a.rating, 1 - result),
  };
}

/** The room as one of its players sees it. Times are relative: clocks differ. */
function viewFor(room, profileId, nowMs = Date.now()) {
  const card = (p) =>
    p && {
      id: p.profileId,
      name: p.name,
      avatar: p.avatar,
      rating: p.rating,
      score: p.score,
      correct: p.correct,
      answered: p.answered,
      finished: p.finished,
      emote: p.emote,
    };
  const opponent = room.players.find((p) => p.profileId !== profileId);
  const startsInMs = room.startAt ? new Date(room.startAt).getTime() - nowMs : null;
  return {
    id: String(room._id),
    code: room.code,
    status: room.status === "countdown" && startsInMs <= 0 ? "playing" : room.status,
    seed: room.seed,
    level: room.level,
    ranked: room.ranked,
    startsInMs,
    me: card(room.players.find((p) => p.profileId === profileId)),
    opponent: card(opponent) || null,
    ratingDelta: room.ratingDelta?.[profileId] ?? null,
    rematchRoomId: room.rematchRoomId,
    opponentWantsRematch: Boolean(opponent && (room.rematchVotes || []).includes(opponent.profileId)),
  };
}

module.exports = {
  ROUND_MS,
  COUNTDOWN_MS,
  GRACE_MS,
  EMOTES,
  randomCode,
  generatedName,
  safeName,
  safeAvatar,
  levelForRating,
  clampLevel,
  eloDelta,
  plausible,
  readyToSettle,
  ratingDeltas,
  viewFor,
};
