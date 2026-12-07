/**
 * TradeBook Google Drive Backup Worker
 * Deploy this file to the Cloudflare Worker named `tradebook-drive`.
 * Keep the existing `worker.js` in this ZIP for TradeBook OTP/Brevo; it is a
 * different service and must not be replaced with this file.
 *
 * Routes:
 *   GET  /health
 *   POST /api/drive/connect
 *   GET  /oauth/callback
 *   GET  /api/drive/status
 *   POST /api/drive/backup
 *   GET  /api/drive/backups
 *   POST /api/drive/restore
 *   POST /api/drive/disconnect
 *   POST /api/drive/account-delete
 *
 * Required KV binding: DRIVE_KV
 * Required variables: GOOGLE_CLIENT_ID, GOOGLE_REDIRECT_URI,
 *   FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY, APP_RETURN_URL, ALLOWED_ORIGIN
 * Required secrets: GOOGLE_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY
 */

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_DRIVE_API = "https://www.googleapis.com/drive/v3";
const GOOGLE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const OIDC_SCOPES = "openid email profile";
const DRIVE_FOLDER_NAME = "TradeLedger Backups";
const LEGACY_BACKUP_NAME = "TradeLedger-Backup.json";
const BACKUP_PREFIX = "TradeBook-Backup-";
const STATE_TTL_SECONDS = 600;
const MAX_BACKUP_BYTES = 40 * 1024 * 1024;

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGIN || "https://tradebook-collab.github.io")
    .split(",").map(value => value.trim()).filter(Boolean);
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400"
  };
  if (allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function jsonResponse(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function htmlResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    }
  });
}

function messageOf(error) {
  return error instanceof Error ? error.message : "Unexpected server error.";
}

function randomBase64Url(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeJwtPayload(token) {
  try {
    const part = String(token).split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(atob(padded));
  } catch (_) {
    return null;
  }
}

async function verifyFirebaseIdToken(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();
  if (!idToken || idToken.length > 8192) {
    const error = new Error("Sign in to your TradeBook account and try again.");
    error.status = 401;
    throw error;
  }
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_WEB_API_KEY) {
    throw new Error("Firebase verification is not configured on this Worker.");
  }

  // Identity Toolkit validates the supplied Firebase ID token and resolves its UID.
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );
  const lookup = await response.json().catch(() => ({}));
  const user = Array.isArray(lookup.users) ? lookup.users[0] : null;
  const claims = decodeJwtPayload(idToken);
  const now = Math.floor(Date.now() / 1000);
  if (!response.ok || !user?.localId || user.disabled === true || !claims ||
      claims.aud !== env.FIREBASE_PROJECT_ID ||
      claims.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}` ||
      claims.sub !== user.localId ||
      !Number.isFinite(claims.exp) || claims.exp <= now) {
    const error = new Error("Your TradeBook login session is invalid. Please sign in again.");
    error.status = 401;
    throw error;
  }
  return { uid: user.localId, email: user.email || claims.email || "" };
}

function decodeBase64(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encodeBase64(bytes) {
  let binary = "";
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

async function encryptionKey(env) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("TOKEN_ENCRYPTION_KEY is missing.");
  const raw = decodeBase64(env.TOKEN_ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be base64 for exactly 32 random bytes.");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptToken(token, uid, env) {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(`TradeBookDrive:${uid}`);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    new TextEncoder().encode(token)
  );
  return { iv: encodeBase64(iv), ciphertext: encodeBase64(new Uint8Array(encrypted)) };
}

async function decryptToken(record, uid, env) {
  const key = await encryptionKey(env);
  const iv = decodeBase64(record.iv);
  const ciphertext = decodeBase64(record.ciphertext);
  const additionalData = new TextEncoder().encode(`TradeBookDrive:${uid}`);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    ciphertext
  );
  return new TextDecoder().decode(decrypted);
}

function requireDriveConfig(env) {
  const required = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "DRIVE_KV"];
  const missing = required.filter(key => !env[key]);
  if (missing.length) throw new Error(`Worker setup is incomplete. Missing: ${missing.join(", ")}`);
}

async function getConnection(uid, env) {
  const raw = await env.DRIVE_KV.get(`user:${uid}`);
  return raw ? JSON.parse(raw) : null;
}

async function getGoogleAccessToken(uid, env) {
  const connection = await getConnection(uid, env);
  if (!connection?.refreshToken) {
    const error = new Error("Google Drive is not connected to this TradeBook account.");
    error.status = 409;
    throw error;
  }
  const refreshToken = await decryptToken(connection.refreshToken, uid, env);
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    if (data.error === "invalid_grant") await env.DRIVE_KV.delete(`user:${uid}`);
    const error = new Error(data.error === "invalid_grant"
      ? "Google Drive connection expired or was revoked. Connect Google Drive again."
      : "Could not refresh the Google Drive access token.");
    error.status = 401;
    throw error;
  }
  return data.access_token;
}

async function googleDriveRequest(accessToken, url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${accessToken}`);
  return fetch(url, { ...options, headers });
}

async function findOrCreateBackupFolder(accessToken) {
  const query = `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const url = new URL(`${GOOGLE_DRIVE_API}/files`);
  url.searchParams.set("q", query);
  url.searchParams.set("spaces", "drive");
  url.searchParams.set("pageSize", "100");
  url.searchParams.set("fields", "files(id,name,mimeType)");
  const response = await googleDriveRequest(accessToken, url.toString());
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || "Could not search Google Drive for the backup folder.");
  if (data.files?.length) return data.files[0].id;

  const createResponse = await googleDriveRequest(accessToken, `${GOOGLE_DRIVE_API}/files?fields=id,name,mimeType`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" })
  });
  const folder = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok || !folder.id) throw new Error(folder.error?.message || "Could not create the Google Drive backup folder.");
  return folder.id;
}

function isTradeBookBackupName(name) {
  return name === LEGACY_BACKUP_NAME || (typeof name === "string" && name.startsWith(BACKUP_PREFIX) && name.endsWith(".json"));
}

async function listBackupFiles(accessToken) {
  const folderId = await findOrCreateBackupFolder(accessToken);
  const query = `'${folderId}' in parents and trashed=false`;
  const url = new URL(`${GOOGLE_DRIVE_API}/files`);
  url.searchParams.set("q", query);
  url.searchParams.set("spaces", "drive");
  url.searchParams.set("pageSize", "1000");
  url.searchParams.set("orderBy", "modifiedTime desc");
  url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,size,modifiedTime)");
  const files = [];
  let pageToken = "";
  do {
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await googleDriveRequest(accessToken, url.toString());
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || "Could not list Google Drive backups.");
    files.push(...(data.files || []).filter(file => file.mimeType !== "application/vnd.google-apps.folder" && isTradeBookBackupName(file.name)));
    pageToken = data.nextPageToken || "";
  } while (pageToken && files.length < 5000);
  files.sort((a, b) => new Date(b.modifiedTime || 0) - new Date(a.modifiedTime || 0));
  return { folderId, files };
}

function createBackupFilename() {
  const date = new Date();
  const pad = value => String(value).padStart(2, "0");
  return `${BACKUP_PREFIX}${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z.json`;
}

// Create a new dated file for every backup so the Restore dropdown can show history.
// Resumable upload supports backup files larger than the 5 MB multipart range.
async function uploadBackup(accessToken, folderId, rawJson) {
  const metadata = {
    name: createBackupFilename(),
    mimeType: "application/json",
    parents: [folderId]
  };
  const startResponse = await googleDriveRequest(
    accessToken,
    `${GOOGLE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "application/json",
        "X-Upload-Content-Length": String(new TextEncoder().encode(rawJson).byteLength)
      },
      body: JSON.stringify(metadata)
    }
  );
  if (!startResponse.ok) {
    const error = await startResponse.json().catch(() => ({}));
    throw new Error(error.error?.message || "Could not start the Google Drive backup upload.");
  }
  const uploadUrl = startResponse.headers.get("Location");
  if (!uploadUrl) throw new Error("Google Drive did not return a resumable upload URL.");

  const uploadResponse = await googleDriveRequest(accessToken, uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: rawJson
  });
  const file = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok || !file.id) throw new Error(file.error?.message || "Google Drive could not save the backup.");
  return file;
}

async function revokeAndDelete(uid, env) {
  const connection = await getConnection(uid, env);
  if (connection?.refreshToken) {
    try {
      const refreshToken = await decryptToken(connection.refreshToken, uid, env);
      await fetch(GOOGLE_REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken })
      });
    } catch (error) {
      console.error("Google token revocation request failed:", messageOf(error));
    }
  }
  // Remove the encrypted token record even if Google's revoke endpoint is unavailable.
  await env.DRIVE_KV.delete(`user:${uid}`);
  return true;
}

async function handleOAuthCallback(request, env) {
  requireDriveConfig(env);
  const url = new URL(request.url);
  const providerError = url.searchParams.get("error");
  if (providerError) {
    const safeError = providerError.replace(/[<>"']/g, "");
    return htmlResponse(`<h2>Google connection was not completed</h2><p>${safeError}</p><p>Return to TradeBook and try again.</p>`, 400);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state.length > 256) return htmlResponse("<h2>Invalid Google OAuth callback.</h2>", 400);

  const stateKey = `oauth:${state}`;
  const stateRaw = await env.DRIVE_KV.get(stateKey);
  await env.DRIVE_KV.delete(stateKey);
  if (!stateRaw) return htmlResponse("<h2>This connection request expired. Return to TradeBook and try again.</h2>", 400);
  const stateData = JSON.parse(stateRaw);
  if (!stateData?.uid || !stateData?.codeVerifier) return htmlResponse("<h2>Invalid connection state.</h2>", 400);

  const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
      code_verifier: stateData.codeVerifier
    })
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) {
    console.error("Google token exchange failed:", tokenData.error || tokenResponse.status);
    return htmlResponse("<h2>Google connection failed.</h2><p>Return to TradeBook and try connecting again.</p>", 400);
  }

  let refreshToken = tokenData.refresh_token;
  if (!refreshToken) {
    const previous = await getConnection(stateData.uid, env);
    if (previous?.refreshToken) refreshToken = await decryptToken(previous.refreshToken, stateData.uid, env);
  }
  if (!refreshToken) {
    return htmlResponse("<h2>Google did not return offline access.</h2><p>Reconnect and approve access again.</p>", 400);
  }

  const userInfoResponse = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  const userInfo = await userInfoResponse.json().catch(() => ({}));
  const encryptedRefreshToken = await encryptToken(refreshToken, stateData.uid, env);
  const now = new Date().toISOString();
  await env.DRIVE_KV.put(`user:${stateData.uid}`, JSON.stringify({
    uid: stateData.uid,
    googleEmail: userInfo.email || "Google account",
    googleSub: userInfo.sub || "",
    refreshToken: encryptedRefreshToken,
    connectedAt: now,
    updatedAt: now
  }));

  const returnUrl = new URL(env.APP_RETURN_URL || "https://tradebook-collab.github.io/Trade-Book/");
  returnUrl.searchParams.set("drive", "connected");
  return Response.redirect(returnUrl.toString(), 302);
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (method === "GET" && path === "/health") {
    return jsonResponse(request, env, { ok: true, service: "TradeBook Google Drive Worker", version: 2 });
  }
  if (method === "GET" && path === "/oauth/callback") {
    try { return await handleOAuthCallback(request, env); }
    catch (error) {
      console.error("OAuth callback error:", messageOf(error));
      return htmlResponse("<h2>Google connection failed.</h2><p>Return to TradeBook and try again.</p>", 500);
    }
  }

  const allowed = String(env.ALLOWED_ORIGIN || "https://tradebook-collab.github.io").split(",").map(value => value.trim());
  const origin = request.headers.get("Origin") || "";
  if (origin && !allowed.includes(origin)) return jsonResponse(request, env, { ok: false, error: "Origin not allowed." }, 403);

  let user;
  try { user = await verifyFirebaseIdToken(request, env); }
  catch (error) { return jsonResponse(request, env, { ok: false, error: messageOf(error) }, error.status || 401); }

  try {
    requireDriveConfig(env);
    if (path === "/api/drive/connect" && method === "POST") {
      const state = randomBase64Url(32);
      const codeVerifier = randomBase64Url(64);
      const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
      const codeChallenge = encodeBase64(new Uint8Array(challenge)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      await env.DRIVE_KV.put(`oauth:${state}`, JSON.stringify({ uid: user.uid, codeVerifier, createdAt: Date.now() }), { expirationTtl: STATE_TTL_SECONDS });
      const authUrl = new URL(GOOGLE_AUTH_URL);
      authUrl.search = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        response_type: "code",
        scope: `${OIDC_SCOPES} ${DRIVE_SCOPE}`,
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state
      }).toString();
      return jsonResponse(request, env, { ok: true, authorizationUrl: authUrl.toString(), expiresIn: STATE_TTL_SECONDS });
    }

    if (path === "/api/drive/status" && method === "GET") {
      const connection = await getConnection(user.uid, env);
      return jsonResponse(request, env, {
        ok: true,
        connected: Boolean(connection?.refreshToken),
        googleEmail: connection?.googleEmail || null,
        connectedAt: connection?.connectedAt || null
      });
    }

    if (path === "/api/drive/disconnect" && method === "POST") {
      await revokeAndDelete(user.uid, env);
      return jsonResponse(request, env, { ok: true, connected: false, message: "Google Drive disconnected." });
    }

    if (path === "/api/drive/account-delete" && method === "POST") {
      await revokeAndDelete(user.uid, env);
      return jsonResponse(request, env, { ok: true, connected: false, message: "Google Drive access removed. The app may now delete this Firebase account." });
    }

    if (path === "/api/drive/backup" && method === "POST") {
      const raw = await request.text();
      const size = new TextEncoder().encode(raw).byteLength;
      if (!raw || size > MAX_BACKUP_BYTES) {
        return jsonResponse(request, env, { ok: false, error: "Backup is empty or larger than the 40 MB Worker limit. Reduce attachment sizes and retry." }, 413);
      }
      let backup;
      try { backup = JSON.parse(raw); }
      catch (_) { return jsonResponse(request, env, { ok: false, error: "Backup data must be valid JSON." }, 400); }
      if (!backup || typeof backup !== "object" || Array.isArray(backup) || backup.app !== "TradeBook" || !Array.isArray(backup.trades) || !Array.isArray(backup.fields)) {
        return jsonResponse(request, env, { ok: false, error: "Invalid TradeBook backup data." }, 400);
      }
      const accessToken = await getGoogleAccessToken(user.uid, env);
      const folderId = await findOrCreateBackupFolder(accessToken);
      const file = await uploadBackup(accessToken, folderId, raw);
      return jsonResponse(request, env, {
        ok: true,
        message: "Backup completed.",
        file: {
          id: file.id,
          name: file.name,
          size: file.size || String(size),
          modifiedTime: file.modifiedTime || new Date().toISOString()
        }
      });
    }

    if (path === "/api/drive/backups" && method === "GET") {
      const connection = await getConnection(user.uid, env);
      if (!connection?.refreshToken) return jsonResponse(request, env, { ok: true, connected: false, files: [] });
      const accessToken = await getGoogleAccessToken(user.uid, env);
      const result = await listBackupFiles(accessToken);
      return jsonResponse(request, env, { ok: true, connected: true, files: result.files.map(file => ({
        id: file.id,
        name: file.name,
        size: file.size || null,
        modifiedTime: file.modifiedTime || null
      })) });
    }

    if (path === "/api/drive/restore" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const fileId = String(body.fileId || "").trim();
      if (!fileId || !/^[a-zA-Z0-9_-]{8,200}$/.test(fileId)) {
        return jsonResponse(request, env, { ok: false, error: "A valid backup fileId is required." }, 400);
      }
      const accessToken = await getGoogleAccessToken(user.uid, env);
      const permitted = await listBackupFiles(accessToken);
      if (!permitted.files.some(file => file.id === fileId)) {
        return jsonResponse(request, env, { ok: false, error: "The selected file is not a TradeBook backup in your TradeLedger Backups folder." }, 404);
      }
      const response = await googleDriveRequest(accessToken, `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`);
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return jsonResponse(request, env, { ok: false, error: error.error?.message || "Could not download the selected backup." }, response.status);
      }
      const raw = await response.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES) {
        return jsonResponse(request, env, { ok: false, error: "The selected backup is larger than the supported restore size." }, 413);
      }
      let backupData;
      try {
        backupData = JSON.parse(raw);
      } catch (_) {
        return jsonResponse(request, env, { ok: false, error: "The selected Drive file is not valid TradeBook JSON." }, 422);
      }
      if (!backupData || typeof backupData !== "object" || Array.isArray(backupData) || backupData.app !== "TradeBook" || !Array.isArray(backupData.trades) || !Array.isArray(backupData.fields)) {
        return jsonResponse(request, env, { ok: false, error: "Invalid TradeBook backup file." }, 422);
      }
      return jsonResponse(request, env, { ok: true, backup: backupData });
    }

    return jsonResponse(request, env, { ok: false, error: "Route not found." }, 404);
  } catch (error) {
    console.error("Drive Worker request error:", messageOf(error));
    return jsonResponse(request, env, { ok: false, error: messageOf(error) }, error.status || 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleApi(request, env);
  }
};
