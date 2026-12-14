const test = require("node:test");
const assert = require("node:assert/strict");

const { mergeMathSprint } = require("../services/mathsprintMerge");
const { mergeSave } = require("../services/gameProgressMerge");
const rules = require("../services/battleRules");

const profile = (over = {}) => ({
  id: "p1", name: "Maya", answered: 0, learn: { qCount: 0 }, battle: { played: 0 },
  adventure: {}, bosses: [], chars: [], daily: {}, arcadeBest: {}, ...over,
});
const data = (profiles, over = {}) => ({ v: 1, settings: { active: "p1" }, profiles, deletedProfiles: [], ...over });

test("merge keeps what was earned on either device", () => {
  const a = data([profile({ answered: 40, learn: { qCount: 40 }, adventure: { island: [3, -1] }, chars: ["pip"], arcadeBest: { merge: 90 }, daily: { "2026-11-01": { c: 9 } } })]);
  const b = data([profile({ name: "May", answered: 12, learn: { qCount: 12 }, adventure: { island: [1, 2] }, bosses: ["island"], arcadeBest: { merge: 30 }, daily: { "2026-11-01": { c: 10 }, "2026-11-02": { c: 7 } } })]);
  const p = mergeMathSprint(a, b, true).profiles[0];
  assert.equal(p.name, "May");
  assert.equal(p.answered, 40);
  assert.equal(p.learn.qCount, 40);
  assert.deepEqual(p.adventure.island, [3, 2]);
  assert.deepEqual(p.chars, ["pip"]);
  assert.deepEqual(p.bosses, ["island"]);
  assert.equal(p.arcadeBest.merge, 90);
  assert.equal(p.daily["2026-11-01"].c, 9, "the first Daily result stands");
  assert.equal(p.daily["2026-11-02"].c, 7);
});

test("merge adds new players and never revives deleted ones", () => {
  const a = data([profile(), profile({ id: "p2" })]);
  const b = data([profile(), profile({ id: "p3" })], { deletedProfiles: ["p2"], settings: { active: "p2" } });
  const out = mergeMathSprint(a, b, true);
  assert.deepEqual(out.profiles.map((p) => p.id), ["p1", "p3"]);
  assert.equal(out.settings.active, "p1");
});

test("a save without MathSprint data keeps the stored copy", () => {
  const stored = { mathsprint: data([profile()]) };
  assert.equal(mergeSave(stored, {}, true).mathsprint.profiles.length, 1);
});

test("battle names and reports are validated", () => {
  assert.equal(rules.safeName("Swift Otter 42"), "Swift Otter 42");
  assert.equal(rules.safeName("my real name"), null);
  assert.ok(rules.plausible({ score: 120, correct: 8, answered: 10 }));
  assert.equal(rules.plausible({ score: 999999, correct: 8, answered: 10 }), null);
  assert.equal(rules.plausible({ score: 10, correct: 11, answered: 10 }), null);
});

test("rooms settle when both finish or the round times out", () => {
  const start = Date.now();
  const room = { status: "countdown", ranked: true, startAt: new Date(start), players: [
    { profileId: "a", rating: 1000, score: 100, finished: true },
    { profileId: "b", rating: 1000, score: 40, finished: false },
  ] };
  assert.equal(rules.readyToSettle(room, start + 1000), false);
  assert.equal(rules.readyToSettle(room, start + rules.ROUND_MS + rules.GRACE_MS + 1), true);
  assert.deepEqual(rules.ratingDeltas(room), { a: 16, b: -16 });
});

test("each player sees the room from their own side", () => {
  const room = { _id: "r", status: "countdown", startAt: new Date(Date.now() - 1), players: [{ profileId: "a" }, { profileId: "b" }], rematchVotes: ["b"], ratingDelta: { a: 5 } };
  const view = rules.viewFor(room, "a");
  assert.equal(view.status, "playing");
  assert.equal(view.opponent.id, "b");
  assert.equal(view.opponentWantsRematch, true);
  assert.equal(view.ratingDelta, 5);
});
