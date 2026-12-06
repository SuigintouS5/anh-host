# Ảnh Host

Web dùng một tài khoản tên đăng nhập/mật khẩu được cấu hình riêng để bảo vệ chức năng upload ảnh lên Cloudflare R2, rồi trả về direct link dạng `https://<worker>.<subdomain>.workers.dev/i/<id>.<đuôi>`.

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

5. Thêm ba secret vào Worker đã deploy:

   ```powershell
   npx wrangler secret put UPLOAD_USERNAME
   npx wrangler secret put UPLOAD_PASSWORD
   npx wrangler secret put SESSION_SECRET
   ```

   Nhập tên đăng nhập bạn muốn, mật khẩu dài ít nhất 10 ký tự (nên dùng chuỗi ngẫu nhiên), và chuỗi session secret. Có thể tạo session secret ngẫu nhiên bằng:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

Mở địa chỉ Worker, đăng nhập bằng tài khoản vừa cấu hình, rồi chọn/kéo thả ảnh. Không cần bật public access cho bucket; Worker đọc ảnh từ R2 và trả ảnh qua link. Phiên đăng nhập hết hạn sau một giờ.

## Deploy tự động từ GitHub

Sau khi đẩy project lên GitHub và đã tạo bucket R2, có thể nối GitHub trong Cloudflare Dashboard: **Workers & Pages → chọn Worker `anh-host` → Settings → Builds → Connect**. Chọn repository và thư mục chứa `wrangler.jsonc`, rồi push một commit để kích hoạt deploy. Nếu chưa tạo Worker, chọn **Create application → GitHub** để tạo mới từ repository.

Tên Worker trên Cloudflare phải khớp với `"name"` trong `wrangler.jsonc`. Nếu project nằm trong thư mục con `Host` của GitHub repo, đặt **Root directory** của Workers Builds thành `Host`. Thêm các secret nêu trên sau lần deploy đầu tiên. Hướng dẫn chính thức: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Chạy thử trên máy

Sau khi đã đăng nhập Wrangler, tạo file `.dev.vars` (không đưa file này lên Git):

```dotenv
UPLOAD_USERNAME=your-login-name
UPLOAD_PASSWORD=use-a-random-password-at-least-10-characters
SESSION_SECRET=replace-with-a-random-secret-at-least-32-characters
```

Sau đó chạy:

```powershell
npx wrangler dev
```

## Giới hạn

- Hỗ trợ tải nhiều ảnh cùng lúc (tối đa 3 ảnh được tải song song); định dạng JPG, PNG, GIF, WebP và AVIF; tối đa 10 MB mỗi ảnh.
- Có thể copy từng direct link hoặc copy tất cả link đã tải thành công.
- Chỉ người có tên đăng nhập và mật khẩu cấu hình trong Cloudflare secrets mới upload được; không có chức năng tự đăng ký.
- Phiên đăng nhập có thời hạn một giờ; cookie được ký phía Worker và đặt HttpOnly, Secure, SameSite.
- Link ảnh là công khai: bất kỳ ai có direct link đều xem được ảnh.
