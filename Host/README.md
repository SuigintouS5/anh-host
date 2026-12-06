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

4. Tạo mã upload bí mật — không đặt mã này trong source code:

   ```powershell
   npx wrangler secret put UPLOAD_TOKEN
   ```

   Nhập một mã dài, khó đoán. Mã này sẽ được nhập vào trang web khi tải ảnh.

5. Triển khai:

   ```powershell
   npx wrangler deploy
   ```

Wrangler sẽ in địa chỉ trang web sau khi deploy. Mở địa chỉ đó, nhập mã upload, chọn/kéo thả ảnh và copy direct link. Không cần bật public access cho bucket; Worker đọc ảnh từ R2 và trả ảnh qua link.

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

- Hỗ trợ JPG, PNG, GIF, WebP và AVIF; tối đa 10 MB mỗi ảnh.
- Mã upload được lưu trong session của tab trình duyệt và chỉ gửi tới Worker của web này.
- Link ảnh là công khai: bất kỳ ai có direct link đều xem được ảnh.
