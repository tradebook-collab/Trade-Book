const ALLOWED_ORIGIN =
  "https://tradebook-collab.github.io";

const BREVO_ENDPOINT =
  "https://api.brevo.com/v3/smtp/email";

const SENDER_EMAIL =
  "tradebook2009@gmail.com";

const SENDER_NAME =
  "TradeBook";

const OTP_TTL = 120;          // 2 minutes
const RESET_TTL = 600;        // 10 minutes
const MAX_OTP_ATTEMPTS = 5;
const FIREBASE_WEB_API_KEY = "AIzaSyCh4hrI1N8OEvlr1Xmsq9Lx4Owd9Mwg2qE";


function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders()
    }
  });
}

function errorResponse(message, status = 400) {
  return jsonResponse({ success: false, message }, status);
}


function isValidEmail(email) {
  return (
    typeof email === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}


function isValidOtp(otp) {
  return (
    typeof otp === "string" &&
    /^\d{6}$/.test(otp)
  );
}


function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}


/* ==========================================
   OTP STORAGE + RATE LIMITING
   Codes are generated and validated only by the Worker.
========================================== */

function randomOtp() {
  // Rejection sampling avoids modulo bias in the 900,000 possible six-digit
  // codes. Web Crypto is the only source of entropy.
  const range = 900000;
  const limit = Math.floor(0x100000000 / range) * range;
  let value;
  do {
    value = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (value >= limit);
  return String(100000 + (value % range));
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(value))
  );
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function otpDigest(env, email, type, otp, salt) {
  const pepper = String(env.OTP_PEPPER || env.FIREBASE_PRIVATE_KEY || "");
  if (!pepper) throw new Error("Worker OTP signing secret is not configured.");
  return sha256Hex(`${pepper}|${email}|${type}|${salt}|${otp}`);
}

async function enforceRateLimit(env, key, maxCount, windowSeconds) {
  const current = await env.OTP_STORE.get(key, "json");
  const count = Number(current?.count || 0);
  if (count >= maxCount) {
    const error = new Error("Too many requests. Please wait before trying again.");
    error.status = 429;
    throw error;
  }
  try {
    await env.OTP_STORE.put(
      key,
      JSON.stringify({ count: count + 1, updatedAt: Date.now() }),
      { expirationTtl: windowSeconds }
    );
  } catch (_) {
    const error = new Error("Too many requests in a short time. Please wait a moment and try again.");
    error.status = 429;
    throw error;
  }
}

async function enforceIpSendLimit(env, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown-ip";
  const ipHash = await sha256Hex(ip);
  await enforceRateLimit(env, `rate:send:ip:${ipHash}`, 15, 600);
}

async function enforceSendLimits(env, email, type) {
  const emailHash = await sha256Hex(email);
  await enforceRateLimit(env, `rate:send:email-minute:${type}:${emailHash}`, 1, 60);
  await enforceRateLimit(env, `rate:send:email-hour:${type}:${emailHash}`, 5, 3600);
}

async function enforceVerifyLimits(env, request, email, type) {
  const emailHash = await sha256Hex(email);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown-ip";
  const ipHash = await sha256Hex(ip);
  // The OTP itself is limited to five bad guesses. These additional limits
  // slow down parallel requests that could race a KV read/modify/write.
  await enforceRateLimit(env, `rate:verify:email:${type}:${emailHash}`, 10, 120);
  await enforceRateLimit(env, `rate:verify:ip:${ipHash}`, 60, 600);
}

async function saveOtp(env, email, otp, type, uid = "") {
  const key = `otp:${type}:${email}`;
  const salt = randomToken();
  const otpHash = await otpDigest(env, email, type, otp, salt);
  await env.OTP_STORE.put(
    key,
    JSON.stringify({
      otpHash,
      salt,
      uid: uid || null,
      attempts: 0,
      createdAt: Date.now()
    }),
    { expirationTtl: OTP_TTL }
  );
}

async function verifyOtp(env, email, otp, type) {
  const key = `otp:${type}:${email}`;
  const data = await env.OTP_STORE.get(key, "json");
  if (!data || !data.otpHash || !data.salt) return false;

  if (Date.now() - Number(data.createdAt || 0) > OTP_TTL * 1000) {
    await env.OTP_STORE.delete(key);
    return false;
  }

  const submittedHash = await otpDigest(env, email, type, otp, data.salt);
  if (!constantTimeEqual(data.otpHash, submittedHash)) {
    const attempts = Number(data.attempts || 0) + 1;
    if (attempts >= MAX_OTP_ATTEMPTS) {
      await env.OTP_STORE.delete(key);
    } else {
      const originalExpiry = Math.floor(data.createdAt / 1000) + OTP_TTL;
      const minimumExpiry = Math.floor(Date.now() / 1000) + 60;
      try {
        await env.OTP_STORE.put(
          key,
          JSON.stringify({ ...data, attempts }),
          { expiration: Math.max(originalExpiry, minimumExpiry) }
        );
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  await env.OTP_STORE.delete(key);
  return data;
}

function bearerToken(request) {
  const value = request.headers.get("Authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function decodeJwtPayload(token) {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(atob(padded));
  } catch (_) {
    return null;
  }
}

async function verifyFirebaseIdToken(env, token, expectedEmail, requireRecentAuth = true) {
  const projectId = String(env.FIREBASE_PROJECT_ID || "").trim();
  const apiKey = String(env.FIREBASE_WEB_API_KEY || FIREBASE_WEB_API_KEY).trim();
  if (!projectId || !apiKey) throw new Error("Firebase token verification is not configured.");
  if (!token || token.length > 8192) {
    const error = new Error("Please sign in again to continue.");
    error.status = 401;
    throw error;
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token })
    }
  );
  const data = await response.json().catch(() => ({}));
  const user = Array.isArray(data?.users) ? data.users[0] : null;
  if (!response.ok || !user?.localId) {
    const error = new Error("Your login session is invalid or expired. Please sign in again.");
    error.status = 401;
    throw error;
  }

  const claims = decodeJwtPayload(token);
  if (
    !claims ||
    claims.aud !== projectId ||
    claims.iss !== `https://securetoken.google.com/${projectId}` ||
    claims.sub !== user.localId
  ) {
    const error = new Error("The Firebase login token is not valid for this TradeBook project.");
    error.status = 401;
    throw error;
  }

  const email = String(user.email || "").trim().toLowerCase();
  if (!email || email !== String(expectedEmail || "").trim().toLowerCase()) {
    const error = new Error("The signed-in account does not match this email address.");
    error.status = 403;
    throw error;
  }
  if (user.emailVerified !== true) {
    const error = new Error("Verify your email address before continuing.");
    error.status = 403;
    throw error;
  }

  const now = Date.now() / 1000;
  const authTime = Number(claims.auth_time || 0);
  const issuedAt = Number(claims.iat || 0);
  const expiresAt = Number(claims.exp || 0);
  if (!expiresAt || expiresAt <= now || !issuedAt || issuedAt > now + 60 ||
      !authTime || authTime > now + 60 ||
      (requireRecentAuth && now - authTime > 10 * 60)) {
    const error = new Error("For security, sign in again and repeat this action.");
    error.status = 401;
    throw error;
  }

  return { uid: user.localId, email, emailVerified: true, authTime };
}

async function createLoginSessionToken(env, identity) {
  const secret = String(env.OTP_PEPPER || env.FIREBASE_PRIVATE_KEY || "");
  if (!secret) throw new Error("Worker login-session signing secret is not configured.");
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    uid: identity.uid,
    email: identity.email,
    type: "tradebook_login_session",
    iat: now,
    exp: now + 12 * 60 * 60,
    nonce: randomToken()
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `tb1.${encodedPayload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function verifyLoginSessionToken(env, token, expectedUid, expectedEmail) {
  const secret = String(env.OTP_PEPPER || env.FIREBASE_PRIVATE_KEY || "");
  if (!secret || typeof token !== "string" || token.length > 4096) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "tb1") return false;
  let signatureBytes;
  try {
    const normalized = parts[2].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    signatureBytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch (_) { return false; }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const validSignature = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!validSignature) return false;

  const payload = decodeJwtPayload(token);
  const now = Math.floor(Date.now() / 1000);
  return Boolean(
    payload &&
    payload.type === "tradebook_login_session" &&
    payload.uid === expectedUid &&
    payload.email === expectedEmail &&
    Number(payload.exp) > now &&
    Number(payload.iat) <= now + 60
  );
}

async function handleVerifyLoginSession(request, env, body) {
  const email = String(body?.email || "").trim().toLowerCase();
  if (!isValidEmail(email)) return errorResponse("The login session is invalid.", 401);
  const identity = await verifyFirebaseIdToken(env, bearerToken(request), email, false);
  const valid = await verifyLoginSessionToken(
    env,
    String(body?.sessionToken || ""),
    identity.uid,
    identity.email
  );
  if (!valid) return errorResponse("Your email OTP session has expired. Please log in again.", 401);
  return jsonResponse({ success: true, message: "Login session verified." });
}

async function sendOtpEmail(env, email, otp, type) {
  const apiKey = String(env.BREVO_API_KEY || "").trim();
  if (!apiKey) throw new Error("BREVO_API_KEY is not configured in the Cloudflare Worker.");

  const info = getOtpInfo(type);
  const payload = {
    sender: { name: SENDER_NAME, email: SENDER_EMAIL },
    to: [{ email }],
    subject: info.subject,
    textContent: `${info.message}\n\nYour OTP is ${otp}.\n\nThis code is valid for 2 minutes.\n\nIf you did not request this action, ignore this email.`,
    htmlContent: buildOtpHtml(otp, type)
  };

  let response;
  try {
    response = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json"
      },
      body: JSON.stringify(payload)
    });
  } catch (_) {
    throw new Error("Could not connect to Brevo. Check the Worker network and API configuration.");
  }

  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details?.message || details?.code || "Brevo rejected the OTP email request.");
  }
  return true;
}

async function handleSendOtp(request, env, body, path) {
  const type = path === "/send-login-otp"
    ? "login"
    : String(body?.type || "reset").trim().toLowerCase();
  const email = String(body?.to || "").trim().toLowerCase();

  if (!isValidEmail(email)) return errorResponse("Enter a valid email address.", 400);
  if (!["reset", "change", "delete", "login"].includes(type)) {
    return errorResponse("Invalid OTP type.", 400);
  }

  let identity = null;
  if (type !== "reset") {
    identity = await verifyFirebaseIdToken(env, bearerToken(request), email, true);
  } else {
    // Forgot-password is unauthenticated, so spend the IP quota before any
    // Firebase Admin lookup. Unknown emails must not bypass abuse protection.
    await enforceIpSendLimit(env, request);
    let existingUser;
    try {
      existingUser = await findFirebaseUserByEmail(env, email);
    } catch (error) {
      throw new Error(error?.message || "Could not check the TradeBook account.");
    }
    // Do not reveal whether an email belongs to a TradeBook account.
    if (!existingUser?.localId) {
      return jsonResponse({ success: true, message: "If a TradeBook account exists for this email, an OTP has been sent." });
    }
    identity = { uid: existingUser.localId, email };
  }

  // Check the per-email limits after identity validation so unauthenticated
  // callers cannot consume another account's login/change/delete quota.
  // Reset already spent its IP quota before the Admin lookup above.
  if (type !== "reset") await enforceIpSendLimit(env, request);
  await enforceSendLimits(env, email, type);

  const otp = randomOtp();
  await saveOtp(env, email, otp, type, identity?.uid || "");
  try {
    await sendOtpEmail(env, email, otp, type);
  } catch (error) {
    await env.OTP_STORE.delete(`otp:${type}:${email}`).catch(() => {});
    throw error;
  }

  return jsonResponse({
    success: true,
    message: type === "reset"
      ? "If a TradeBook account exists for this email, an OTP has been sent."
      : "OTP sent successfully.",
    type
  });
}

async function handleVerifyOtp(request, env, body, path) {
  const type = path === "/verify-login-otp"
    ? "login"
    : String(body?.type || "reset").trim().toLowerCase();
  const email = String(body?.email || "").trim().toLowerCase();
  const otp = String(body?.otp || "").trim();

  if (!["reset", "login", "change", "delete"].includes(type)) {
    return errorResponse("OTP verification is not available for this type.", 400);
  }
  if (!isValidEmail(email)) return errorResponse("Enter a valid email address.", 400);
  if (!isValidOtp(otp)) return errorResponse("Enter the 6-digit OTP.", 400);
  await enforceVerifyLimits(env, request, email, type);

  let identity = null;
  if (type !== "reset") {
    identity = await verifyFirebaseIdToken(env, bearerToken(request), email, true);
  }

  const record = await verifyOtp(env, email, otp, type);
  if (!record) return errorResponse("Incorrect, expired, or already used OTP.", 400);

  if (type !== "reset") {
    if (!identity || record.uid !== identity.uid) {
      return errorResponse("This OTP does not belong to the current signed-in account.", 403);
    }
    if (type === "login") {
      const loginSessionToken = await createLoginSessionToken(env, identity);
      return jsonResponse({ success: true, message: "Login OTP verified successfully.", loginSessionToken });
    }
    return jsonResponse({ success: true, message: `${type} OTP verified successfully.` });
  }

  let user;
  try {
    user = await findFirebaseUserByEmail(env, email);
  } catch (error) {
    throw new Error(error?.message || "Could not verify the TradeBook account.");
  }
  if (!user?.localId) return errorResponse("Incorrect, expired, or already used OTP.", 400);

  const resetToken = randomToken();
  await saveResetToken(env, resetToken, email, user.localId);
  return jsonResponse({ success: true, message: "OTP verified successfully.", resetToken });
}

/* ==========================================
   RESET TOKEN STORAGE
========================================== */

function randomToken() {
  const bytes =
    crypto.getRandomValues(
      new Uint8Array(32)
    );

  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}


async function saveResetToken(
  env,
  token,
  email,
  localId
) {
  const key = `reset:${token}`;

  await env.OTP_STORE.put(
    key,
    JSON.stringify({
      email,
      localId,
      createdAt: Date.now()
    }),
    {
      expirationTtl: RESET_TTL
    }
  );
}


async function getResetToken(env, token) {
  if (
    typeof token !== "string" ||
    !token
  ) {
    return null;
  }

  return await env.OTP_STORE.get(
    `reset:${token}`,
    "json"
  );
}


async function consumeResetToken(env, token) {
  await env.OTP_STORE.delete(
    `reset:${token}`
  );
}


/* ==========================================
   FIREBASE SERVICE ACCOUNT AUTH
========================================== */

function base64UrlEncode(input) {
  let bytes;

  if (input instanceof Uint8Array) {
    bytes = input;
  } else {
    bytes = new TextEncoder().encode(
      String(input)
    );
  }

  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}


function pemToArrayBuffer(pem) {
  let value = String(pem || "").trim();

  // Cloudflare secrets may be pasted with surrounding quotes or literal \n  // sequences. Normalize both forms before decoding the PKCS#8 key.
  if ((value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  value = value
    .replace(/^\\uFEFF/, "")
    .replaceAll("\\n", "\n")
    .trim();

  const base64 = value
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "")
    .trim();

  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("FIREBASE_PRIVATE_KEY is not a valid base64 PKCS#8 private key.");
  }

  // Some secret editors/copy operations can remove terminal padding.
  // Restore only the missing Base64 padding before calling atob().
  const remainder = base64.length % 4;
  if (remainder === 1) {
    throw new Error("FIREBASE_PRIVATE_KEY has invalid Base64 length. Re-enter the complete private key.");
  }
  const paddedBase64 =
    remainder === 2 ? `${base64}==` :
    remainder === 3 ? `${base64}=` :
    base64;

  let binary;
  try {
    binary = atob(paddedBase64);
  } catch (_) {
    throw new Error("FIREBASE_PRIVATE_KEY could not be decoded. Re-enter the complete private key including BEGIN/END lines, without surrounding quotes.");
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}


async function createServiceAccountJwt(env) {
  const privateKey =
    String(
      env.FIREBASE_PRIVATE_KEY || ""
    ).replaceAll("\\n", "\n");

  const clientEmail =
    String(
      env.FIREBASE_CLIENT_EMAIL || ""
    ).trim();

  if (
    !privateKey ||
    !clientEmail
  ) {
    throw new Error(
      "Firebase service account is not configured."
    );
  }

  const now =
    Math.floor(
      Date.now() / 1000
    );

  const header = {
    alg: "RS256",
    typ: "JWT"
  };

  const claimSet = {
    iss: clientEmail,
    scope:
      "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform",
    aud:
      "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  };

  const unsigned =
    `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claimSet))}`;

  const key =
    await crypto.subtle.importKey(
      "pkcs8",
      pemToArrayBuffer(privateKey),
      {
        name:
          "RSASSA-PKCS1-v1_5",
        hash:
          "SHA-256"
      },
      false,
      ["sign"]
    );

  const signature =
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(
        unsigned
      )
    );

  return (
    `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`
  );
}


async function getGoogleAccessToken(env) {
  const assertion =
    await createServiceAccountJwt(
      env
    );

  const response =
    await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          "content-type":
            "application/x-www-form-urlencoded"
        },
        body:
          new URLSearchParams({
            grant_type:
              "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion
          }).toString()
      }
    );

  const data =
    await response.json();

  if (
    !response.ok ||
    !data?.access_token
  ) {
    throw new Error(
      data?.error_description ||
      "Could not obtain Firebase service access token."
    );
  }

  return data.access_token;
}


/* ==========================================
   FIREBASE USER LOOKUP
========================================== */

async function findFirebaseUserByEmail(
  env,
  email
) {
  const projectId =
    String(
      env.FIREBASE_PROJECT_ID || ""
    ).trim();

  if (!projectId) {
    throw new Error(
      "FIREBASE_PROJECT_ID is not configured."
    );
  }

  const accessToken =
    await getGoogleAccessToken(
      env
    );

  const endpoint =
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:query`;

  const response =
    await fetch(
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${accessToken}`,
          "Content-Type":
            "application/json"
        },
        body:
          JSON.stringify({
            returnUserInfo:
              true,
            limit:
              "1",
            expression: [
              {
                email:
                  email
              }
            ]
          })
      }
    );

  const data =
    await response.json();

  if (!response.ok) {
    throw new Error(
      data?.error?.message ||
      "Could not look up the Firebase account."
    );
  }

  const user =
    Array.isArray(data?.users)
      ? data.users[0]
      : null;

  return user || null;
}


/* ==========================================
   FIREBASE PASSWORD UPDATE
========================================== */

async function updateFirebasePassword(
  env,
  localId,
  newPassword
) {
  const projectId =
    String(
      env.FIREBASE_PROJECT_ID || ""
    ).trim();

  if (!projectId) {
    throw new Error(
      "FIREBASE_PROJECT_ID is not configured."
    );
  }

  const accessToken =
    await getGoogleAccessToken(
      env
    );

  const endpoint =
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`;

  const response =
    await fetch(
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${accessToken}`,
          "Content-Type":
            "application/json"
        },
        body:
          JSON.stringify({
            localId,
            password:
              newPassword
          })
      }
    );

  const data =
    await response.json();

  if (!response.ok) {
    throw new Error(
      data?.error?.message ||
      "Could not update the Firebase password."
    );
  }

  return data;
}


/* ==========================================
   OTP TYPE INFORMATION
========================================== */

function getOtpInfo(type) {
  if (type === "change") {
    return {
      subject:
        "TradeBook Password Change OTP",

      title:
        "TradeBook Password Change",

      message:
        "Your TradeBook password change OTP is:"
    };
  }

  if (type === "delete") {
    return {
      subject:
        "TradeBook Account Deletion OTP",

      title:
        "TradeBook Account Deletion",

      message:
        "Your TradeBook account deletion OTP is:"
    };
  }

  if (type === "login") {
    return {
      subject:
        "TradeBook Login OTP",

      title:
        "TradeBook Login",

      message:
        "Your TradeBook login OTP is:"
    };
  }

  return {
    subject:
      "TradeBook Password Reset OTP",

    title:
      "TradeBook Password Reset",

    message:
      "Your TradeBook password reset OTP is:"
  };
}


/* ==========================================
   OTP EMAIL HTML
========================================== */

function buildOtpHtml(otp, type) {
  const safeOtp =
    escapeHtml(otp);

  const info =
    getOtpInfo(type);

  return `
<!doctype html>
<html>
<body
style="
font-family:Arial,sans-serif;
background:#f5f7fb;
padding:24px;
color:#182033;
">

<div
style="
max-width:520px;
margin:auto;
background:#fff;
border:1px solid #e5e9f2;
border-radius:16px;
padding:28px;
">

<h2 style="margin:0 0 12px">
${info.title}
</h2>

<p>
${info.message}
</p>

<div
style="
font-size:32px;
font-weight:700;
letter-spacing:8px;
text-align:center;
padding:18px 10px;
background:#f1f4f9;
border-radius:12px;
">

${safeOtp}

</div>

<p style="margin-top:20px">
This code is valid for 2 minutes.
</p>

<p
style="
font-size:13px;
color:#667085;
">

If you did not request this action,
you can safely ignore this email.

</p>

</div>

</body>
</html>
`;
}


/* ==========================================
   MAIN WORKER
========================================== */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return jsonResponse({ success: true, message: "TradeBook OTP Worker is online" });
    }

    if (request.method === "OPTIONS") {
      if (origin !== ALLOWED_ORIGIN) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (origin !== ALLOWED_ORIGIN) {
      return new Response(JSON.stringify({ success: false, message: "Origin not allowed." }), {
        status: 403,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    }

    const sendPaths = ["/send-otp", "/send-login-otp"];
    const verifyPaths = ["/verify-otp", "/verify-login-otp"];
    if (!sendPaths.includes(url.pathname) && !verifyPaths.includes(url.pathname) && url.pathname !== "/reset-password" && url.pathname !== "/verify-login-session") {
      return errorResponse("Endpoint not found.", 404);
    }
    if (request.method !== "POST") return errorResponse("Method not allowed.", 405);

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > 12000) return errorResponse("Request is too large.", 413);

    let body;
    try {
      const rawBody = await request.text();
      if (rawBody.length > 12000) return errorResponse("Request is too large.", 413);
      body = JSON.parse(rawBody);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return errorResponse("Invalid JSON request body.", 400);
      }
    } catch (_) {
      return errorResponse("Invalid JSON request body.", 400);
    }

    try {
      if (sendPaths.includes(url.pathname)) {
        return await handleSendOtp(request, env, body, url.pathname);
      }
      if (verifyPaths.includes(url.pathname)) {
        return await handleVerifyOtp(request, env, body, url.pathname);
      }
      if (url.pathname === "/verify-login-session") {
        return await handleVerifyLoginSession(request, env, body);
      }

      const resetToken = String(body?.resetToken || "").trim();
      const email = String(body?.email || "").trim().toLowerCase();
      const newPassword = String(body?.newPassword || "");

      const requestIp = request.headers.get("CF-Connecting-IP") || "unknown-ip";
      const requestIpHash = await sha256Hex(requestIp);
      await enforceRateLimit(env, `rate:reset-password:ip:${requestIpHash}`, 20, 600);

      if (!resetToken || resetToken.length < 32 || !isValidEmail(email)) {
        return errorResponse("Invalid password reset request.", 400);
      }
      if (
        newPassword.length < 8 ||
        !/[A-Z]/.test(newPassword) ||
        !/[a-z]/.test(newPassword) ||
        !/\d/.test(newPassword) ||
        !/[^A-Za-z0-9]/.test(newPassword)
      ) {
        return errorResponse("Password does not meet all the required conditions.", 400);
      }

      const resetData = await getResetToken(env, resetToken);
      if (!resetData || resetData.email !== email) {
        return errorResponse("Reset session expired or does not match this email.", 400);
      }

      // A claim marker makes accidental duplicate submissions less likely.
      // KV is eventually consistent; strict atomic single-use guarantees need a Durable Object.
      const claimKey = `reset-claim:${resetToken}`;
      if (await env.OTP_STORE.get(claimKey)) {
        return errorResponse("This reset request is already being processed. Please try signing in.", 409);
      }
      await env.OTP_STORE.put(claimKey, "claimed", { expirationTtl: RESET_TTL });

      try {
        await updateFirebasePassword(env, resetData.localId, newPassword);
      } catch (error) {
        await env.OTP_STORE.delete(claimKey);
        throw error;
      }

      await consumeResetToken(env, resetToken);
      // Keep the claim marker until RESET_TTL expires. This helps reject a
      // retry even if an eventually-consistent KV read briefly sees the old
      // reset-token record after the delete has been issued.
      return jsonResponse({ success: true, message: "Password reset successfully." });
    } catch (error) {
      const status = Number(error?.status || 500);
      return errorResponse(
        status >= 500 ? (error?.message || "The request could not be completed.") : error.message,
        status
      );
    }
  }
};
