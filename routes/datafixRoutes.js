const express = require("express");
const { postEvents, getConfig, postPlan } = require("../controllers/datafixController");
const { authenticate } = require("../middlewares/authMiddleware");

const router = express.Router();
router.post("/events", postEvents);
router.get("/config", getConfig);
router.post("/plan", authenticate, postPlan);

module.exports = router;
