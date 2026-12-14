const mongoose = require("mongoose");

const { Schema } = mongoose;
const userId = { type: Schema.Types.ObjectId, ref: "users", required: true, index: true };

/** A player's public battle card. One per player profile of an account. */
const battleProfileSchema = new Schema(
  {
    userId,
    playerId: { type: String, required: true }, // the app's local profile id
    friendCode: { type: String, required: true, unique: true },
    name: { type: String, required: true }, // generated, never free text
    avatar: { type: String, default: "sprinty" },
    rating: { type: Number, default: 1000 },
    friends: [{ type: Schema.Types.ObjectId, ref: "BattleProfile" }],
  },
  { timestamps: true }
);
battleProfileSchema.index({ userId: 1, playerId: 1 }, { unique: true });

const roomPlayerSchema = new Schema(
  {
    profileId: { type: String, required: true },
    userId: { type: String, required: true },
    name: String,
    avatar: String,
    rating: { type: Number, default: 1000 },
    score: { type: Number, default: 0 },
    correct: { type: Number, default: 0 },
    answered: { type: Number, default: 0 },
    finished: { type: Boolean, default: false },
    emote: { type: Number, default: null },
  },
  { _id: false }
);

const battleRoomSchema = new Schema(
  {
    code: { type: String, required: true, index: true },
    status: { type: String, enum: ["waiting", "countdown", "done", "cancelled"], default: "waiting" },
    seed: { type: Number, required: true },
    level: { type: Number, required: true },
    ranked: { type: Boolean, default: false },
    // Quick match rooms are open to anyone near the host's rating.
    matchmaking: { type: Boolean, default: false },
    // A challenge room only the invited friend can join.
    invited: { type: String, default: null },
    players: [roomPlayerSchema],
    startAt: { type: Date, default: null },
    seenAt: { type: Date, default: Date.now }, // host's last poll while waiting
    ratingDelta: { type: Schema.Types.Mixed, default: null },
    rematchVotes: [String],
    rematchRoomId: { type: String, default: null },
    createdAt: { type: Date, default: Date.now, expires: 24 * 60 * 60 },
  },
  { minimize: false }
);

const battleInviteSchema = new Schema({
  to: { type: String, required: true, index: true }, // battle profile id
  from: { type: String, required: true },
  fromName: String,
  code: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 60 * 60 },
});

module.exports = {
  BattleProfile: mongoose.model("BattleProfile", battleProfileSchema),
  BattleRoom: mongoose.model("BattleRoom", battleRoomSchema),
  BattleInvite: mongoose.model("BattleInvite", battleInviteSchema),
};
