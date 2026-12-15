const OpenAI = require("openai");
const SkinUsage = require("../models/skinUsageModel");
const { getOpenAiApiKey } = require("../services/openAiKeyService");
const { computeUserIsPro } = require("../services/careLimitService");
const { recordOpenAiUsage } = require("../services/openAiUsageService");

// AI skin analysis for Face Nivo. The app sends one downscaled JPEG; it is
// forwarded to OpenAI vision and never stored or logged. Scans are limited per
// month (also for Pro) to keep token cost predictable.

const FREE_LIMIT = Number(process.env.SKIN_AI_FREE_PER_MONTH ?? 1);
const PRO_LIMIT = Number(process.env.SKIN_AI_PRO_PER_MONTH ?? 6);
const MODEL = () => (process.env.SKIN_AI_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
const DETAIL = () => (process.env.SKIN_AI_DETAIL === "high" ? "high" : "low");
const MAX_BASE64_CHARS = 1_500_000;
const KEYS = ["shine", "texture", "pores", "redness", "evenness", "hydration"];

const SYSTEM = `You are a cosmetic skin-appearance rater inside a self-care app.
You get one selfie. Rate only what is visible, for cosmetic purposes. You never diagnose conditions.
Return ONLY a JSON object:
{"faceVisible": boolean, "shine": n, "texture": n, "pores": n, "redness": n, "evenness": n, "hydration": n}
Each n is an integer 0-100 where HIGHER IS BETTER for the skin:
shine = balanced, not oily/greasy; texture = smoothness; pores = less visible pores;
redness = less redness/irritation; evenness = even tone, few dark spots; hydration = plump, not dry or flaky.
Be fair across all skin tones and lighting conditions; if lighting is poor, stay near the middle (50-70).
If no clear human face is visible, return {"faceVisible": false}.`;

function monthKey(d = new Date()) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function limitFor(user) {
  return computeUserIsPro(user) ? PRO_LIMIT : FREE_LIMIT;
}

async function remainingFor(user) {
  const row = await SkinUsage.findOne({ userId: user._id, month: monthKey() }).lean();
  const limit = limitFor(user);
  return { limit, remaining: Math.max(0, limit - (row?.count || 0)) };
}

async function quota(req, res) {
  try {
    return res.json(await remainingFor(req.authUser));
  } catch (e) {
    return res.status(500).json({ error: "Could not read quota" });
  }
}

async function analyze(req, res) {
  const user = req.authUser;
  const image = typeof req.body?.image === "string" ? req.body.image.trim() : "";
  if (!image || image.length > MAX_BASE64_CHARS || !image.startsWith("/9j/")) {
    return res.status(400).json({ error: "Send one JPEG as base64 in `image`." });
  }

  const limit = limitFor(user);
  const month = monthKey();
  let reserved = false;
  const release = async () => {
    if (!reserved) return;
    reserved = false;
    await SkinUsage.updateOne({ userId: user._id, month }, { $inc: { count: -1 } }).catch(() => {});
  };

  try {
    // Reserve a scan first so parallel requests cannot exceed the limit.
    const row = await SkinUsage.findOneAndUpdate(
      { userId: user._id, month },
      { $inc: { count: 1 } },
      { upsert: true, new: true }
    );
    reserved = true;
    if (row.count > limit) {
      await release();
      return res.status(429).json({ error: "AI skin scan limit reached", code: "SKIN_LIMIT", limit, remaining: 0 });
    }

    const key = await getOpenAiApiKey();
    if (!key) {
      await release();
      return res.status(503).json({ error: "AI is not configured", code: "AI_UNAVAILABLE" });
    }

    const completion = await new OpenAI({ apiKey: key }).chat.completions.create({
      model: MODEL(),
      temperature: 0.2,
      max_tokens: 120,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: "Rate this selfie." },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image}`, detail: DETAIL() } },
          ],
        },
      ],
    });

    recordOpenAiUsage({ userId: user._id, requestType: "skin-analysis", model: completion.model, completion });

    let parsed;
    try {
      parsed = JSON.parse(completion.choices?.[0]?.message?.content || "{}");
    } catch (_) {
      parsed = {};
    }
    if (parsed.faceVisible === false) {
      await release();
      return res.status(422).json({ error: "No clear face found", code: "NO_FACE" });
    }
    const scores = {};
    for (const k of KEYS) {
      const n = Number(parsed[k]);
      if (!Number.isFinite(n)) {
        await release();
        return res.status(502).json({ error: "Unreadable AI answer", code: "AI_BAD_RESPONSE" });
      }
      scores[k] = Math.round(Math.min(100, Math.max(0, n)));
    }
    return res.json({ scores, limit, remaining: Math.max(0, limit - row.count) });
  } catch (e) {
    await release();
    console.error("[skin]", e.message);
    return res.status(502).json({ error: "AI request failed", code: "AI_UNAVAILABLE" });
  }
}

module.exports = { analyze, quota };
