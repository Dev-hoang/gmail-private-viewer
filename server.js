const express = require("express");
const session = require("express-session");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { google } = require("googleapis");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const STORE_FILE = path.join(DATA_DIR, "mail-store.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

const required = ["SITE_USERNAME", "SITE_PASSWORD_HASH", "SESSION_SECRET",
  "TOKEN_ENCRYPTION_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"];
for (const key of required) {
  if (!process.env[key]) console.warn(`Missing environment variable: ${key}`);
}
if (process.env.TOKEN_ENCRYPTION_KEY && !/^[0-9a-fA-F]{64}$/.test(process.env.TOKEN_ENCRYPTION_KEY)) {
  throw new Error("TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).");
}

function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE_FILE, "utf8")); }
  catch { return { encryptedTokens: null, messages: [], lastSync: null, syncError: null }; }
}
function writeStore(data) {
  const tmp = STORE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, STORE_FILE);
}
function encrypt(value) {
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY, "hex");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
function decrypt(value) {
  const raw = Buffer.from(value, "base64");
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
}
function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}
function passwordMatches(candidate, stored) {
  // SITE_PASSWORD_HASH format: scrypt$saltHex$hashHex
  try {
    const [scheme, salt, expected] = stored.split("$");
    if (scheme !== "scrypt" || !salt || !expected) return false;
    const actual = crypto.scryptSync(candidate, Buffer.from(salt, "hex"), 64);
    return crypto.timingSafeEqual(actual, Buffer.from(expected, "hex"));
  } catch { return false; }
}
app.set("trust proxy", 1);
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(express.json({ limit: "20kb" }));
app.use(session({
  name: "gpv.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

function requireLogin(req, res, next) {
  if (!req.session.loggedIn) return res.status(401).json({ error: "Vui lòng đăng nhập website." });
  next();
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

app.post("/api/login", (req, res) => {
  const usernameOK = safeEqual(req.body.username, process.env.SITE_USERNAME);
  const passwordOK = passwordMatches(String(req.body.password || ""), process.env.SITE_PASSWORD_HASH || "");
  if (!usernameOK || !passwordOK) return res.status(401).json({ error: "Sai tài khoản hoặc mật khẩu." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Không tạo được phiên đăng nhập." });
    req.session.loggedIn = true;
    res.json({ ok: true });
  });
});
app.post("/api/logout", requireLogin, (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/me", (req, res) => res.json({ loggedIn: !!req.session.loggedIn }));

app.get("/auth/google", requireLogin, (req, res) => {
  const client = oauthClient();
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: ["https://www.googleapis.com/auth/gmail.readonly"]
  });
  res.redirect(url);
});
app.get("/auth/google/callback", requireLogin, async (req, res) => {
  try {
    if (!req.query.code) return res.status(400).send("Thiếu mã xác thực Google.");
    const { tokens } = await oauthClient().getToken(String(req.query.code));
    if (!tokens.refresh_token && !readStore().encryptedTokens) {
      return res.status(400).send("Google không trả refresh token. Hãy thu hồi quyền ứng dụng trong Google Account rồi liên kết lại.");
    }
    const store = readStore();
    const oldTokens = store.encryptedTokens ? decrypt(store.encryptedTokens) : {};
    store.encryptedTokens = encrypt({ ...oldTokens, ...tokens });
    store.syncError = null;
    writeStore(store);
    res.redirect("/?linked=1");
    syncMailbox().catch(err => console.error("Initial sync:", err.message));
  } catch (e) {
    console.error(e);
    res.status(500).send("Không thể liên kết Gmail. Hãy kiểm tra cấu hình OAuth và thử lại.");
  }
});

function decodeBase64Url(data) {
  if (!data) return "";
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}
function header(headers, name) {
  return (headers || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || "";
}
function extractBody(payload) {
  let plain = "", html = "";
  function walk(part) {
    if (!part) return;
    const mime = part.mimeType || "";
    if (part.body?.data) {
      const decoded = decodeBase64Url(part.body.data);
      if (mime === "text/plain" && !plain) plain = decoded;
      if (mime === "text/html" && !html) html = decoded;
    }
    for (const child of (part.parts || [])) walk(child);
  }
  walk(payload);
  return { text: plain, html };
}
async function syncMailbox() {
  const store = readStore();
  if (!store.encryptedTokens) return;
  const auth = oauthClient();
  auth.setCredentials(decrypt(store.encryptedTokens));
  auth.on("tokens", tokens => {
    const latest = readStore();
    const previous = latest.encryptedTokens ? decrypt(latest.encryptedTokens) : {};
    latest.encryptedTokens = encrypt({ ...previous, ...tokens });
    writeStore(latest);
  });
  const gmail = google.gmail({ version: "v1", auth });
  try {
    let pageToken;
    let added = 0;
    const existing = new Set(store.messages.map(m => m.id));
    do {
      const list = await gmail.users.messages.list({
        userId: "me", maxResults: 100, pageToken,
        q: "in:anywhere -in:trash -in:spam"
      });
      for (const item of (list.data.messages || [])) {
        if (existing.has(item.id)) continue;
        const result = await gmail.users.messages.get({ userId: "me", id: item.id, format: "full" });
        const msg = result.data;
        const headers = msg.payload?.headers || [];
        const body = extractBody(msg.payload);
        const record = {
          id: msg.id,
          threadId: msg.threadId,
          from: header(headers, "From"),
          to: header(headers, "To"),
          subject: header(headers, "Subject") || "(Không có tiêu đề)",
          date: header(headers, "Date"),
          internalDate: Number(msg.internalDate || 0),
          snippet: msg.snippet || "",
          text: body.text,
          html: body.html,
          labels: msg.labelIds || [],
          unread: (msg.labelIds || []).includes("UNREAD")
        };
        store.messages.push(record);
        existing.add(item.id);
        added++;
      }
      pageToken = list.data.nextPageToken;
      // First sync can be large; cap one run to avoid provider timeouts.
    } while (pageToken && added < 300);
    store.messages.sort((a,b) => b.internalDate - a.internalDate);
    store.lastSync = new Date().toISOString();
    store.syncError = null;
    writeStore(store);
    console.log(`Gmail sync complete: ${added} new messages`);
  } catch (err) {
    store.syncError = err.message;
    writeStore(store);
    console.error("Gmail sync failed:", err.message);
  }
}

app.get("/api/status", requireLogin, (req, res) => {
  const s = readStore();
  res.json({ linked: !!s.encryptedTokens, lastSync: s.lastSync, syncError: s.syncError, count: s.messages.length });
});
app.get("/api/messages", requireLogin, (req, res) => {
  const s = readStore();
  const q = String(req.query.q || "").toLowerCase().slice(0, 150);
  const messages = s.messages.filter(m => !q || [m.from,m.to,m.subject,m.snippet,m.text].join(" ").toLowerCase().includes(q));
  res.json({ messages: messages.slice(0, 500) });
});
app.get("/api/messages/:id", requireLogin, (req, res) => {
  const m = readStore().messages.find(x => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: "Không tìm thấy email." });
  res.json({ message: m });
});
app.post("/api/sync", requireLogin, async (req, res) => {
  await syncMailbox();
  const s = readStore();
  res.json({ ok: !s.syncError, lastSync: s.lastSync, error: s.syncError });
});

app.get("/health", (req, res) => res.json({ ok: true }));
app.listen(PORT, () => {
  console.log(`Gmail Private Viewer running on port ${PORT}`);
  syncMailbox().catch(console.error);
  setInterval(() => syncMailbox().catch(console.error), 60 * 1000);
});