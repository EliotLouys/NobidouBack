"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stravaBackfill = exports.handleWebhook = exports.verifyWebhook = void 0;
const prisma_1 = require("../lib/prisma");
const strava_service_1 = require("../services/strava.service");
const backfill_1 = require("../scripts/backfill");
const verifyWebhook = (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    console.log(`[Strava Webhook] Verification request: mode=${mode}, token=${token}`);
    if (mode === "subscribe" && token === process.env.STRAVA_WEBHOOK_VERIFY_TOKEN) {
        console.log("[Strava Webhook] WEBHOOK_VERIFIED");
        return res.status(200).json({ "hub.challenge": challenge });
    }
    console.error("[Strava Webhook] Verification failed: token mismatch");
    res.sendStatus(403);
};
exports.verifyWebhook = verifyWebhook;
const handleWebhook = async (req, res) => {
    res.status(200).send("EVENT_RECEIVED");
    const rawBody = req.rawBody;
    const { object_type, aspect_type, object_id, object_id_str, owner_id, owner_id_str } = req.body;
    if (object_type !== "activity" || aspect_type !== "create") {
        return;
    }
    try {
        const ownerIdStr = (typeof owner_id_str === "string" && owner_id_str) ||
            (0, strava_service_1.parseJsonIdField)(rawBody, "owner_id", owner_id);
        const objectIdStr = (typeof object_id_str === "string" && object_id_str) ||
            (0, strava_service_1.parseJsonIdField)(rawBody, "object_id", object_id);
        if (!ownerIdStr || !objectIdStr) {
            return;
        }
        const stravaId = BigInt(ownerIdStr);
        const result = await (0, strava_service_1.getValidStravaAccessTokenByStravaId)(stravaId);
        if (!result) {
            return;
        }
        const data = await (0, strava_service_1.getDetailedActivity)(objectIdStr, result.accessToken);
        const activityData = (0, strava_service_1.buildActivityCreateData)(data, result.user.id);
        await prisma_1.prisma.activity.upsert({
            where: { id: activityData.id },
            update: {
                name: activityData.name,
                distance: activityData.distance,
                movingTime: activityData.movingTime,
                calories: activityData.calories,
                startDate: activityData.startDate,
                type: activityData.type,
            },
            create: activityData,
        });
    }
    catch (error) {
        console.error("Strava webhook processing failed:", error);
    }
};
exports.handleWebhook = handleWebhook;
const stravaBackfill = async (req, res) => {
    const userId = req.userId;
    if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
    }
    try {
        await (0, backfill_1.importHistory)(userId);
        res.status(200).json({ message: "Backfill completed" });
    }
    catch (error) {
        console.error("Strava backfill failed:", error);
        res.status(500).json({ error: "Backfill failed" });
    }
};
exports.stravaBackfill = stravaBackfill;
