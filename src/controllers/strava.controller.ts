import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { AuthRequest } from "../middlewares/auth.middleware";
import {
  buildActivityCreateData,
  buildActivityUpdateData,
  getDetailedActivity,
  getValidStravaAccessTokenByStravaId,
  parseJsonIdField,
} from "../services/strava.service";
import { importHistory } from "../scripts/backfill";

export const verifyWebhook = (req: Request, res: Response) => {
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

export const handleWebhook = async (req: Request, res: Response) => {
  res.status(200).send("EVENT_RECEIVED");
  const rawBody = (req as Request & { rawBody?: string }).rawBody;
  const { object_type, aspect_type, object_id, object_id_str, owner_id, owner_id_str } = req.body;
  if (
    object_type !== "activity" ||
    (aspect_type !== "create" && aspect_type !== "update")
  ) {
    return;
  }

  try {
    const ownerIdStr =
      (typeof owner_id_str === "string" && owner_id_str) ||
      parseJsonIdField(rawBody, "owner_id", owner_id);
    const objectIdStr =
      (typeof object_id_str === "string" && object_id_str) ||
      parseJsonIdField(rawBody, "object_id", object_id);

    if (!ownerIdStr || !objectIdStr) {
      return;
    }

    const stravaId = BigInt(ownerIdStr);
    const result = await getValidStravaAccessTokenByStravaId(stravaId);
    if (!result) {
      return;
    }

    const data = await getDetailedActivity(objectIdStr, result.accessToken);
    const activityData = buildActivityCreateData(data, result.user.id);
    await prisma.activity.upsert({
      where: { id: activityData.id },
      update: buildActivityUpdateData(data),
      create: activityData,
    });
  } catch (error) {
    console.error("Strava webhook processing failed:", error);
  }
};

export const stravaBackfill = async (req: AuthRequest, res: Response) => {
  const userId = req.userId;
  if (!userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const refreshExisting =
    req.query.refresh === "true" || req.body?.refresh === true;
  try {
    const summary = await importHistory(userId, refreshExisting);
    res.status(200).json({ message: "Backfill completed", ...summary });
  } catch (error) {
    console.error("Strava backfill failed:", error);
    res.status(500).json({ error: "Backfill failed" });
  }
};