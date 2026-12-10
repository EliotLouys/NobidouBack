import {
  buildActivityCreateData,
  buildActivityUpdateData,
  getAthleteActivities,
  getDetailedActivity,
  getValidStravaAccessTokenByUserId,
  resolveStravaIdString,
} from "../services/strava.service";
import { prisma } from "../lib/prisma";

export interface BackfillResult {
  inserted: number;
  updated: number;
  skipped: number;
}

export async function importHistory(
  userId: string,
  refreshExisting = false,
): Promise<BackfillResult> {
  const result: BackfillResult = { inserted: 0, updated: 0, skipped: 0 };
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    console.error("❌ Utilisateur introuvable ou Token Strava manquant.");
    return result;
  }

  try {
    const listToken = await getValidStravaAccessTokenByUserId(userId);
    console.log("🚴‍♂️ Récupération de la liste des activités...");
    const activities = await getAthleteActivities(listToken, 100);

    for (const act of activities) {
      const actIdStr = resolveStravaIdString(act);
      if (!actIdStr) {
        continue;
      }

      const exists = await prisma.activity.findUnique({
        where: { id: BigInt(actIdStr) },
      });
      const missingDetails = Boolean(exists && exists.elapsedTime === null);

      if (exists && !refreshExisting && !missingDetails) {
        console.log(`⏩ Activité ${actIdStr} déjà à jour. On skip.`);
        result.skipped += 1;
        continue;
      }

      console.log(`🔍 Fetch des détails pour l'activité ${actIdStr}...`);
      const detailToken = await getValidStravaAccessTokenByUserId(userId);
      const detail = await getDetailedActivity(actIdStr, detailToken);

      if (exists) {
        await prisma.activity.update({
          where: { id: exists.id },
          data: buildActivityUpdateData(detail),
        });
        result.updated += 1;
        console.log(`🔄 Activité ${actIdStr} mise à jour.`);
      } else {
        const activityData = buildActivityCreateData(detail, user.id);
        await prisma.activity.create({
          data: activityData,
        });
        result.inserted += 1;
        console.log(`✅ Activité ${activityData.id.toString()} insérée.`);
      }
      await new Promise((r) => setTimeout(r, 600)); // Respect du Rate Limit Strava
    }
    console.log("🎉 Backfill terminé !", result);
    return result;
  } catch (error: any) {
    const message = error.response?.data || error.message;
    console.error("Erreur lors du backfill:", message);
    throw new Error(
      typeof message === "string" ? message : JSON.stringify(message),
    );
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const refreshFlag = args.includes("--refresh");
  const positionalUserId = args.find((a) => !a.startsWith("--"));
  const userId = positionalUserId || process.env.USER_ID;
  if (!userId) {
    console.error("❌ Usage: npx tsx src/scripts/backfill.ts <userId> [--refresh] OR set USER_ID env var");
    process.exit(1);
  }
  importHistory(userId, refreshFlag)
    .catch(console.error)
    .finally(() => prisma.$disconnect());
}
