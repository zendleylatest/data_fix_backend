const express = require("express");
const c = require("../controllers/battleController");
const { authenticate } = require("../middlewares/authMiddleware");

const router = express.Router();
router.use(authenticate);

router.post("/me", c.upsertMe);
router.post("/friends", c.addFriend);
router.post("/rooms", c.createRoom);
router.post("/rooms/join", c.joinRoom);
router.post("/quick", c.quickMatch);
router.get("/rooms/:id", c.getRoom);
router.put("/rooms/:id/progress", c.reportProgress);
router.post("/rooms/:id/emote", c.sendEmote);
router.post("/rooms/:id/cancel", c.cancelRoom);
router.post("/rooms/:id/rematch", c.rematch);
router.get("/invites", c.listInvites);
router.post("/invites", c.sendInvite);
router.delete("/invites/:id", c.dismissInvite);

module.exports = router;
