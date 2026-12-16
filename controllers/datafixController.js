const DatafixEvent = require("../models/datafixEventModel");
const DatafixConfig = require("../models/datafixConfigModel");
const { sanitizeBatch, buildFunnel, dayKey, FUNNEL, EVENTS } = require("../services/datafixAnalyticsService");
const { sanitizeConfig, merged } = require("../services/datafixConfigService");
const { createLimiter } = require("../services/speedTestService");
const OpenAI = require("openai");
const ChatUsage = require("../models/chatUsageModel");
const { getOpenAiApiKey } = require("./../services/openAiKeyService");
const { recordOpenAiUsage } = require("../services/openAiUsageService");
const { sanitizeRequest, buildMessages, parsePlan } = require("../services/datafixPlanService");

const PLAN_PER_DAY = Number(process.env.DATAFIX_PLAN_PER_DAY || 12);
const PLAN_MODEL = () => (process.env.DATAFIX_PLAN_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini").trim();

/** POST /api/datafix/plan (auth) - AI wording for the rule-ranked areas. */
async function postPlan(req, res) {
  const user = req.authUser;
  const { answers, modules, empty } = sanitizeRequest(req.body);
  if (empty || modules.length < 2) {
    return res.status(400).json({ error: "Send the questionnaire answers and the ranked modules." });
  }
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const used = await ChatUsage.countDocuments({ userId: user._id, requestType: "datafix-plan", createdAt: { $gte: since } });
    if (used >= PLAN_PER_DAY) {
      return res.status(429).json({ error: "Plan limit reached for today. Try again tomorrow." });
    }
    const key = await getOpenAiApiKey();
    if (!key) return res.status(503).json({ error: "Plan service is not configured." });
    const completion = await new OpenAI({ apiKey: key, timeout: 20000, maxRetries: 1 }).chat.completions.create({
      model: PLAN_MODEL(),
      temperature: 0.4,
      max_tokens: 500,
      response_format: { type: "json_object" },
      messages: buildMessages({ answers, modules }),
    });
    recordOpenAiUsage({ userId: user._id, requestType: "datafix-plan", model: PLAN_MODEL(), completion });
    const plan = parsePlan(completion?.choices?.[0]?.message?.content || "", modules);
    if (!plan) return res.status(502).json({ error: "Could not build a plan. Please try again." });
    return res.json({ success: true, plan });
  } catch (err) {
    console.error("[datafix plan]", err.message);
    return res.status(502).json({ error: "Plan service is unavailable. Please try again." });
  }
}

// 60 event posts per IP per 10 minutes.
const eventLimiter = createLimiter(() => ({
  windowMs: 10 * 60 * 1000,
  maxBytesPerWindow: Infinity,
  maxRequestsPerWindow: 60,
}));

/** POST /api/datafix/events  (public, counts only) */
async function postEvents(req, res) {
  try {
    if (!eventLimiter.take(req.ip, 0).ok) return res.status(429).json({ error: "Too many requests" });
    const { platform, events } = sanitizeBatch(req.body);
    if (!events.length) return res.json({ success: true, accepted: 0 });
    const day = dayKey();
    await DatafixEvent.bulkWrite(
      events.map((e) => ({
        updateOne: {
          filter: { day, name: e.name, platform, variant: e.variant },
          update: { $inc: { count: e.count } },
          upsert: true,
        },
      }))
    );
    res.json({ success: true, accepted: events.length });
  } catch (err) {
    console.error("[datafix events]", err.message);
    res.status(500).json({ error: "Could not record events" });
  }
}

/** GET /api/datafix/config  (public) */
async function getConfig(req, res) {
  try {
    const doc = await DatafixConfig.findOne({ key: "main" }).lean();
    const version = doc?.version || 0;
    res.set("ETag", `"df-${version}"`);
    if (req.headers["if-none-match"] === `"df-${version}"`) return res.status(304).end();
    res.json({ version, ...merged(doc?.data) });
  } catch (err) {
    console.error("[datafix config]", err.message);
    res.status(500).json({ error: "Could not load config" });
  }
}

/** PUT /api/admin/datafix/config */
async function putConfig(req, res) {
  try {
    let patch;
    try {
      patch = sanitizeConfig(req.body);
    } catch (e) {
      return res.status(400).json({ success: false, message: e.message });
    }
    const doc = await DatafixConfig.findOne({ key: "main" });
    const next = { ...(doc?.data || {}), ...patch };
    const saved = await DatafixConfig.findOneAndUpdate(
      { key: "main" },
      { $set: { data: next, updatedBy: String(req.adminId || "service") }, $inc: { version: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, version: saved.version, config: merged(saved.data) });
  } catch (err) {
    console.error("[datafix config put]", err.message);
    res.status(500).json({ success: false, message: "Could not save config" });
  }
}

/** GET /api/admin/datafix/analytics?days=30 */
async function getAnalytics(req, res) {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const from = dayKey(new Date(Date.now() - (days - 1) * 86400000));
    const rows = await DatafixEvent.find({ day: { $gte: from } }).lean();
    const totals = {};
    const byDay = {};
    const byPlatform = {};
    const variants = {};
    for (const r of rows) {
      totals[r.name] = (totals[r.name] || 0) + r.count;
      (byDay[r.day] ||= {})[r.name] = ((byDay[r.day] || {})[r.name] || 0) + r.count;
      (byPlatform[r.platform] ||= {})[r.name] = ((byPlatform[r.platform] || {})[r.name] || 0) + r.count;
      if (r.variant) (variants[r.name] ||= {})[r.variant] = ((variants[r.name] || {})[r.variant] || 0) + r.count;
    }
    res.json({
      success: true,
      days,
      from,
      funnel: buildFunnel(totals),
      totals,
      variants,
      byPlatform,
      byDay: Object.keys(byDay).sort().map((day) => ({ day, ...byDay[day] })),
      knownEvents: [...EVENTS],
      funnelSteps: FUNNEL,
    });
  } catch (err) {
    console.error("[datafix analytics]", err.message);
    res.status(500).json({ success: false, message: "Could not load analytics" });
  }
}

module.exports = { postPlan, postEvents, getConfig, putConfig, getAnalytics };
