# Ảnh Host

Web dùng Google Sign-In, chỉ cho phép Gmail được cấu hình upload ảnh lên Cloudflare R2, rồi trả về direct link dạng `https://<worker>.<subdomain>.workers.dev/i/<id>.<đuôi>`.

## Triển khai Cloudflare

1. Cài Node.js, rồi đăng nhập Wrangler:

   ```powershell
   npx wrangler login
   ```

2. Tạo bucket R2:

   ```powershell
   npx wrangler r2 bucket create anh-host-images
   ```

3. Kiểm tra `bucket_name` trong `wrangler.jsonc` trùng chính xác với tên bucket R2 bạn đã tạo (`anh-host-images` nếu dùng lệnh ở bước trên).

4. Deploy lần đầu để tạo Worker:

   ```powershell
   npx wrangler deploy
   ```

5. Tạo OAuth Client ID trong Google Cloud Console:

   - Vào **Google Auth Platform → Clients → Create client → Web application**.
   - Thêm origin local `http://127.0.0.1:8787` và origin production của Worker, ví dụ `https://anh-host.<subdomain>.workers.dev`, vào **Authorized JavaScript origins**.
   - Không cần Authorized redirect URI cho luồng đăng nhập này.
   - Nếu ứng dụng OAuth đang ở chế độ Testing, thêm Gmail được phép upload vào danh sách **Test users**.

6. Thêm ba secret vào Worker đã deploy:

   ```powershell
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put ALLOWED_GOOGLE_EMAIL
   npx wrangler secret put SESSION_SECRET
   ```

   Nhập lần lượt OAuth Client ID, Gmail được phép upload, và một chuỗi ngẫu nhiên dài ít nhất 32 ký tự. Có thể tạo chuỗi ngẫu nhiên bằng:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

Mở địa chỉ Worker mà Wrangler in ra, đăng nhập Google bằng Gmail được cấp quyền, rồi chọn/kéo thả ảnh. Không cần bật public access cho bucket; Worker đọc ảnh từ R2 và trả ảnh qua link. Phiên đăng nhập hết hạn sau một giờ.

## Deploy tự động từ GitHub

Sau khi đẩy project lên GitHub và đã tạo bucket R2, có thể nối GitHub trong Cloudflare Dashboard: **Workers & Pages → chọn Worker `anh-host` → Settings → Builds → Connect**. Chọn repository và thư mục chứa `wrangler.jsonc`, rồi push một commit để kích hoạt deploy. Nếu chưa tạo Worker, chọn **Create application → GitHub** để tạo mới từ repository.

Tên Worker trên Cloudflare phải khớp với `"name"` trong `wrangler.jsonc`. Nếu project nằm trong thư mục con `Host` của GitHub repo, đặt **Root directory** của Workers Builds thành `Host`. Thêm các secret nêu trên sau lần deploy đầu tiên. Hướng dẫn chính thức: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Chạy thử trên máy

Sau khi đã đăng nhập Wrangler, tạo file `.dev.vars` (không đưa file này lên Git):

```dotenv
GOOGLE_CLIENT_ID=your-google-oauth-client-id
ALLOWED_GOOGLE_EMAIL=your-google-account@gmail.com
SESSION_SECRET=replace-with-a-random-secret-at-least-32-characters
```

Sau đó chạy:

```powershell
npx wrangler dev
```

## Giới hạn

- Hỗ trợ tải nhiều ảnh cùng lúc (tối đa 3 ảnh được tải song song); định dạng JPG, PNG, GIF, WebP và AVIF; tối đa 10 MB mỗi ảnh.
- Có thể copy từng direct link hoặc copy tất cả link đã tải thành công.
- Chỉ Gmail được cấu hình trong `ALLOWED_GOOGLE_EMAIL` mới upload được.
- Phiên đăng nhập có thời hạn một giờ; cookie được ký phía Worker và đặt HttpOnly, Secure, SameSite.
- Link ảnh là công khai: bất kỳ ai có direct link đều xem được ảnh.
