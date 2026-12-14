const test = require("node:test");
const assert = require("node:assert/strict");

const sent = [];
const emailPath = require.resolve("../services/emailService");
require.cache[emailPath] = {
  id: emailPath,
  filename: emailPath,
  loaded: true,
  exports: {
    sendOTPEmail: async () => {},
    sendEmail: async (email, subject, text) => sent.push({ email, text }),
    buildOtpEmailHtml: () => "",
    logOtp: () => {},
  },
};

const User = require("../models/usersModel");
const { handleParentPinRequest, handleParentPinVerify } = require("../controllers/userAuthControllers");

User.updateOne = async (q, upd) => {
  if (upd.$inc) for (const [k, v] of Object.entries(upd.$inc)) current[k] = (current[k] || 0) + v;
};
let current;
const makeUser = (extra = {}) => ({
  _id: "u1",
  email: "p@example.com",
  isGuest: false,
  save: async () => {},
  ...extra,
});
const res = () => {
  const r = { code: 200, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
};

test("a guest cannot reset the PIN by email", async () => {
  const r = res();
  await handleParentPinRequest({ authUser: makeUser({ isGuest: true, email: null }) }, r);
  assert.equal(r.code, 400);
  assert.equal(r.body.noEmail, true);
});

test("request emails a code, verify accepts only that code", async () => {
  current = makeUser();
  let r = res();
  await handleParentPinRequest({ authUser: current }, r);
  assert.equal(r.code, 200);
  assert.equal(sent.at(-1).email, "p@example.com");
  const code = /(\d{6})/.exec(sent.at(-1).text)[1];

  r = res();
  await handleParentPinRequest({ authUser: current }, r); // cooldown
  assert.equal(r.code, 429);

  r = res();
  await handleParentPinVerify({ authUser: current, body: { otp: code === "123456" ? "654321" : "123456" } }, r);
  assert.equal(r.code, 400);

  r = res();
  await handleParentPinVerify({ authUser: current, body: { otp: code } }, r);
  assert.equal(r.code, 200);
  assert.equal(current.pinResetOtp, null);

  r = res();
  await handleParentPinVerify({ authUser: current, body: { otp: code } }, r); // single use
  assert.equal(r.code, 400);
});

test("too many wrong codes lock the code", async () => {
  current = makeUser({ pinResetOtp: "111111", pinResetSentAt: new Date(), pinResetAttempts: 5 });
  const r = res();
  await handleParentPinVerify({ authUser: current, body: { otp: "111111" } }, r);
  assert.equal(r.code, 429);
});
