"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDashboardStats = void 0;
const prisma_1 = require("../lib/prisma");
const ACTIVITY_MULTIPLIERS = {
    SEDENTARY: 1.2,
    LIGHTLY_ACTIVE: 1.375,
    MODERATELY_ACTIVE: 1.55,
    VERY_ACTIVE: 1.725,
    EXTRA_ACTIVE: 1.9,
};
const calculateDailyBMR = (user) => {
    if (!user.weightKg || !user.heightCm || !user.age)
        return 2000;
    let bmr = 10 * user.weightKg + 6.25 * user.heightCm - 5 * user.age;
    if (user.gender === "MALE")
        bmr += 5;
    else
        bmr -= 161;
    return bmr;
};
const calculateHourlyNaturalBurn = (user) => {
    const bmr = calculateDailyBMR(user);
    const multiplier = ACTIVITY_MULTIPLIERS[user.activityLevel || "SEDENTARY"];
    return (bmr * multiplier) / 24;
};
const getDashboardStats = async (userId, startDate, endDate, sport, excludeFuture) => {
    const user = await prisma_1.prisma.user.findUnique({ where: { id: userId } });
    if (!user)
        throw new Error("User not found");
    const hourlyNaturalBurn = calculateHourlyNaturalBurn(user);
    // Normalisation des dates pour couvrir toute la journée du début à la fin
    // Si on reçoit un ISO complet du frontend, on le respecte tel quel
    const start = startDate ? new Date(startDate) : new Date();
    if (!startDate || !startDate.includes("T")) {
        start.setHours(0, 0, 0, 0);
    }
    let end = endDate ? new Date(endDate) : new Date();
    if (!endDate || !endDate.includes("T")) {
        end.setHours(23, 59, 59, 999);
    }
    // Si on veut exclure le futur, on plafonne la date de fin à "maintenant"
    const now = new Date();
    if (excludeFuture && end > now) {
        console.log(`[DashboardService] Capping end date from ${end.toISOString()} to ${now.toISOString()}`);
        end = now;
    }
    // Debug: voir ce qu'on demande
    console.log(`[DashboardService] Query range: ${start.toISOString()} to ${end.toISOString()} (excludeFuture: ${excludeFuture})`);
    // Types Strava (inclut les sport_type modernes)
    const getSportTypes = (s) => {
        if (!s || s === "all")
            return undefined;
        if (s === "Ride")
            return [
                "Ride",
                "EBikeRide",
                "VirtualRide",
                "GravelRide",
                "MountainBikeRide",
                "EMountainBikeRide",
                "Handcycle",
                "Velomobile",
            ];
        if (s === "Workout")
            return [
                "Workout",
                "WeightTraining",
                "Crossfit",
                "Weightlifting",
                "Yoga",
                "Pilates",
                "HighIntensityIntervalTraining",
                "Elliptical",
                "StairStepper",
            ];
        if (s === "Run")
            return ["Run", "VirtualRun", "TrailRun"];
        if (s === "Walk")
            return ["Walk", "Hike"];
        return [s];
    };
    const selectedTypes = getSportTypes(sport);
    // 1. Récupérer TOUTES les activités de l'utilisateur (sans filtre de date d'abord pour debug si besoin,
    // mais restons sur le filtre en étant plus large)
    const allActivities = await prisma_1.prisma.activity.findMany({
        where: {
            userId,
            startDate: {
                gte: start,
                lte: end,
            },
        },
    });
    console.log(`[DashboardService] Found ${allActivities.length} total activities in DB for this range.`);
    if (allActivities.length > 0) {
        console.log(`[DashboardService] Sample activity types: ${allActivities
            .slice(0, 3)
            .map((a) => a.type)
            .join(", ")}`);
    }
    // 2. Filtrer pour les calories actives
    const filteredActivities = selectedTypes
        ? allActivities.filter((a) => selectedTypes.includes(a.type))
        : allActivities;
    const activeBurnedTotal = filteredActivities.reduce((sum, a) => sum + (a.calories || 0), 0);
    const totalMovingTimeSeconds = allActivities.reduce((sum, a) => sum + a.movingTime, 0);
    // Calcul de la durée de la période
    const diffMs = end.getTime() - start.getTime();
    const diffHours = Math.max(24, diffMs / (1000 * 3600));
    // Natural burn : on retire le temps passé en activité (toutes activités confondues)
    const naturalBurnTotal = hourlyNaturalBurn * Math.max(0, diffHours - totalMovingTimeSeconds / 3600);
    // 3. Calories consommées (repas)
    const mealsSum = await prisma_1.prisma.mealLog.aggregate({
        where: { userId, consumedAt: { gte: start, lte: end } },
        _sum: {
            totalCalories: true,
            proteins: true,
            carbs: true,
            fats: true,
        },
    });
    const consumedTotal = mealsSum._sum.totalCalories || 0;
    const consumedProteins = mealsSum._sum.proteins || 0;
    const consumedCarbs = mealsSum._sum.carbs || 0;
    const consumedFats = mealsSum._sum.fats || 0;
    // 4. Daily Breakdown pour le graphique
    const dailyStats = [];
    const numDays = Math.max(1, Math.round(diffHours / 24));
    for (let i = 0; i < numDays; i++) {
        const dayStart = new Date(start.getTime() + i * 24 * 3600 * 1000);
        const dayEnd = new Date(dayStart.getTime() + 23 * 3600 * 1000 + 59 * 60 * 1000 + 999);
        const dayActivitiesAll = allActivities.filter((a) => {
            const d = new Date(a.startDate);
            return d >= dayStart && d <= dayEnd;
        });
        const dayActivitiesFiltered = selectedTypes
            ? dayActivitiesAll.filter((a) => selectedTypes.includes(a.type))
            : dayActivitiesAll;
        const dayActiveKcal = dayActivitiesFiltered.reduce((sum, a) => sum + (a.calories || 0), 0);
        const dayActiveTime = dayActivitiesAll.reduce((sum, a) => sum + a.movingTime, 0) / 3600;
        const dayNaturalKcal = hourlyNaturalBurn * Math.max(0, 24 - dayActiveTime);
        const dayMealsKcal = await prisma_1.prisma.mealLog.aggregate({
            where: { userId, consumedAt: { gte: dayStart, lte: dayEnd } },
            _sum: {
                totalCalories: true,
                proteins: true,
                carbs: true,
                fats: true,
            },
        });
        dailyStats.push({
            date: dayStart.toISOString(),
            burned: dayActiveKcal + dayNaturalKcal,
            consumed: dayMealsKcal._sum.totalCalories || 0,
            activeKcal: dayActiveKcal,
            naturalKcal: dayNaturalKcal,
        });
    }
    console.log(`[DashboardService] Final Stats -> Sport: ${sport || "all"}, Active: ${activeBurnedTotal}, Natural: ${naturalBurnTotal}`);
    const goalsForTimeframe = {
        proteins: (user.proteinsGoal || 0) * numDays,
        carbs: (user.carbsGoal || 0) * numDays,
        fats: (user.fatsGoal || 0) * numDays,
    };
    return {
        burned: activeBurnedTotal + naturalBurnTotal,
        activeBurned: activeBurnedTotal,
        naturalBurned: naturalBurnTotal,
        consumed: consumedTotal,
        consumedProteins,
        consumedCarbs,
        consumedFats,
        goals: goalsForTimeframe,
        net: consumedTotal - (activeBurnedTotal + naturalBurnTotal),
        dailyStats,
    };
};
exports.getDashboardStats = getDashboardStats;
