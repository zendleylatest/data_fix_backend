const crypto = require("crypto");
const mongoose = require("mongoose");
const { BattleProfile, BattleRoom, BattleInvite } = require("../models/battleModels");
const rules = require("../services/battleRules");

// A waiting quick-match host that stopped polling is gone.
const HOST_STALE_MS = 6 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Wraps a handler: JSON result, and errors as { error }. */
const route = (name, fn) => async (req, res) => {
  try {
    return res.json((await fn(req)) ?? { ok: true });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    console.error(`[battle:${name}]`, error);
    return res.status(500).json({ error: "Math Battles are unavailable right now" });
  }
};

const input = (req) => ({ ...(req.query || {}), ...(req.body || {}) });

/** The caller's battle profile. It must belong to the signed-in account. */
async function me(req) {
  const playerId = String(input(req).playerId || "");
  const profile = playerId && (await BattleProfile.findOne({ userId: req.authUser._id, playerId }));
  if (!profile) throw new HttpError(404, "Open Math Battles again to set up this player");
  return profile;
}

const friendCard = (p) => ({ id: String(p._id), name: p.name, avatar: p.avatar });

const seat = (profile) => ({
  profileId: String(profile._id),
  userId: String(profile.userId),
  name: profile.name,
  avatar: profile.avatar,
  rating: profile.rating,
});

const newRoom = (fields) => ({
  code: rules.randomCode(),
  seed: crypto.randomInt(0x7fffffff),
  ...fields,
});

const countdown = () => ({ status: "countdown", startAt: new Date(Date.now() + rules.COUNTDOWN_MS) });

/** Ends a finished room once, and moves both ratings for ranked rooms. */
async function settle(room) {
  if (!rules.readyToSettle(room)) return room;
  const ratingDelta = rules.ratingDeltas(room);
  const done = await BattleRoom.findOneAndUpdate(
    { _id: room._id, status: "countdown" },
    { $set: { status: "done", ratingDelta } },
    { new: true }
  );
  if (!done) return BattleRoom.findById(room._id); // another request settled it
  for (const [id, delta] of Object.entries(ratingDelta || {})) {
    await BattleProfile.updateOne({ _id: id }, { $inc: { rating: delta } });
  }
  return done;
}

async function myRoom(req, profile) {
  const id = String(req.params.id || "");
  const room = mongoose.isValidObjectId(id) ? await BattleRoom.findById(id) : null;
  if (!room || !room.players.some((p) => p.profileId === String(profile._id))) {
    throw new HttpError(404, "Battle not found");
  }
  return room;
}

const upsertMe = route("me", async (req) => {
  const playerId = String(req.body?.playerId || "").slice(0, 64);
  if (!playerId) throw new HttpError(400, "playerId is required");
  const key = { userId: req.authUser._id, playerId };
  const avatar = rules.safeAvatar(req.body?.avatar);
  const name = rules.safeName(req.body?.name);

  let profile = await BattleProfile.findOne(key);
  for (let attempt = 0; !profile && attempt < 5; attempt++) {
    try {
      profile = await BattleProfile.create({
        ...key,
        avatar,
        name: name || rules.generatedName(),
        friendCode: rules.randomCode(),
      });
    } catch (err) {
      if (err?.code !== 11000) throw err; // code clash or a parallel create
      profile = await BattleProfile.findOne(key);
    }
  }
  if (!profile) throw new HttpError(409, "Please try again");
  profile.avatar = avatar;
  if (name) profile.name = name;
  await profile.save();
  const friends = await BattleProfile.find({ _id: { $in: profile.friends } });
  return {
    id: String(profile._id),
    friendCode: profile.friendCode,
    name: profile.name,
    rating: profile.rating,
    friends: friends.map(friendCard),
  };
});

const addFriend = route("add-friend", async (req) => {
  const profile = await me(req);
  const code = String(req.body?.code || "").trim().toUpperCase();
  const friend = await BattleProfile.findOne({ friendCode: code });
  if (!friend || String(friend._id) === String(profile._id)) throw new HttpError(404, "No player with that code");
  // Both sides see each other, so either can send a challenge.
  await BattleProfile.updateOne({ _id: profile._id }, { $addToSet: { friends: friend._id } });
  await BattleProfile.updateOne({ _id: friend._id }, { $addToSet: { friends: profile._id } });
  return friendCard(friend);
});

const createRoom = route("create-room", async (req) => {
  const profile = await me(req);
  const invited = req.body?.opponentId ? String(req.body.opponentId) : null;
  if (invited && !profile.friends.some((f) => String(f) === invited)) {
    throw new HttpError(403, "You can only challenge friends");
  }
  const room = await BattleRoom.create(
    newRoom({ level: rules.clampLevel(req.body?.level), invited, players: [seat(profile)] })
  );
  return rules.viewFor(room, String(profile._id));
});

const joinRoom = route("join", async (req) => {
  const profile = await me(req);
  const id = String(profile._id);
  const code = String(req.body?.code || "").trim().toUpperCase();
  const room = await BattleRoom.findOneAndUpdate(
    {
      code,
      status: "waiting",
      matchmaking: false,
      "players.profileId": { $ne: id },
      invited: { $in: [null, id] },
    },
    { $set: countdown(), $push: { players: seat(profile) } },
    { new: true }
  );
  if (!room) throw new HttpError(404, "No open room with that code");
  return rules.viewFor(room, id);
});

/** Ranked: join someone within 200 rating, or open a room and wait. */
const quickMatch = route("quick", async (req) => {
  const profile = await me(req);
  const id = String(profile._id);
  await BattleRoom.updateMany(
    { matchmaking: true, status: "waiting", "players.profileId": id },
    { $set: { status: "cancelled" } }
  );
  const open = {
    matchmaking: true,
    status: "waiting",
    "players.userId": { $ne: String(profile.userId) },
    "players.0.rating": { $gte: profile.rating - 200, $lte: profile.rating + 200 },
    seenAt: { $gte: new Date(Date.now() - HOST_STALE_MS) },
  };
  const found = await BattleRoom.findOne(open);
  if (found) {
    const joined = await BattleRoom.findOneAndUpdate(
      { _id: found._id, status: "waiting" },
      {
        $set: { ...countdown(), level: rules.levelForRating(profile.rating, found.players[0].rating) },
        $push: { players: seat(profile) },
      },
      { new: true }
    );
    if (joined) return rules.viewFor(joined, id);
  }
  const room = await BattleRoom.create(
    newRoom({
      ranked: true,
      matchmaking: true,
      level: rules.levelForRating(profile.rating, profile.rating),
      players: [seat(profile)],
    })
  );
  return rules.viewFor(room, id);
});

const getRoom = route("room", async (req) => {
  const profile = await me(req);
  let room = await myRoom(req, profile);
  if (room.status === "waiting") {
    await BattleRoom.updateOne({ _id: room._id }, { $set: { seenAt: new Date() } });
  }
  room = await settle(room);
  return rules.viewFor(room, String(profile._id));
});

const reportProgress = route("progress", async (req) => {
  const profile = await me(req);
  const id = String(profile._id);
  const room = await myRoom(req, profile);
  const report = rules.plausible(req.body);
  if (!report) throw new HttpError(400, "That score is not possible");
  const updated = await BattleRoom.findOneAndUpdate(
    // A finished report is final.
    { _id: room._id, status: "countdown", players: { $elemMatch: { profileId: id, finished: false } } },
    {
      $set: {
        "players.$.score": report.score,
        "players.$.correct": report.correct,
        "players.$.answered": report.answered,
        "players.$.finished": req.body.finished === true,
      },
    },
    { new: true }
  );
  return rules.viewFor(await settle(updated || room), id);
});

const sendEmote = route("emote", async (req) => {
  const profile = await me(req);
  const room = await myRoom(req, profile);
  const emote = Number(req.body?.emote);
  if (!Number.isInteger(emote) || emote < 0 || emote >= rules.EMOTES) throw new HttpError(400, "Unknown reaction");
  await BattleRoom.updateOne(
    { _id: room._id, "players.profileId": String(profile._id) },
    { $set: { "players.$.emote": emote } }
  );
});

const cancelRoom = route("cancel", async (req) => {
  const profile = await me(req);
  const room = await myRoom(req, profile);
  await BattleRoom.updateOne({ _id: room._id, status: "waiting" }, { $set: { status: "cancelled" } });
});

/** When both players ask, a new room with both seats is opened once. */
const rematch = route("rematch", async (req) => {
  const profile = await me(req);
  const id = String(profile._id);
  const room = await myRoom(req, profile);
  let voted = await BattleRoom.findOneAndUpdate(
    { _id: room._id },
    { $addToSet: { rematchVotes: id } },
    { new: true }
  );
  if (!voted.rematchRoomId && voted.rematchVotes.length >= 2) {
    const nextId = new mongoose.Types.ObjectId();
    const claimed = await BattleRoom.findOneAndUpdate(
      { _id: room._id, rematchRoomId: null },
      { $set: { rematchRoomId: String(nextId) } },
      { new: true }
    );
    if (claimed) {
      const profiles = await BattleProfile.find({ _id: { $in: claimed.players.map((p) => p.profileId) } });
      await BattleRoom.create(
        newRoom({
          _id: nextId,
          level: claimed.level,
          ranked: claimed.ranked,
          players: profiles.map(seat),
          ...countdown(),
        })
      );
      voted = claimed;
    }
  }
  return rules.viewFor(voted, id);
});

const sendInvite = route("invite", async (req) => {
  const profile = await me(req);
  const to = String(req.body?.to || "");
  if (!profile.friends.some((f) => String(f) === to)) throw new HttpError(403, "You can only challenge friends");
  const code = String(req.body?.code || "").toUpperCase();
  await BattleInvite.deleteMany({ to, from: String(profile._id) });
  await BattleInvite.create({ to, from: String(profile._id), fromName: profile.name, code });
});

const listInvites = route("invites", async (req) => {
  const profile = await me(req);
  const invites = await BattleInvite.find({ to: String(profile._id) }).sort({ createdAt: -1 }).limit(10);
  const open = await BattleRoom.find({ code: { $in: invites.map((i) => i.code) }, status: "waiting" });
  const codes = new Set(open.map((r) => r.code));
  return {
    invites: invites
      .filter((i) => codes.has(i.code))
      .map((i) => ({ id: String(i._id), fromName: i.fromName, code: i.code })),
  };
});

const dismissInvite = route("dismiss-invite", async (req) => {
  const profile = await me(req);
  if (mongoose.isValidObjectId(req.params.id)) {
    await BattleInvite.deleteOne({ _id: req.params.id, to: String(profile._id) });
  }
});

/** Account deletion: removes every trace of the account from battles. */
async function deleteBattleData(userId) {
  const profiles = await BattleProfile.find({ userId });
  const ids = profiles.map((p) => String(p._id));
  await Promise.all([
    BattleInvite.deleteMany({ $or: [{ to: { $in: ids } }, { from: { $in: ids } }] }),
    BattleRoom.deleteMany({ "players.userId": String(userId) }),
    BattleProfile.updateMany({ friends: { $in: ids } }, { $pull: { friends: { $in: ids } } }),
    BattleProfile.deleteMany({ userId }),
  ]);
}

module.exports = {
  upsertMe,
  addFriend,
  createRoom,
  joinRoom,
  quickMatch,
  getRoom,
  reportProgress,
  sendEmote,
  cancelRoom,
  rematch,
  sendInvite,
  listInvites,
  dismissInvite,
  deleteBattleData,
};
