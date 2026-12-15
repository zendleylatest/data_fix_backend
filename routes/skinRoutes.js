const express = require("express");
const { analyze, quota } = require("../controllers/skinController");
const { authenticate } = require("../middlewares/authMiddleware");

const router = express.Router();
router.use(authenticate);
router.get("/quota", quota);
router.post("/analyze", analyze);

module.exports = router;
