const mongoose = require("mongoose");

// One row per day, event, platform and coarse variant: a plain counter.
const schema = new mongoose.Schema(
  {
    day: { type: String, required: true, index: true }, // YYYY-MM-DD (UTC)
    name: { type: String, required: true },
    platform: { type: String, default: "unknown" },
    variant: { type: String, default: "" },
    count: { type: Number, default: 0 },
  },
  { timestamps: false }
);
schema.index({ day: 1, name: 1, platform: 1, variant: 1 }, { unique: true });

module.exports = mongoose.model("DatafixEventCount", schema);
