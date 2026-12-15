const ChatUsage = require("../models/chatUsageModel");

const APP_SLUG = () => (process.env.APP_SLUG || "face-nivo").trim();

/**
 * Stores one OpenAI call (tokens, model, feature, user) so the shared admin panel can show
 * usage per app, per feature and per user. Never throws: tracking must not break a request.
 */
function recordOpenAiUsage({ userId = null, requestType, model, completion }) {
  const usage = completion?.usage || {};
  return ChatUsage.create({
    userId: userId || null,
    sessionId: null,
    requestType,
    appSlug: APP_SLUG(),
    model: model || completion?.model || "",
    usage: {
      promptTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      totalTokens: Number(usage.total_tokens) || 0,
    },
  }).catch((e) => console.error("[openai-usage] tracking failed:", e.message));
}

module.exports = { recordOpenAiUsage };
