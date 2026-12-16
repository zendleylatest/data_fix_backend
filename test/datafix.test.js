const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { parseBytes, createLimiter } = require("../services/speedTestService");
const { sanitizeBatch, buildFunnel } = require("../services/datafixAnalyticsService");
const { sanitizeConfig, merged, DEFAULTS } = require("../services/datafixConfigService");

test("parseBytes clamps to the cap and treats garbage as zero", () => {
  assert.equal(parseBytes("1000", 5000), 1000);
  assert.equal(parseBytes("999999999", 5000), 5000);
  assert.equal(parseBytes("-4", 5000), 0);
  assert.equal(parseBytes("abc", 5000), 0);
  assert.equal(parseBytes(undefined, 5000), 0);
});

test("limiter enforces request and byte budgets, then recovers", () => {
  let t = 0;
  const lim = createLimiter(() => ({ windowMs: 1000, maxBytesPerWindow: 100, maxRequestsPerWindow: 3 }), () => t);
  assert.equal(lim.take("a", 60).ok, true);
  assert.equal(lim.take("a", 60).ok, false); // 120 > 100
  assert.equal(lim.take("b", 60).ok, true); // other client unaffected
  assert.equal(lim.take("a", 10).ok, true);
  assert.equal(lim.take("a", 10).ok, true);
  const blocked = lim.take("a", 0); // 3 requests used
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSec >= 1);
  t = 1500;
  assert.equal(lim.take("a", 60).ok, true);
});

test("sanitizeBatch keeps only whitelisted events and coarse variants", () => {
  const { platform, events } = sanitizeBatch({
    platform: "ios",
    events: [
      { name: "paywall_viewed" },
      { name: "purchase_verified", variant: "yearly", count: 2 },
      { name: "purchase_verified", variant: "alice@example.com" },
      { name: "screenshot_text", variant: "wifi" },
      "action_completed",
      { name: "reading_added", count: 9999 },
    ],
  });
  assert.equal(platform, "ios");
  assert.deepEqual(events.map((e) => [e.name, e.variant, e.count]), [
    ["paywall_viewed", "", 1],
    ["purchase_verified", "yearly", 2],
    ["purchase_verified", "", 1],
    ["action_completed", "", 1],
    ["reading_added", "", 50],
  ]);
  assert.equal(sanitizeBatch({ platform: "weird", events: "x" }).platform, "unknown");
  assert.equal(sanitizeBatch({ events: Array(100).fill("paywall_viewed") }).events.length, 25);
});

test("buildFunnel reports step and overall conversion", () => {
  const f = buildFunnel({ welcome_viewed: 200, questionnaire_started: 100, paywall_viewed: 20, purchase_verified: 5 });
  assert.equal(f[0].fromStart, 100);
  assert.equal(f[1].fromPrevious, 50);
  const paid = f.find((s) => s.name === "purchase_verified");
  assert.equal(paid.count, 5);
  assert.equal(paid.fromStart, 2.5);
  assert.equal(f.find((s) => s.name === "plan_previewed").fromPrevious, null); // previous step has no data
});

test("config sanitising rejects bad input and caps above the server ceilings", () => {
  assert.deepEqual(sanitizeConfig({ rulesVersion: 3, junk: 1 }), { rulesVersion: 3 });
  assert.throws(() => sanitizeConfig({ rulesVersion: 0 }));
  assert.throws(() => sanitizeConfig({ minSupportedVersion: "v2" }));
  assert.throws(() => sanitizeConfig({ speedTest: { caps: { standard: { down: 999999999, up: 1 } } } }));
  const ok = sanitizeConfig({ speedTest: { caps: { lowData: { down: 2000000, up: 500000 } } } });
  assert.equal(ok.speedTest.caps.lowData.down, 2000000);
  assert.equal(ok.speedTest.caps.standard.down, 25000000);
  assert.equal(merged({ rulesVersion: 4 }).rulesVersion, 4);
  assert.equal(merged(null).minSupportedVersion, DEFAULTS.minSupportedVersion);
});

test("speed-test endpoints stream exactly the capped bytes and refuse oversize uploads", async () => {
  process.env.SPEED_MAX_DOWN_BYTES = "200000";
  process.env.SPEED_MAX_UP_BYTES = "50000";
  process.env.SPEED_MAX_BYTES_PER_WINDOW = "100000000";
  delete require.cache[require.resolve("../routes/speedTestRoutes")];
  const router = require("../routes/speedTestRoutes");
  const app = express();
  app.use(router);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ping = await fetch(`${base}/__down?bytes=0`);
    assert.equal(ping.status, 200);
    assert.equal((await ping.arrayBuffer()).byteLength, 0);

    const small = await fetch(`${base}/__down?bytes=100000`);
    assert.equal((await small.arrayBuffer()).byteLength, 100000);

    const big = await fetch(`${base}/__down?bytes=999999999`);
    assert.equal((await big.arrayBuffer()).byteLength, 200000); // clamped to the cap

    const up = await fetch(`${base}/__up`, { method: "POST", body: new Uint8Array(40000) });
    assert.deepEqual(await up.json(), { received: 40000 });

    const tooBig = await fetch(`${base}/__up`, { method: "POST", body: new Uint8Array(60000) });
    assert.equal(tooBig.status, 413);

    const health = await fetch(`${base}/api/speedtest/ping`);
    assert.equal((await health.json()).ok, true);
  } finally {
    server.close();
    delete process.env.SPEED_MAX_DOWN_BYTES;
    delete process.env.SPEED_MAX_UP_BYTES;
    delete process.env.SPEED_MAX_BYTES_PER_WINDOW;
  }
});

const { sanitizeRequest, buildMessages, parsePlan } = require("../services/datafixPlanService");

test("plan request keeps only known answer ids and modules", () => {
  const r = sanitizeRequest({
    problems: ["slow", "hack", "slow"],
    frequency: "daily",
    activities: ["video", "<script>"],
    experience: "nope",
    goals: ["save"],
    modules: ["speed", "audit", "evil", "usage", "fixing", "budget", "alerts"],
  });
  assert.deepEqual(r.answers.problems, ["slow"]);
  assert.equal(r.answers.experience, null);
  assert.deepEqual(r.answers.activities, ["video"]);
  assert.deepEqual(r.modules, ["speed", "audit", "usage", "fixing", "budget"]);
  assert.equal(r.empty, false);
  assert.equal(sanitizeRequest({}).empty, true);
});

test("plan prompt contains only the fixed labels, never raw input", () => {
  const msgs = buildMessages(sanitizeRequest({ problems: ["slow"], modules: ["speed", "audit"] }));
  assert.match(msgs[1].content, /slow or unstable internet/);
  assert.match(msgs[0].content, /Never invent numbers/);
});

test("parsePlan rejects unusable model output and filters unknown modules", () => {
  const mods = ["speed", "audit", "usage"];
  assert.equal(parsePlan("not json", mods), null);
  assert.equal(parsePlan(JSON.stringify({ summary: "x", areas: [{ moduleId: "speed", reason: "ok reason" }] }), mods), null);
  const ok = parsePlan(JSON.stringify({
    summary: "Your answers point to slow internet first.",
    areas: [
      { moduleId: "audit", reason: "Check the settings behind slow internet." },
      { moduleId: "hacker", reason: "ignored" },
      { moduleId: "speed", reason: "Measure how slow it really is." },
    ],
    firstStep: "Run a low-data speed test.",
  }), mods);
  assert.deepEqual(ok.areas.map((a) => a.moduleId), ["speed", "audit"]);
  assert.equal(ok.firstStep, "Run a low-data speed test.");
});
