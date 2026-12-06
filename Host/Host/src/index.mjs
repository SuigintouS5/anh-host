const MAX_FILE_SIZE = 10 * 1024 * 1024;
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

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

async function uploadImage(request, env) {
  if (!env.UPLOAD_TOKEN) {
    return jsonResponse({ error: "Chưa cấu hình mã upload trên Cloudflare." }, 503);
  }
  if (request.headers.get("Authorization") !== `Bearer ${env.UPLOAD_TOKEN}`) {
    return jsonResponse({ error: "Mã upload không đúng." }, 401);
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
