"use strict";
/**
 * AI wording for the DataFix personalized plan. The app's rule engine decides
 * WHICH areas are recommended and in what order; the model only explains why,
 * in the person's own terms. Inputs are fixed answer ids (no free text, no
 * personal data) and the output is validated before it reaches the app.
 */

const MODULES = Object.freeze({
  usage: "Data Usage Monitor: track recorded consumption and remaining allowance",
  investigator: "Data Leak Investigator: rank the biggest consumers from the user's own Settings screenshots",
  audit: "Smart Data Audit: review settings and observed network conditions",
  fixing: "Intelligent Fixing Plan: guided step-by-step actions the user confirms",
  survival: "Data Survival Mode: stretch the remaining data to the renewal date",
  budget: "Smart Data Budget: split the allowance across days, apps and activities",
  alerts: "Usage Alerts: warn before an allowance threshold is reached",
  calculator: "Activity Calculator: estimate what streaming, calls and downloads use",
  speed: "Speed Test & Network Diagnostics: measure speed and troubleshoot slow internet",
  reports: "Savings Reports: compare recorded periods and completed actions",
});

const ANSWERS = Object.freeze({
  problems: ["runs_out", "unexpected", "slow", "expensive", "optimize"],
  frequency: ["daily", "weekly", "monthly", "occasionally", "rarely"],
  activities: ["video", "social", "calls", "gaming", "downloads", "browsing"],
  experience: ["never", "some", "still", "unsure"],
  goals: ["find", "save", "longer", "performance", "expenses", "all"],
});

const LABELS = Object.freeze({
  runs_out: "mobile data runs out too quickly",
  unexpected: "unexpected data consumption",
  slow: "slow or unstable internet",
  expensive: "expensive internet packages",
  optimize: "wants better internet optimization",
  daily: "almost every day",
  weekly: "several times a week",
  monthly: "every month",
  occasionally: "occasionally",
  rarely: "rarely",
  video: "video streaming",
  social: "social media",
  calls: "video calls and messaging",
  gaming: "gaming",
  downloads: "downloads and cloud backup",
  browsing: "browsing and everyday use",
  never: "has never optimized iPhone data settings",
  some: "changed a few settings",
  still: "optimized but still has problems",
  unsure: "does not know what to optimize",
  find: "find what is consuming data",
  save: "save more mobile data",
  longer: "make the package last longer",
  performance: "improve internet performance",
  expenses: "reduce internet expenses",
  all: "all of the above",
});

const pick = (arr, allowed) =>
  Array.isArray(arr) ? [...new Set(arr.filter((x) => allowed.includes(x)))] : [];
const one = (v, allowed) => (allowed.includes(v) ? v : null);

/** Request body to clean answers + the ordered module ids to explain. */
function sanitizeRequest(body) {
  const answers = {
    problems: pick(body?.problems, ANSWERS.problems),
    frequency: one(body?.frequency, ANSWERS.frequency),
    activities: pick(body?.activities, ANSWERS.activities),
    experience: one(body?.experience, ANSWERS.experience),
    goals: pick(body?.goals, ANSWERS.goals),
  };
  const modules = pick(body?.modules, Object.keys(MODULES)).slice(0, 5);
  const empty =
    !answers.problems.length && !answers.frequency && !answers.activities.length &&
    !answers.experience && !answers.goals.length;
  return { answers, modules, empty };
}

function buildMessages({ answers, modules }) {
  const lines = [];
  const add = (label, v) => {
    const list = Array.isArray(v) ? v : v ? [v] : [];
    if (list.length) lines.push(`${label}: ${list.map((x) => LABELS[x]).join("; ")}`);
  };
  add("Biggest internet problems", answers.problems);
  add("How often", answers.frequency);
  add("Uses the internet for", answers.activities);
  add("Optimization experience", answers.experience);
  add("Wants help to", answers.goals);

  const system = `You write short, honest copy for DataFix, an app that helps people understand and reduce their mobile data use on iPhone.
The app already chose the recommended tools. You only explain, in plain friendly language, why each fits THIS person.
Hard rules:
- Use only the answers given. Never invent numbers, usage, savings, leaks, speeds or device findings. Nothing has been measured yet.
- Do not diagnose, do not claim security or unauthorized activity, do not promise savings.
- Do not mention AI, models or "analysis".
- Reasons are one sentence, max 110 characters. Summary is one sentence, max 150 characters.
Return ONLY JSON: {"summary": string, "areas": [{"moduleId": string, "reason": string}], "firstStep": string}
"areas" must contain exactly the given moduleIds, in the given order. "firstStep" is one short action sentence (max 110 characters) the person can take after unlocking.`;

  const user = `Person's answers:\n${lines.join("\n") || "(skipped everything)"}\n\nTools to explain, in order:\n${modules
    .map((m) => `- ${m}: ${MODULES[m]}`)
    .join("\n")}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

/** Validates the model output; returns null when it is not usable. */
function parsePlan(text, modules) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  const byId = new Map();
  for (const a of Array.isArray(obj?.areas) ? obj.areas : []) {
    if (modules.includes(a?.moduleId) && clip(a?.reason, 5)) byId.set(a.moduleId, clip(a.reason, 140));
  }
  if (byId.size < Math.min(modules.length, 2)) return null;
  const summary = clip(obj?.summary, 180);
  if (!summary) return null;
  return {
    summary,
    areas: modules.filter((m) => byId.has(m)).map((m) => ({ moduleId: m, reason: byId.get(m) })),
    firstStep: clip(obj?.firstStep, 140),
  };
}

module.exports = { MODULES, ANSWERS, sanitizeRequest, buildMessages, parsePlan };
