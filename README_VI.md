# Gmail Private Viewer

Website một người dùng: đăng nhập bằng tài khoản website, sau đó xem email đã đồng bộ từ Gmail. Website không yêu cầu nhập mật khẩu Gmail ở các thiết bị xem thư.

## Bảo mật quan trọng
- Không dùng mật khẩu Gmail làm mật khẩu website.
- Mật khẩu website chỉ lưu dưới dạng scrypt hash.
- Refresh token Google được mã hóa AES-256-GCM trên server.
- OAuth chỉ xin quyền `gmail.readonly`.
- Bật HTTPS khi deploy.
- Không chia sẻ URL, secrets, file dữ liệu hoặc quyền truy cập.
- Chỉ liên kết Gmail do bạn sở hữu/được phép quản lý.
- Email có thể chứa nội dung nhạy cảm. Chỉ đăng nhập trên thiết bị đáng tin cậy và đăng xuất sau khi dùng.

## Chạy thử local
1. Cài Node.js 20+.
2. Chạy `npm install`.
3. Sao chép `.env.example` thành `.env`, điền biến môi trường.
4. Tạo hash mật khẩu website:
   `node make-password-hash.js "MAT_KHAU_RIENG_DAI_IT_NHAT_12_KY_TU"`
5. Chạy `npm start`.
6. Mở `http://localhost:3000`.

## Cấu hình Google OAuth
1. Vào Google Cloud Console và tạo project.
2. Enable Gmail API.
3. Configure OAuth consent screen.
4. Tạo OAuth Client ID loại Web application.
5. Authorized redirect URI phải khớp chính xác:
   `https://TEN-DICH-VU.onrender.com/auth/google/callback`
6. Đưa Client ID, Client Secret và redirect URI vào Environment Variables của Render.
7. Nếu ứng dụng OAuth đang ở chế độ Testing, thêm Gmail của bạn vào Test users. Chế độ Testing có thể làm refresh token hết hạn sau 7 ngày đối với các scope không cơ bản; cần cấu hình trạng thái xuất bản phù hợp và tuân thủ yêu cầu Google trước khi dùng lâu dài.

## Deploy Render
- Tạo Web Service từ repository.
- Build: `npm install`
- Start: `npm start`
- Gắn Persistent Disk tại `/var/data`.
- Đặt `DATA_DIR=/var/data`.
- Thêm các biến trong `.env.example` vào Environment.
- `SITE_PASSWORD_HASH` là kết quả từ script tạo hash, không phải mật khẩu thô.
- Tạo `TOKEN_ENCRYPTION_KEY` bằng lệnh `openssl rand -hex 32` ở môi trường tin cậy.
- `SESSION_SECRET` phải là chuỗi ngẫu nhiên dài.
- Điền đúng `GOOGLE_REDIRECT_URI`.

## Giới hạn phiên bản đầu
- Đồng bộ định kỳ mỗi 60 giây khi server đang chạy; không phải push tức thời.
- Mỗi lượt đồng bộ tối đa 300 thư mới để tránh quá tải; lần đồng bộ tiếp theo sẽ tiếp tục tìm thư chưa lưu.
- Lưu tối đa lịch sử theo dung lượng Persistent Disk; chưa tải tệp đính kèm.
- HTML email được hiển thị trong iframe sandbox; hình ảnh/định dạng bên ngoài có thể bị hạn chế.
- Bản này lấy thư qua Gmail API với truy vấn `in:anywhere -in:trash -in:spam`; không lấy thư Spam/Thùng rác.
- Nếu server restart, phiên đăng nhập có thể mất; đăng nhập lại.
- Nếu cần nhiều thiết bị đăng nhập đồng thời ổn định, hãy thay session MemoryStore mặc định bằng Redis hoặc PostgreSQL session store trước khi mở rộng.

## Không đưa secrets lên GitHub
Không commit `.env`, token, JSON database, hoặc mật khẩu. Chỉ nhập secrets trong phần Environment của hosting.