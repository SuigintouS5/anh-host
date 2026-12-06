# Ảnh Host

Web tải ảnh lên Cloudflare R2 và trả về direct link dạng `https://<worker>.<subdomain>.workers.dev/i/<id>.<đuôi>`.

## Triển khai Cloudflare

1. Cài Node.js, rồi đăng nhập Wrangler:

   ```powershell
   npx wrangler login
   ```

2. Tạo bucket R2:

   ```powershell
   npx wrangler r2 bucket create anh-host-images
   ```

3. Mở `wrangler.jsonc` và thay `replace-with-your-r2-bucket` bằng `anh-host-images` (hoặc tên bucket bạn đã tạo).

4. Deploy lần đầu để tạo Worker:

   ```powershell
   npx wrangler deploy
   ```

5. Đặt mã upload bí mật cho Worker đã tạo:

   ```powershell
   npx wrangler secret put UPLOAD_TOKEN
   ```

   Nhập một mã dài, khó đoán. Mã này sẽ được nhập vào trang web khi tải ảnh. Không đưa mã bí mật hoặc file `.dev.vars` lên Git.

Wrangler sẽ in địa chỉ trang web sau khi deploy. Mở địa chỉ đó, nhập mã upload, chọn/kéo thả ảnh và copy direct link. Không cần bật public access cho bucket; Worker đọc ảnh từ R2 và trả ảnh qua link.

## Deploy tự động từ GitHub

Sau khi đẩy project lên GitHub và đã tạo bucket R2, có thể nối GitHub trong Cloudflare Dashboard: **Workers & Pages → chọn Worker `anh-host` → Settings → Builds → Connect**. Chọn repository và thư mục chứa `wrangler.jsonc`, rồi push một commit để kích hoạt deploy. Nếu chưa tạo Worker, chọn **Create application → GitHub** để tạo mới từ repository.

Tên Worker trên Cloudflare phải khớp với `"name"` trong `wrangler.jsonc`. Cần tạo secret `UPLOAD_TOKEN` cho Worker sau lần deploy đầu tiên. Hướng dẫn chính thức: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Chạy thử trên máy

Sau khi đã đăng nhập Wrangler, tạo file `.dev.vars` (không đưa file này lên Git):

```dotenv
UPLOAD_TOKEN=thay-bang-ma-bi-mat-cua-ban
```

Sau đó chạy:

```powershell
npx wrangler dev
```

## Giới hạn

- Hỗ trợ tải nhiều ảnh cùng lúc (tối đa 3 ảnh được tải song song); định dạng JPG, PNG, GIF, WebP và AVIF; tối đa 10 MB mỗi ảnh.
- Có thể copy từng direct link hoặc copy tất cả link đã tải thành công.
- Mã upload được lưu trong session của tab trình duyệt và chỉ gửi tới Worker của web này.
- Link ảnh là công khai: bất kỳ ai có direct link đều xem được ảnh.
