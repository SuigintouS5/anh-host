const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_AUTH_BODY_SIZE = 8 * 1024;
const MAX_CREDENTIAL_LENGTH = 256;
const MIN_PASSWORD_LENGTH = 8;
const MIN_SESSION_SECRET_LENGTH = 32;
const SESSION_COOKIE = "image_host_session";
const SESSION_TTL_SECONDS = 60 * 60;
const METADATA_PREFIX = "z_meta/";
const FOLDER_PREFIX = `${METADATA_PREFIX}folders/`;
const IMAGE_METADATA_PREFIX = `${METADATA_PREFIX}images/`;
const LIBRARY_PAGE_SIZE = 25;
const IMAGE_KEY_PATTERN = /^[\da-f-]{36}\.(jpg|png|gif|webp|avif)$/i;
const IMAGE_TYPES = {
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif"
};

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
  return Response.json(body, { status, headers: responseHeaders });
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
    typeof env.UPLOAD_USERNAME === "string" &&
      env.UPLOAD_USERNAME.trim().length > 0 &&
      env.UPLOAD_USERNAME.length <= 100 &&
      typeof env.UPLOAD_PASSWORD === "string" &&
      env.UPLOAD_PASSWORD.length >= MIN_PASSWORD_LENGTH &&
      env.UPLOAD_PASSWORD.length <= MAX_CREDENTIAL_LENGTH &&
      typeof env.SESSION_SECRET === "string" &&
      env.SESSION_SECRET.length >= MIN_SESSION_SECRET_LENGTH
  );
}

function constantTimeEqual(candidate, expected) {
  const left = new TextEncoder().encode(candidate);
  const right = new TextEncoder().encode(expected);
  if (left.length > MAX_CREDENTIAL_LENGTH || right.length > MAX_CREDENTIAL_LENGTH) {
    return false;
  }

  let difference = left.length ^ right.length;
  for (let index = 0; index < MAX_CREDENTIAL_LENGTH; index += 1) {
    difference |= (left[index] || 0) ^ (right[index] || 0);
  }
  return difference === 0;
}

async function createSession(username, secret) {
  const payload = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        username,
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
  if (!session || !secret || secret.length < MIN_SESSION_SECRET_LENGTH) return null;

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
      typeof payload.username !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { username: payload.username };
  } catch {
    return null;
  }
}

async function requireLogin(request, env) {
  if (!isAuthConfigured(env)) {
    return jsonResponse({ error: "Tài khoản upload chưa được cấu hình." }, 503);
  }

  const session = await readSession(request, env.SESSION_SECRET);
  if (!session) {
    return jsonResponse({ error: "Vui lòng đăng nhập để tiếp tục." }, 401);
  }

  if (
    !constantTimeEqual(
      session.username.toLowerCase(),
      env.UPLOAD_USERNAME.trim().toLowerCase()
    )
  ) {
    return jsonResponse({ error: "Tài khoản này không được phép thao tác." }, 403);
  }
  return null;
}

function folderMarkerKey(id, name) {
  const encodedName = base64UrlEncode(new TextEncoder().encode(name));
  return `${FOLDER_PREFIX}${id}/${encodedName}`;
}

function imageMetadataKey(key) {
  return `${IMAGE_METADATA_PREFIX}${key}.json`;
}

async function listFolders(env) {
  const listed = await env.IMAGES.list({ prefix: FOLDER_PREFIX, limit: 1000 });
  return listed.objects
    .map((object) => {
      const parts = object.key.slice(FOLDER_PREFIX.length).split("/");
      if (parts.length !== 2 || !/^[\da-f-]{36}$/i.test(parts[0])) return null;
      return {
        id: parts[0],
        name: new TextDecoder().decode(base64UrlDecode(parts[1]))
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function createFolder(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu không hợp lệ." }, 403);
  }
  const authError = await requireLogin(request, env);
  if (authError) return authError;
  if (Number(request.headers.get("Content-Length") || 0) > 4096) {
    return jsonResponse({ error: "Tên folder quá dài." }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Dữ liệu folder không hợp lệ." }, 400);
  }
  if (typeof body?.name !== "string") {
    return jsonResponse({ error: "Vui lòng nhập tên folder." }, 400);
  }

  const name = body.name.trim();
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
    return jsonResponse({ error: "Tên folder phải từ 1 đến 60 ký tự." }, 400);
  }

  const folders = await listFolders(env);
  if (folders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) {
    return jsonResponse({ error: "Folder này đã tồn tại." }, 409);
  }

  const id = crypto.randomUUID();
  await env.IMAGES.put(folderMarkerKey(id, name), "");
  return jsonResponse({ id, name }, 201);
}

async function getLibrary(request, env) {
  const authError = await requireLogin(request, env);
  if (authError) return authError;

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") || undefined;
  const listed = await env.IMAGES.list({ limit: LIBRARY_PAGE_SIZE, cursor });
  let metadataStarted = false;
  const imageObjects = listed.objects.filter((object) => {
    if (object.key.startsWith(METADATA_PREFIX)) {
      metadataStarted = true;
      return false;
    }
    return IMAGE_KEY_PATTERN.test(object.key);
  });
  const images = await Promise.all(
    imageObjects.map(async (object) => {
      const storedMetadata = await env.IMAGES.get(imageMetadataKey(object.key));
      const metadata = storedMetadata ? await storedMetadata.json() : null;
      const name =
        (typeof metadata?.name === "string" && metadata.name) ||
        object.customMetadata?.originalName ||
        object.key;
      return {
        key: object.key,
        name,
        folderId: typeof metadata?.folderId === "string" ? metadata.folderId : null,
        url: new URL(`/i/${object.key}`, request.url).toString(),
        uploaded: object.uploaded.toISOString()
      };
    })
  );

  return jsonResponse({
    folders: await listFolders(env),
    images,
    cursor: metadataStarted || !listed.truncated ? null : listed.cursor
  });
}

async function moveImage(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu không hợp lệ." }, 403);
  }
  const authError = await requireLogin(request, env);
  if (authError) return authError;
  if (Number(request.headers.get("Content-Length") || 0) > 4096) {
    return jsonResponse({ error: "Dữ liệu di chuyển quá lớn." }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Dữ liệu di chuyển không hợp lệ." }, 400);
  }
  if (
    typeof body?.key !== "string" ||
    !IMAGE_KEY_PATTERN.test(body.key) ||
    !(body.folderId === null || typeof body.folderId === "string")
  ) {
    return jsonResponse({ error: "Ảnh hoặc folder không hợp lệ." }, 400);
  }

  const image = await env.IMAGES.head(body.key);
  if (!image) return jsonResponse({ error: "Không tìm thấy ảnh." }, 404);

  if (body.folderId !== null) {
    const folders = await listFolders(env);
    if (!folders.some((folder) => folder.id === body.folderId)) {
      return jsonResponse({ error: "Không tìm thấy folder." }, 404);
    }
  }

  const existing = await env.IMAGES.get(imageMetadataKey(body.key));
  const previousMetadata = existing ? await existing.json() : null;
  const name =
    (typeof previousMetadata?.name === "string" && previousMetadata.name) ||
    image.customMetadata?.originalName ||
    body.key;
  await env.IMAGES.put(
    imageMetadataKey(body.key),
    JSON.stringify({ name, folderId: body.folderId, updatedAt: new Date().toISOString() }),
    { httpMetadata: { contentType: "application/json" } }
  );
  return jsonResponse({ key: body.key, name, folderId: body.folderId });
}

async function getAuthConfig(request, env) {
  if (!isAuthConfigured(env)) {
    return jsonResponse({ configured: false, authenticated: false });
  }

  const session = await readSession(request, env.SESSION_SECRET);
  const username = env.UPLOAD_USERNAME.trim();
  const authenticated = Boolean(
    session &&
      constantTimeEqual(session.username.toLowerCase(), username.toLowerCase())
  );

  return jsonResponse({
    configured: true,
    authenticated,
    username: authenticated ? username : undefined
  });
}

async function login(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu đăng nhập không hợp lệ." }, 403);
  }
  if (!isAuthConfigured(env)) {
    return jsonResponse({ error: "Tài khoản đăng nhập chưa được cấu hình." }, 503);
  }
  if (Number(request.headers.get("Content-Length") || 0) > MAX_AUTH_BODY_SIZE) {
    return jsonResponse({ error: "Dữ liệu đăng nhập quá lớn." }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }
  if (
    !body ||
    typeof body !== "object" ||
    typeof body.username !== "string" ||
    typeof body.password !== "string" ||
    body.username.length > 100 ||
    body.password.length > MAX_CREDENTIAL_LENGTH
  ) {
    return jsonResponse({ error: "Vui lòng nhập tên tài khoản và mật khẩu hợp lệ." }, 400);
  }

  const username = body.username.trim().toLowerCase();
  const expectedUsername = env.UPLOAD_USERNAME.trim().toLowerCase();
  const usernameMatches = constantTimeEqual(username, expectedUsername);
  const passwordMatches = constantTimeEqual(body.password, env.UPLOAD_PASSWORD);
  if (!usernameMatches || !passwordMatches) {
    return jsonResponse({ error: "Tên tài khoản hoặc mật khẩu không đúng." }, 401);
  }

  const session = await createSession(expectedUsername, env.SESSION_SECRET);
  return jsonResponse(
    { username: env.UPLOAD_USERNAME.trim() },
    200,
    {
      "Set-Cookie": `${SESSION_COOKIE}=${session}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}`
    }
  );
}

function signOut(request) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu đăng xuất không hợp lệ." }, 403);
  }
  return jsonResponse(
    { ok: true },
    200,
    {
      "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
    }
  );
}

async function uploadImage(request, env) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Yêu cầu upload không hợp lệ." }, 403);
  }
  const authError = await requireLogin(request, env);
  if (authError) return authError;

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
  const requestedFolderId = form.get("folderId");
  if (requestedFolderId !== null && typeof requestedFolderId !== "string") {
    return jsonResponse({ error: "Folder không hợp lệ." }, 400);
  }
  const folderId = requestedFolderId || null;
  if (folderId !== null) {
    const folders = await listFolders(env);
    if (!folders.some((folder) => folder.id === folderId)) {
      return jsonResponse({ error: "Không tìm thấy folder." }, 404);
    }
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
  const storedImage = await env.IMAGES.put(key, bytes, {
    httpMetadata: { contentType: IMAGE_TYPES[extension] },
    customMetadata: { originalName: file.name }
  });
  try {
    await env.IMAGES.put(
      imageMetadataKey(key),
      JSON.stringify({ name: file.name, folderId }),
      { httpMetadata: { contentType: "application/json" } }
    );
  } catch (error) {
    try {
      await env.IMAGES.delete(key);
    } catch (cleanupError) {
      console.error("Could not remove image after metadata write failed.", cleanupError);
    }
    throw error;
  }

  const url = new URL(`/i/${key}`, request.url).toString();
  return jsonResponse({
    key,
    name: file.name,
    folderId,
    url,
    uploaded: storedImage.uploaded.toISOString()
  });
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
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      return login(request, env);
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return signOut(request);
    }
    if (url.pathname === "/api/library" && request.method === "GET") {
      return getLibrary(request, env);
    }
    if (url.pathname === "/api/folders" && request.method === "POST") {
      return createFolder(request, env);
    }
    if (url.pathname === "/api/images/move" && request.method === "POST") {
      return moveImage(request, env);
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
