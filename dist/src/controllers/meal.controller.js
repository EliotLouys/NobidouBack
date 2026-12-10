"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMealStreak = exports.copyMeals = exports.updateMeal = exports.getRecentMeals = exports.deleteMeal = exports.getMeals = exports.logMeal = void 0;
const prisma_1 = require("../lib/prisma");
const logMeal = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const { name, kcalPer100g, proteins, carbs, fats, quantityGrams, source, externalId, mealType, consumedAt } = req.body;
        const meal = await prisma_1.prisma.mealLog.create({
            data: {
                userId: req.userId,
                name,
                source,
                externalId: externalId ? String(externalId) : null,
                quantityGrams,
                totalCalories: (kcalPer100g * quantityGrams) / 100,
                proteins: proteins ? (proteins * quantityGrams) / 100 : null,
                carbs: carbs ? (carbs * quantityGrams) / 100 : null,
                fats: fats ? (fats * quantityGrams) / 100 : null,
                mealType: mealType || "SNACK",
                consumedAt: consumedAt ? new Date(consumedAt) : new Date(),
            },
        });
        res.status(201).json(meal);
    }
    catch (error) {
        console.error("Log meal error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.logMeal = logMeal;
const getMeals = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const { date, startDate, endDate } = req.query;
        let startRange;
        let endRange;
        if (startDate && endDate) {
            startRange = new Date(startDate);
            endRange = new Date(endDate);
        }
        else if (date) {
            // On force l'interprétation en date locale (YYYY, MM-1, DD)
            const [y, m, d] = date.split('-').map(Number);
            startRange = new Date(y, m - 1, d, 0, 0, 0, 0);
            endRange = new Date(startRange);
            endRange.setHours(23, 59, 59, 999);
        }
        else {
            startRange = new Date();
            startRange.setHours(0, 0, 0, 0);
            endRange = new Date(startRange);
            endRange.setHours(23, 59, 59, 999);
        }
        const meals = await prisma_1.prisma.mealLog.findMany({
            where: {
                userId: req.userId,
                consumedAt: {
                    gte: startRange,
                    lte: endRange,
                },
            },
            orderBy: { consumedAt: "asc" },
        });
        res.json(meals);
    }
    catch (error) {
        console.error("Get meals error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.getMeals = getMeals;
const deleteMeal = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const { id } = req.params;
        const existing = await prisma_1.prisma.mealLog.findFirst({
            where: { id, userId: req.userId },
        });
        if (!existing)
            return res.status(404).json({ error: "Meal not found" });
        await prisma_1.prisma.mealLog.delete({
            where: { id },
        });
        res.sendStatus(204);
    }
    catch (error) {
        res.status(500).json({ error: error.message });
    }
};
exports.deleteMeal = deleteMeal;
const toPer100g = (total, quantityGrams) => {
    if (total === null || total === undefined || quantityGrams <= 0)
        return null;
    return (total / quantityGrams) * 100;
};
const getRecentMeals = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const logs = await prisma_1.prisma.mealLog.findMany({
            where: { userId: req.userId },
            orderBy: { consumedAt: "desc" },
            take: 250,
        });
        const grouped = new Map();
        for (const log of logs) {
            const key = `${log.name.trim().toLowerCase()}::${log.source}::${log.externalId || ""}`;
            const existing = grouped.get(key);
            if (existing) {
                existing.count += 1;
                continue;
            }
            const qty = log.quantityGrams > 0 ? log.quantityGrams : 100;
            grouped.set(key, {
                name: log.name,
                source: log.source,
                externalId: log.externalId,
                kcalPer100g: log.quantityGrams > 0 ? (log.totalCalories / log.quantityGrams) * 100 : 0,
                proteins: toPer100g(log.proteins, log.quantityGrams),
                carbs: toPer100g(log.carbs, log.quantityGrams),
                fats: toPer100g(log.fats, log.quantityGrams),
                lastQuantityGrams: qty,
                count: 1,
                lastUsedAt: log.consumedAt.toISOString(),
            });
        }
        const allEntries = Array.from(grouped.values());
        const recent = allEntries.slice(0, 15);
        const frequent = allEntries
            .filter((entry) => entry.count >= 2)
            .sort((a, b) => b.count - a.count || b.lastUsedAt.localeCompare(a.lastUsedAt))
            .slice(0, 8);
        res.json({ recent, frequent });
    }
    catch (error) {
        console.error("Get recent meals error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.getRecentMeals = getRecentMeals;
const updateMeal = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const { id } = req.params;
        const { quantityGrams, mealType } = req.body;
        const parsedQty = Number(quantityGrams);
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
            return res.status(400).json({ error: "quantityGrams must be a positive number" });
        }
        const existing = await prisma_1.prisma.mealLog.findFirst({
            where: { id, userId: req.userId },
        });
        if (!existing)
            return res.status(404).json({ error: "Meal not found" });
        const ratio = existing.quantityGrams > 0 ? parsedQty / existing.quantityGrams : 0;
        const scaleOptional = (val) => val !== null && val !== undefined ? val * ratio : null;
        const updated = await prisma_1.prisma.mealLog.update({
            where: { id },
            data: {
                quantityGrams: parsedQty,
                totalCalories: existing.totalCalories * ratio,
                proteins: scaleOptional(existing.proteins),
                carbs: scaleOptional(existing.carbs),
                fats: scaleOptional(existing.fats),
                ...(mealType ? { mealType } : {}),
            },
        });
        res.json(updated);
    }
    catch (error) {
        console.error("Update meal error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.updateMeal = updateMeal;
const copyMeals = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const { sourceStartDate, sourceEndDate, targetDate, mealType } = req.body;
        if (!sourceStartDate || !sourceEndDate || !targetDate) {
            return res.status(400).json({
                error: "sourceStartDate, sourceEndDate, and targetDate are required",
            });
        }
        const startRange = new Date(sourceStartDate);
        const endRange = new Date(sourceEndDate);
        const targetConsumedAt = new Date(targetDate);
        if (Number.isNaN(startRange.getTime()) ||
            Number.isNaN(endRange.getTime()) ||
            Number.isNaN(targetConsumedAt.getTime())) {
            return res.status(400).json({ error: "Invalid date parameters" });
        }
        const sourceMeals = await prisma_1.prisma.mealLog.findMany({
            where: {
                userId: req.userId,
                consumedAt: {
                    gte: startRange,
                    lte: endRange,
                },
                ...(mealType ? { mealType } : {}),
            },
            orderBy: { consumedAt: "asc" },
        });
        if (sourceMeals.length === 0) {
            return res.status(200).json({ copiedCount: 0, meals: [] });
        }
        const created = await prisma_1.prisma.$transaction(sourceMeals.map((m) => prisma_1.prisma.mealLog.create({
            data: {
                userId: req.userId,
                name: m.name,
                source: m.source,
                externalId: m.externalId,
                mealType: m.mealType,
                quantityGrams: m.quantityGrams,
                totalCalories: m.totalCalories,
                proteins: m.proteins,
                carbs: m.carbs,
                fats: m.fats,
                consumedAt: targetConsumedAt,
            },
        })));
        res.status(201).json({ copiedCount: created.length, meals: created });
    }
    catch (error) {
        console.error("Copy meals error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.copyMeals = copyMeals;
const toLocalDayKey = (date, tzOffsetMinutes) => {
    const localMs = date.getTime() - tzOffsetMinutes * 60000;
    return new Date(localMs).toISOString().slice(0, 10);
};
const shiftDayKey = (dayKey, deltaDays) => {
    const d = new Date(`${dayKey}T12:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + deltaDays);
    return d.toISOString().slice(0, 10);
};
const getMealStreak = async (req, res) => {
    if (!req.userId)
        return res.sendStatus(401);
    try {
        const rawOffset = Number(req.query.tzOffsetMinutes);
        const tzOffsetMinutes = Number.isFinite(rawOffset) ? rawOffset : 0;
        const logs = await prisma_1.prisma.mealLog.findMany({
            where: { userId: req.userId },
            select: { consumedAt: true },
            orderBy: { consumedAt: "desc" },
        });
        const dayCounts = new Map();
        for (const log of logs) {
            const key = toLocalDayKey(log.consumedAt, tzOffsetMinutes);
            dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
        }
        const todayKey = toLocalDayKey(new Date(), tzOffsetMinutes);
        const yesterdayKey = shiftDayKey(todayKey, -1);
        const loggedToday = (dayCounts.get(todayKey) || 0) > 0;
        // Friendly streak: counts consecutive days ending today, or ending yesterday if today isn't logged yet
        let currentStreak = 0;
        let cursor = loggedToday
            ? todayKey
            : (dayCounts.get(yesterdayKey) || 0) > 0
                ? yesterdayKey
                : null;
        while (cursor && (dayCounts.get(cursor) || 0) > 0) {
            currentStreak += 1;
            cursor = shiftDayKey(cursor, -1);
        }
        // Best streak across all logged days
        const sortedDays = Array.from(dayCounts.keys()).sort();
        let bestStreak = 0;
        let run = 0;
        let prevDay = null;
        for (const day of sortedDays) {
            if (prevDay && shiftDayKey(prevDay, 1) === day) {
                run += 1;
            }
            else {
                run = 1;
            }
            if (run > bestStreak)
                bestStreak = run;
            prevDay = day;
        }
        const weekdayLabels = ["D", "L", "M", "M", "J", "V", "S"];
        const last7Days = Array.from({ length: 7 }, (_, index) => {
            const dayKey = shiftDayKey(todayKey, index - 6);
            const count = dayCounts.get(dayKey) || 0;
            const dayOfWeek = new Date(`${dayKey}T12:00:00.000Z`).getUTCDay();
            return {
                date: dayKey,
                label: weekdayLabels[dayOfWeek],
                count,
                logged: count > 0,
                isToday: dayKey === todayKey,
            };
        });
        let daysLoggedLast30 = 0;
        for (let i = 0; i < 30; i += 1) {
            const dayKey = shiftDayKey(todayKey, -i);
            if ((dayCounts.get(dayKey) || 0) > 0)
                daysLoggedLast30 += 1;
        }
        res.json({
            currentStreak,
            bestStreak,
            loggedToday,
            daysLoggedLast30,
            last7Days,
        });
    }
    catch (error) {
        console.error("Get meal streak error:", error);
        res.status(500).json({ error: error.message });
    }
};
exports.getMealStreak = getMealStreak;
