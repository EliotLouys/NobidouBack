"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initStravaWebhook = exports.getAthleteActivities = exports.getDetailedActivity = exports.getValidStravaAccessTokenByStravaId = exports.getValidStravaAccessTokenByUserId = exports.refreshStravaAccessToken = exports.exchangeStravaCode = exports.buildActivityCreateData = exports.resolveActivitySportType = exports.parseJsonIdField = exports.resolveStravaBigIntId = exports.resolveStravaIdString = exports.STRAVA_API_BASE_URL = void 0;
const axios_1 = __importDefault(require("axios"));
const prisma_1 = require("../lib/prisma");
const encryption_1 = require("../lib/encryption");
const STRAVA_OAUTH_TOKEN_URL = "https://www.strava.com/oauth/token";
exports.STRAVA_API_BASE_URL = process.env.STRAVA_API_BASE_URL || "https://www.strava.com/api/v3";
const TOKEN_EXPIRY_SAFETY_WINDOW_SECONDS = 60;
/**
 * Resolves a Strava entity identifier preferring `id_str` to avoid 64-bit
 * integer precision loss in JavaScript.
 */
const resolveStravaIdString = (entity) => {
    if (!entity)
        return null;
    if (typeof entity.id_str === "string" && entity.id_str.length > 0) {
        return entity.id_str;
    }
    if (entity.id !== undefined && entity.id !== null) {
        return String(entity.id);
    }
    return null;
};
exports.resolveStravaIdString = resolveStravaIdString;
const resolveStravaBigIntId = (entity) => {
    const idStr = (0, exports.resolveStravaIdString)(entity);
    return idStr ? BigInt(idStr) : null;
};
exports.resolveStravaBigIntId = resolveStravaBigIntId;
/**
 * Extracts a numeric or string ID directly from raw JSON so 64-bit integers
 * exceeding Number.MAX_SAFE_INTEGER are not corrupted by JSON.parse.
 */
const parseJsonIdField = (rawJson, field, fallback) => {
    if (rawJson) {
        const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const match = rawJson.match(new RegExp(`"${escapedField}"\\s*:\\s*(?:"(\\d+)"|(\\d+))`));
        if (match) {
            return match[1] ?? match[2] ?? null;
        }
    }
    if (fallback !== undefined && fallback !== null) {
        return String(fallback);
    }
    return null;
};
exports.parseJsonIdField = parseJsonIdField;
const resolveActivitySportType = (activity) => activity.sport_type || activity.type || "Workout";
exports.resolveActivitySportType = resolveActivitySportType;
const buildActivityCreateData = (activity, userId) => {
    const activityId = (0, exports.resolveStravaBigIntId)(activity);
    if (activityId === null) {
        throw new Error("Invalid Strava activity payload: missing id/id_str");
    }
    return {
        id: activityId,
        userId,
        name: activity.name,
        distance: activity.distance ?? 0,
        movingTime: activity.moving_time ?? 0,
        calories: activity.calories || 0,
        startDate: new Date(activity.start_date),
        type: (0, exports.resolveActivitySportType)(activity),
    };
};
exports.buildActivityCreateData = buildActivityCreateData;
const nowInSeconds = () => Math.floor(Date.now() / 1000);
const requireStravaClientCredentials = () => {
    const clientId = process.env.STRAVA_CLIENT_ID;
    const clientSecret = process.env.STRAVA_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        throw new Error("Missing STRAVA_CLIENT_ID or STRAVA_CLIENT_SECRET");
    }
    return { clientId, clientSecret };
};
const shouldRefreshToken = (expiresAt) => {
    if (!expiresAt)
        return true;
    return expiresAt <= nowInSeconds() + TOKEN_EXPIRY_SAFETY_WINDOW_SECONDS;
};
const exchangeStravaCode = async (code) => {
    const { clientId, clientSecret } = requireStravaClientCredentials();
    const resp = await axios_1.default.post(STRAVA_OAUTH_TOKEN_URL, {
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
    });
    return resp.data;
};
exports.exchangeStravaCode = exchangeStravaCode;
const refreshStravaAccessToken = async (refreshToken) => {
    const { clientId, clientSecret } = requireStravaClientCredentials();
    const resp = await axios_1.default.post(STRAVA_OAUTH_TOKEN_URL, {
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
    });
    return resp.data;
};
exports.refreshStravaAccessToken = refreshStravaAccessToken;
const ensureValidTokenForUser = async (user) => {
    const decryptedAccessToken = (0, encryption_1.decrypt)(user.stravaAccessToken);
    const decryptedRefreshToken = (0, encryption_1.decrypt)(user.stravaRefreshToken);
    if (!decryptedAccessToken || !decryptedRefreshToken) {
        throw new Error("Strava account is not connected for this user");
    }
    if (!shouldRefreshToken(user.stravaTokenExpiresAt)) {
        return decryptedAccessToken;
    }
    const refreshed = await (0, exports.refreshStravaAccessToken)(decryptedRefreshToken);
    await prisma_1.prisma.user.update({
        where: { id: user.id },
        data: {
            stravaAccessToken: (0, encryption_1.encrypt)(refreshed.access_token),
            stravaRefreshToken: (0, encryption_1.encrypt)(refreshed.refresh_token),
            stravaTokenExpiresAt: refreshed.expires_at,
        },
    });
    return refreshed.access_token;
};
const getValidStravaAccessTokenByUserId = async (userId) => {
    const user = await prisma_1.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
        throw new Error("User not found");
    }
    return ensureValidTokenForUser(user);
};
exports.getValidStravaAccessTokenByUserId = getValidStravaAccessTokenByUserId;
const getValidStravaAccessTokenByStravaId = async (stravaId) => {
    const user = await prisma_1.prisma.user.findUnique({ where: { stravaId } });
    if (!user) {
        return null;
    }
    const accessToken = await ensureValidTokenForUser(user);
    return { user, accessToken };
};
exports.getValidStravaAccessTokenByStravaId = getValidStravaAccessTokenByStravaId;
const getDetailedActivity = async (activityId, accessToken) => {
    const resp = await axios_1.default.get(`${exports.STRAVA_API_BASE_URL}/activities/${String(activityId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    return resp.data;
};
exports.getDetailedActivity = getDetailedActivity;
const getAthleteActivities = async (accessToken, perPage = 100) => {
    const resp = await axios_1.default.get(`${exports.STRAVA_API_BASE_URL}/athlete/activities`, {
        params: { per_page: perPage },
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    return resp.data;
};
exports.getAthleteActivities = getAthleteActivities;
const initStravaWebhook = async () => {
    const clientId = process.env.STRAVA_CLIENT_ID;
    const clientSecret = process.env.STRAVA_CLIENT_SECRET;
    const verifyToken = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
    const publicUrl = process.env.APP_PUBLIC_URL;
    if (!clientId || !clientSecret || !verifyToken || !publicUrl) {
        console.warn("Variables d'environnement manquantes, initialisation du webhook Strava ignorée.");
        return;
    }
    const callbackUrl = `${publicUrl}/api/strava/webhook`;
    try {
        // 1. Récupérer l'abonnement actif
        const { data: subscriptions } = await axios_1.default.get(`${exports.STRAVA_API_BASE_URL}/push_subscriptions`, {
            params: { client_id: clientId, client_secret: clientSecret },
        });
        if (subscriptions.length > 0) {
            const currentSub = subscriptions[0];
            // Si l'URL est déjà la bonne, on ne touche à rien
            if (currentSub.callback_url === callbackUrl) {
                console.log(`Webhook Strava déjà actif sur : ${callbackUrl}`);
                return;
            }
            // Si l'URL a changé (ex: nouveau Ngrok), on supprime l'ancien
            console.log(`🔄 URL différente détectée. Suppression de l'abonnement ID: ${currentSub.id}`);
            await axios_1.default.delete(`${exports.STRAVA_API_BASE_URL}/push_subscriptions/${currentSub.id}`, {
                params: { client_id: clientId, client_secret: clientSecret },
            });
        }
        // 2. Créer le nouvel abonnement
        console.log(`🚀 Création du webhook Strava sur : ${callbackUrl}`);
        await axios_1.default.post(`${exports.STRAVA_API_BASE_URL}/push_subscriptions`, {
            client_id: clientId,
            client_secret: clientSecret,
            callback_url: callbackUrl,
            verify_token: verifyToken,
        });
        console.log("✅ Abonnement Webhook Strava initialisé avec succès.");
    }
    catch (error) {
        console.error("❌ Échec de l'initialisation du webhook Strava :", error.response?.data || error.message);
    }
};
exports.initStravaWebhook = initStravaWebhook;
