const mongoose = require("mongoose");

// One row per user per month: how many AI skin scans were used.
const skinUsageSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    month: { type: String, required: true }, // "2026-12"
    count: { type: Number, default: 0 },
  },
  { timestamps: true }
);
skinUsageSchema.index({ userId: 1, month: 1 }, { unique: true });

module.exports =
  mongoose.models.SkinUsage || mongoose.model("SkinUsage", skinUsageSchema);
