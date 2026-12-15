const express = require("express");
const { coach } = require("../controllers/coachController");

const { optionalAuth } = require("../middlewares/authMiddleware");

const router = express.Router();
// Signed-in users are linked to their usage (and bans apply); guests still work.
router.post("/", optionalAuth, coach);

module.exports = router;
