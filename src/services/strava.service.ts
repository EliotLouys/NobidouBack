import axios from "axios";
import { prisma } from "../lib/prisma";
import { encrypt, decrypt } from "../lib/encryption";

const STRAVA_OAUTH_TOKEN_URL = "https://www.strava.com/oauth/token";
export const STRAVA_API_BASE_URL =
  process.env.STRAVA_API_BASE_URL || "https://www.strava.com/api/v3";
const TOKEN_EXPIRY_SAFETY_WINDOW_SECONDS = 60;

export type StravaIdInput = string | number | bigint;

export interface StravaApiActivity {
  id: number;
  id_str?: string;
  name: string;
  distance: number;
  moving_time: number;
  elapsed_time?: number;
  total_elevation_gain?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_speed?: number;
  max_speed?: number;
  average_watts?: number;
  commute?: boolean;
  pr_count?: number;
  device_name?: string;
  map?: {
    summary_polyline?: string | null;
    polyline?: string | null;
  } | null;
  calories?: number;
  start_date: string;
  type?: string;
  sport_type?: string;
}

type OAuthTokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athlete?: {
    id: number;
    id_str?: string;
    firstname?: string;
  };
};

/**
 * Resolves a Strava entity identifier preferring `id_str` to avoid 64-bit
 * integer precision loss in JavaScript.
 */
export const resolveStravaIdString = (
  entity?: { id?: StravaIdInput; id_str?: string } | null,
): string | null => {
  if (!entity) return null;
  if (typeof entity.id_str === "string" && entity.id_str.length > 0) {
    return entity.id_str;
  }
  if (entity.id !== undefined && entity.id !== null) {
    return String(entity.id);
  }
  return null;
};

export const resolveStravaBigIntId = (
  entity?: { id?: StravaIdInput; id_str?: string } | null,
): bigint | null => {
  const idStr = resolveStravaIdString(entity);
  return idStr ? BigInt(idStr) : null;
};

/**
 * Extracts a numeric or string ID directly from raw JSON so 64-bit integers
 * exceeding Number.MAX_SAFE_INTEGER are not corrupted by JSON.parse.
 */
export const parseJsonIdField = (
  rawJson: string | undefined,
  field: string,
  fallback?: unknown,
): string | null => {
  if (rawJson) {
    const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = rawJson.match(
      new RegExp(`"${escapedField}"\\s*:\\s*(?:"(\\d+)"|(\\d+))`),
    );
    if (match) {
      return match[1] ?? match[2] ?? null;
    }
  }
  if (fallback !== undefined && fallback !== null) {
    return String(fallback);
  }
  return null;
};

export const resolveActivitySportType = (activity: {
  sport_type?: string | null;
  type?: string | null;
}): string => activity.sport_type || activity.type || "Workout";

export const buildActivityUpdateData = (activity: StravaApiActivity) => ({
  name: activity.name,
  distance: activity.distance ?? 0,
  movingTime: activity.moving_time ?? 0,
  elapsedTime: activity.elapsed_time ?? null,
  elevationGain: activity.total_elevation_gain ?? 0,
  averageHeartrate: activity.average_heartrate ?? null,
  maxHeartrate: activity.max_heartrate ?? null,
  averageSpeed: activity.average_speed ?? null,
  maxSpeed: activity.max_speed ?? null,
  averageWatts: activity.average_watts ?? null,
  commute: Boolean(activity.commute),
  prCount: activity.pr_count ?? 0,
  summaryPolyline:
    activity.map?.summary_polyline || activity.map?.polyline || null,
  deviceName: activity.device_name ?? null,
  calories: activity.calories || 0,
  startDate: new Date(activity.start_date),
  type: resolveActivitySportType(activity),
});

export const buildActivityCreateData = (
  activity: StravaApiActivity,
  userId: string,
) => {
  const activityId = resolveStravaBigIntId(activity);
  if (activityId === null) {
    throw new Error("Invalid Strava activity payload: missing id/id_str");
  }
  return {
    id: activityId,
    userId,
    ...buildActivityUpdateData(activity),
  };
};

const nowInSeconds = () => Math.floor(Date.now() / 1000);

const requireStravaClientCredentials = () => {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing STRAVA_CLIENT_ID or STRAVA_CLIENT_SECRET");
  }
  return { clientId, clientSecret };
};

const shouldRefreshToken = (expiresAt: number | null) => {
  if (!expiresAt) return true;
  return expiresAt <= nowInSeconds() + TOKEN_EXPIRY_SAFETY_WINDOW_SECONDS;
};

export const exchangeStravaCode = async (code: string) => {
  const { clientId, clientSecret } = requireStravaClientCredentials();
  const resp = await axios.post<OAuthTokenResponse>(STRAVA_OAUTH_TOKEN_URL, {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    grant_type: "authorization_code",
  });
  return resp.data;
};

export const refreshStravaAccessToken = async (refreshToken: string) => {
  const { clientId, clientSecret } = requireStravaClientCredentials();
  const resp = await axios.post<OAuthTokenResponse>(STRAVA_OAUTH_TOKEN_URL, {
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  return resp.data;
};

const ensureValidTokenForUser = async (user: {
  id: string;
  stravaAccessToken: string | null;
  stravaRefreshToken: string | null;
  stravaTokenExpiresAt: number | null;
}) => {
  const decryptedAccessToken = decrypt(user.stravaAccessToken);
  const decryptedRefreshToken = decrypt(user.stravaRefreshToken);

  if (!decryptedAccessToken || !decryptedRefreshToken) {
    throw new Error("Strava account is not connected for this user");
  }

  if (!shouldRefreshToken(user.stravaTokenExpiresAt)) {
    return decryptedAccessToken;
  }

  const refreshed = await refreshStravaAccessToken(decryptedRefreshToken);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      stravaAccessToken: encrypt(refreshed.access_token),
      stravaRefreshToken: encrypt(refreshed.refresh_token),
      stravaTokenExpiresAt: refreshed.expires_at,
    },
  });
  return refreshed.access_token;
};

export const getValidStravaAccessTokenByUserId = async (userId: string) => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new Error("User not found");
  }
  return ensureValidTokenForUser(user);
};

export const getValidStravaAccessTokenByStravaId = async (stravaId: bigint) => {
  const user = await prisma.user.findUnique({ where: { stravaId } });
  if (!user) {
    return null;
  }
  const accessToken = await ensureValidTokenForUser(user);
  return { user, accessToken };
};

export const getDetailedActivity = async (
  activityId: StravaIdInput,
  accessToken: string,
): Promise<StravaApiActivity> => {
  const resp = await axios.get<StravaApiActivity>(
    `${STRAVA_API_BASE_URL}/activities/${String(activityId)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  return resp.data;
};

export const getAthleteActivities = async (
  accessToken: string,
  perPage = 100,
): Promise<StravaApiActivity[]> => {
  const resp = await axios.get<StravaApiActivity[]>(
    `${STRAVA_API_BASE_URL}/athlete/activities`,
    {
      params: { per_page: perPage },
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  return resp.data;
};

export const initStravaWebhook = async () => {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  const verifyToken = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
  const publicUrl = process.env.APP_PUBLIC_URL;

  if (!clientId || !clientSecret || !verifyToken || !publicUrl) {
    console.warn(
      "Variables d'environnement manquantes, initialisation du webhook Strava ignorée.",
    );
    return;
  }

  const callbackUrl = `${publicUrl}/api/strava/webhook`;

  try {
    // 1. Récupérer l'abonnement actif
    const { data: subscriptions } = await axios.get(
      `${STRAVA_API_BASE_URL}/push_subscriptions`,
      {
        params: { client_id: clientId, client_secret: clientSecret },
      },
    );

    if (subscriptions.length > 0) {
      const currentSub = subscriptions[0];

      // Si l'URL est déjà la bonne, on ne touche à rien
      if (currentSub.callback_url === callbackUrl) {
        console.log(`Webhook Strava déjà actif sur : ${callbackUrl}`);
        return;
      }

      // Si l'URL a changé (ex: nouveau Ngrok), on supprime l'ancien
      console.log(
        `🔄 URL différente détectée. Suppression de l'abonnement ID: ${currentSub.id}`,
      );
      await axios.delete(
        `${STRAVA_API_BASE_URL}/push_subscriptions/${currentSub.id}`,
        {
          params: { client_id: clientId, client_secret: clientSecret },
        },
      );
    }

    // 2. Créer le nouvel abonnement
    console.log(`🚀 Création du webhook Strava sur : ${callbackUrl}`);
    await axios.post(`${STRAVA_API_BASE_URL}/push_subscriptions`, {
      client_id: clientId,
      client_secret: clientSecret,
      callback_url: callbackUrl,
      verify_token: verifyToken,
    });

    console.log("✅ Abonnement Webhook Strava initialisé avec succès.");
  } catch (error: any) {
    console.error(
      "❌ Échec de l'initialisation du webhook Strava :",
      error.response?.data || error.message,
    );
  }
};
