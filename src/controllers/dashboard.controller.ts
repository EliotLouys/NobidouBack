import { Response } from "express";
import { AuthRequest } from "../middlewares/auth.middleware";
import { prisma } from "../lib/prisma";
import * as dashboardService from "../services/dashboard.service";

export const getDashboard = async (req: AuthRequest, res: Response) => {
  if (!req.userId) return res.sendStatus(401);
  const { startDate, endDate, sport, excludeFuture } = req.query;

  try {
    const stats = await dashboardService.getDashboardStats(
      req.userId,
      startDate as string,
      endDate as string,
      sport as string,
      excludeFuture === 'true'
    );
    return res.json(stats);
  } catch (error: any) {
    console.error("[DashboardController] Error:", error.message);
    return res.status(500).json({ error: error.message });
  }
};

export const getActivities = async (req: AuthRequest, res: Response) => {
  if (!req.userId) return res.sendStatus(401);
  const activities = await prisma.activity.findMany({
    where: { userId: req.userId },
    orderBy: { startDate: "desc" },
    take: 100,
  });

  res.json(
    activities.map((activity) => {
      const idStr = activity.id.toString();
      const numericId = Number(activity.id);

      return {
        id: Number.isSafeInteger(numericId) ? numericId : idStr,
        id_str: idStr,
        name: activity.name,
        distance: activity.distance,
        moving_time: activity.movingTime,
        elapsed_time: activity.elapsedTime ?? activity.movingTime,
        total_elevation_gain: activity.elevationGain,
        average_heartrate: activity.averageHeartrate ?? undefined,
        max_heartrate: activity.maxHeartrate ?? undefined,
        average_speed: activity.averageSpeed ?? undefined,
        max_speed: activity.maxSpeed ?? undefined,
        average_watts: activity.averageWatts ?? undefined,
        commute: activity.commute,
        pr_count: activity.prCount,
        summary_polyline: activity.summaryPolyline ?? undefined,
        device_name: activity.deviceName ?? undefined,
        start_date: activity.startDate.toISOString(),
        type: activity.type,
        sport_type: activity.type,
        calories: activity.calories,
      };
    }),
  );
};