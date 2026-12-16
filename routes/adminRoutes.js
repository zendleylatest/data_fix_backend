const express = require("express");
const { verifyAdmin } = require("../middlewares/adminAuthMiddleware");
const { verifyAdminOrServiceKey } = require("../middlewares/serviceKeyMiddleware");
const {
  getUsers,
  updateUser,
  setUserBanState,
  getUsageOverview,
  broadcastNotification,
  getChatUsageOverview,
  getUserChatUsage,
  getGuestChatStats,
} = require("../controllers/adminController");
const { getAnalytics, putConfig, getConfig } = require("../controllers/datafixController");

const router = express.Router();

router.get("/test", (req, res) => {
  res.json({ success: true, message: "Admin routes are working" });
});

const adminOrService = verifyAdminOrServiceKey(verifyAdmin);
router.use(adminOrService);
router.get("/users", getUsers);
router.put("/users/:id", updateUser);
router.patch("/users/:id/ban", setUserBanState);
router.patch("/users/:id/toggle", setUserBanState);
router.get("/usage", getUsageOverview);
router.post("/notifications/broadcast", broadcastNotification);

// DataFix: privacy-first funnel counters and the optional content/config service
router.get("/datafix/analytics", getAnalytics);
router.get("/datafix/config", getConfig);
router.put("/datafix/config", putConfig);

// Chat usage tracking endpoints
router.get("/chat/usage", getChatUsageOverview);
router.get("/chat/usage/user/:userId", getUserChatUsage);
router.get("/chat/usage/guest", getGuestChatStats);

module.exports = router;
