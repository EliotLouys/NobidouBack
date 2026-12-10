"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.importHistory = importHistory;
const strava_service_1 = require("../services/strava.service");
const prisma_1 = require("../lib/prisma");
async function importHistory(userId) {
    const user = await prisma_1.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
        console.error("❌ Utilisateur introuvable ou Token Strava manquant.");
        return;
    }
    try {
        const listToken = await (0, strava_service_1.getValidStravaAccessTokenByUserId)(userId);
        console.log("🚴‍♂️ Récupération de la liste des activités...");
        const activities = await (0, strava_service_1.getAthleteActivities)(listToken, 100);
        for (const act of activities) {
            const actIdStr = (0, strava_service_1.resolveStravaIdString)(act);
            if (!actIdStr) {
                continue;
            }
            const exists = await prisma_1.prisma.activity.findUnique({
                where: { id: BigInt(actIdStr) },
            });
            if (exists) {
                console.log(`⏩ Activité ${actIdStr} déjà en base. On skip.`);
                continue;
            }
            console.log(`🔍 Fetch des détails pour l'activité ${actIdStr}...`);
            const detailToken = await (0, strava_service_1.getValidStravaAccessTokenByUserId)(userId);
            const detail = await (0, strava_service_1.getDetailedActivity)(actIdStr, detailToken);
            const activityData = (0, strava_service_1.buildActivityCreateData)(detail, user.id);
            await prisma_1.prisma.activity.create({
                data: activityData,
            });
            console.log(`✅ Activité ${activityData.id.toString()} insérée.`);
            await new Promise((r) => setTimeout(r, 600)); // Respect du Rate Limit Strava
        }
        console.log("🎉 Backfill terminé !");
    }
    catch (error) {
        const message = error.response?.data || error.message;
        console.error("Erreur lors du backfill:", message);
        throw new Error(typeof message === "string" ? message : JSON.stringify(message));
    }
}
if (require.main === module) {
    const userId = process.argv[2] || process.env.USER_ID;
    if (!userId) {
        console.error("❌ Usage: npx tsx src/scripts/backfill.ts <userId> OR set USER_ID env var");
        process.exit(1);
    }
    importHistory(userId)
        .catch(console.error)
        .finally(() => prisma_1.prisma.$disconnect());
}
