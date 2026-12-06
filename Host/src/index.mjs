const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SESSION_COOKIE = "image_host_session";
const NONCE_COOKIE = "google_auth_nonce";
const SESSION_TTL_SECONDS = 60 * 60;
const NONCE_TTL_SECONDS = 5 * 60;
const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const IMAGE_TYPES = {
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif"
};

let cachedGoogleKeys = new Map();
let cachedGoogleKeysUntil = 0;

function detectImageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 6 &&
    (String.fromCharCode(...bytes.slice(0, 6)) === "GIF87a" ||
      String.fromCharCode(...bytes.slice(0, 6)) === "GIF89a")
  ) {
    return "gif";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "webp";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(4, 8)) === "ftyp" &&
    ["avif", "avis"].includes(String.fromCharCode(...bytes.slice(8, 12)))
  ) {
    return "avif";
  }
  return null;
}

function jsonResponse(body, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  return Response.json(body, {
    status,
    headers: responseHeaders
  });
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(value) {
  if (!/^[\da-z_-]+$/i.test(value)) throw new Error("Invalid base64url value.");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(value)));
}

function getCookie(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  for (const cookie of cookies.split(";")) {
    const separator = cookie.indexOf("=");
    if (separator > 0 && cookie.slice(0, separator).trim() === name) {
      return cookie.slice(separator + 1).trim();
    }
  }
  return null;
}

function isSameOrigin(request) {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

function isAuthConfigured(env) {
  return Boolean(
    env.GOOGLE_CLIENT_ID &&
      env.ALLOWED_GOOGLE_EMAIL &&
      env.SESSION_SECRET &&
      env.SESSION_SECRET.length >= 32
  );
}

async function getGoogleKeys(forceRefresh = false) {
  if (!forceRefresh && cachedGoogleKeys.size > 0 && Date.now() < cachedGoogleKeysUntil) {
    return cachedGoogleKeys;
  }

  let response;
  try {
    response = await fetch(GOOGLE_CERTS_URL);
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let certificateSet;
  try {
    certificateSet = await response.json();
  } catch {
    return null;
  }
  if (!Array.isArray(certificateSet.keys)) return null;

  cachedGoogleKeys = new Map(
    certificateSet.keys
      .filter((key) => key.kid && key.kty === "RSA" && key.use === "sig")
      .map((key) => [key.kid, key])
  );
  cachedGoogleKeysUntil = Date.now() + 5 * 60 * 1000;
  return cachedGoogleKeys;
}

async function verifyGoogleCredential(credential, clientId, expectedNonce) {
  if (typeof credential !== "string" || credential.length > 16_384) {
    return { valid: false };
  }

  const parts = credential.split(".");
  if (parts.length !== 3) return { valid: false };

  let header;
  let claims;
  let signature;
  try {
    header = decodeJsonPart(parts[0]);
    claims = decodeJsonPart(parts[1]);
    signature = base64UrlDecode(parts[2]);
  } catch {
    return { valid: false };
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    return { valid: false };
  }

  let keys = await getGoogleKeys();
  if (!keys) return { unavailable: true };
  let jwk = keys.get(header.kid);
  if (!jwk) {
    keys = await getGoogleKeys(true);
    if (!keys) return { unavailable: true };
    jwk = keys.get(header.kid);
  }
  if (!jwk) return { valid: false };

  let verified;
  try {
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signature,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    return { valid: false };
  }

  const now = Math.floor(Date.now() / 1000);
  const issuerIsGoogle = ["accounts.google.com", "https://accounts.google.com"].includes(claims.iss);
  const emailIsVerified = claims.email_verified === true || claims.email_verified === "true";
  if (
    !verified ||
    !issuerIsGoogle ||
    claims.aud !== clientId ||
    typeof claims.exp !== "number" ||
    claims.exp <= now ||
    typeof claims.iat !== "number" ||
    claims.iat > now + 60 ||
    claims.nonce !== expectedNonce ||
    !emailIsVerified ||
    typeof claims.email !== "string" ||
    typeof claims.sub !== "string"
  ) {
    return { valid: false };
  }

  return {
    valid: true,
    email: claims.email.trim().toLowerCase(),
    subject: claims.sub
  };
}

async function createSession(email, subject, secret) {
  const payload = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        email,
        subject,
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
      })
    )
  );
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))
  );
  return `${payload}.${base64UrlEncode(signature)}`;
}

async function readSession(request, secret) {
  const session = getCookie(request, SESSION_COOKIE);
  if (!session || !secret || secret.length < 32) return null;

  const parts = session.split(".");
  if (parts.length !== 2) return null;

  let payload;
  let signature;
  try {
    payload = decodeJsonPart(parts[0]);
    signature = base64UrlDecode(parts[1]);
  } catch {
    return null;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(parts[0])
    );
    if (
      !valid ||
      typeof payload.email !== "string" ||
      typeof payload.subject !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { email: payload.email, subject: payload.subject };
  } catch {
    return null;
  }
}

async function getAuthConfig(request, env) {
  const session = await readSession(request, env.SESSION_SECRET);
  const allowedEmail = env.ALLOWED_GOOGLE_EMAIL?.trim().toLowerCase();
  const authenticated = Boolean(
    session && allowedEmail && session.email === allowedEmail
  );

  if (authenticated) {
    return jsonResponse({
      configured: isAuthConfigured(env),
      clientId: env.GOOGLE_CLIENT_ID || "",
      authenticated: true,
      email: session.email
    });
  }

  if (!isAuthConfigured(env)) {
    return jsonResponse({
      configured: false,
      clientId: "",
      authenticated: false
    });
  }

  const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(24)));
  return jsonResponse(
    {
      configured: true,
      clientId: env.GOOGLE_CLIENT_ID,
      authenticated: false,
      nonce
    },
    200,
    {
      "Set-Cookie": `${NONCE_COOKIE}=${nonce}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${NONCE_TTL_SECONDS}`
    }
  );
}

async function signInWithGoogle(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu đăng nhập không hợp lệ." }, 403);
  }
  if (!isAuthConfigured(env)) {
    return jsonResponse({ error: "Đăng nhập Google chưa được cấu hình." }, 503);
  }
  if (Number(request.headers.get("Content-Length") || 0) > 20_000) {
    return jsonResponse({ error: "Dữ liệu đăng nhập quá lớn." }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }
  if (!body || typeof body !== "object" || typeof body.credential !== "string") {
    return jsonResponse({ error: "Thiếu thông tin đăng nhập Google." }, 400);
  }

  const nonce = getCookie(request, NONCE_COOKIE);
  if (!nonce) {
    return jsonResponse({ error: "Phiên đăng nhập hết hạn. Hãy tải lại trang." }, 401);
  }

  const verification = await verifyGoogleCredential(
    body.credential,
    env.GOOGLE_CLIENT_ID,
    nonce
  );
  if (verification.unavailable) {
    return jsonResponse({ error: "Không thể xác minh với Google lúc này. Hãy thử lại." }, 503);
  }
  if (!verification.valid) {
    return jsonResponse({ error: "Không xác minh được tài khoản Google." }, 401);
  }
  if (verification.email !== env.ALLOWED_GOOGLE_EMAIL.trim().toLowerCase()) {
    return jsonResponse({ error: "Tài khoản Google này không được phép upload." }, 403);
  }

  const session = await createSession(
    verification.email,
    verification.subject,
    env.SESSION_SECRET
  );
  const headers = new Headers({
    "Set-Cookie": `${SESSION_COOKIE}=${session}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}`
  });
  headers.append(
    "Set-Cookie",
    `${NONCE_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
  );
  return jsonResponse({ email: verification.email }, 200, headers);
}

function signOut(request) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu đăng xuất không hợp lệ." }, 403);
  }
  const headers = new Headers({
    "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
  });
  headers.append(
    "Set-Cookie",
    `${NONCE_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
  );
  return jsonResponse({ ok: true }, 200, headers);
}

async function uploadImage(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu upload không hợp lệ." }, 403);
  }
  if (!isAuthConfigured(env)) {
    return jsonResponse({ error: "Đăng nhập Google chưa được cấu hình." }, 503);
  }

  const session = await readSession(request, env.SESSION_SECRET);
  const allowedEmail = env.ALLOWED_GOOGLE_EMAIL.trim().toLowerCase();
  if (!session) {
    return jsonResponse({ error: "Hãy đăng nhập bằng Google để upload." }, 401);
  }
  if (session.email !== allowedEmail) {
    return jsonResponse({ error: "Tài khoản Google này không được phép upload." }, 403);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: "Dữ liệu upload không hợp lệ." }, 400);
  }

  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) {
    return jsonResponse({ error: "Vui lòng chọn một ảnh." }, 400);
  }
  if (file.size > MAX_FILE_SIZE) {
    return jsonResponse({ error: "Mỗi ảnh tối đa 10 MB." }, 413);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = detectImageType(bytes);
  if (!extension) {
    return jsonResponse(
      { error: "Định dạng chưa hỗ trợ. Hãy dùng JPG, PNG, GIF, WebP hoặc AVIF." },
      415
    );
  }

  const key = `${crypto.randomUUID()}.${extension}`;
  await env.IMAGES.put(key, bytes, {
    httpMetadata: { contentType: IMAGE_TYPES[extension] }
  });

  const url = new URL(`/i/${key}`, request.url).toString();
  return jsonResponse({ url });
}

async function getImage(key, request, env) {
  const image = await env.IMAGES.get(key);
  if (!image) {
    return new Response("Không tìm thấy ảnh.", { status: 404 });
  }

  const headers = new Headers({
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff"
  });
  image.writeHttpMetadata(headers);
  headers.set("ETag", image.httpEtag);

  return new Response(request.method === "HEAD" ? null : image.body, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/auth/config" && request.method === "GET") {
      return getAuthConfig(request, env);
    }
    if (url.pathname === "/api/auth/google" && request.method === "POST") {
      return signInWithGoogle(request, env);
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return signOut(request);
    }
    if (url.pathname === "/api/upload" && request.method === "POST") {
      return uploadImage(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Không tìm thấy API." }, 404);
    }

    if (url.pathname.startsWith("/i/") && ["GET", "HEAD"].includes(request.method)) {
      const key = url.pathname.slice(3);
      if (!/^[\da-f-]{36}\.(jpg|png|gif|webp|avif)$/i.test(key)) {
        return new Response("Không tìm thấy ảnh.", { status: 404 });
      }
      return getImage(key, request, env);
    }

    return env.ASSETS.fetch(request);
  }
};
