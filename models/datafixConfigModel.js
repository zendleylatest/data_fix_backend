const mongoose = require("mongoose");

// Single document (key "main"): the optional content/config update service.
const schema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: "main" },
    version: { type: Number, default: 1 },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("DatafixConfig", schema);
