const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

// Sends an encrypted SQLite snapshot to a private Telegram channel.
// The live database remains on the hosting server; Telegram stores backups only.
function startTelegramBackup(db) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_DATABASE_CHANNEL_ID;
  const keyText = process.env.BACKUP_ENCRYPTION_KEY || "";
  if (!token || !chatId || !keyText) {
    console.warn("Telegram database backups disabled: configure TELEGRAM_BOT_TOKEN, TELEGRAM_DATABASE_CHANNEL_ID and BACKUP_ENCRYPTION_KEY.");
    return;
  }

  let key;
  try {
    key = Buffer.from(keyText, "base64");
    if (key.length !== 32) throw new Error("Expected 32 bytes");
  } catch {
    throw new Error("BACKUP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }

  const intervalMs = 60_000;
  let running = false;
  let lastHash = null;

  async function backupOnce() {
    if (running) return;
    running = true;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kryzowatch-backup-"));
    const snapshotPath = path.join(dir, "database.sqlite");
    const encryptedPath = path.join(dir, "database.sqlite.enc");
    try {
      await db.backup(snapshotPath);
      const plain = fs.readFileSync(snapshotPath);
      const hash = crypto.createHash("sha256").update(plain).digest("hex");
      if (hash === lastHash) return;

      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      const tag = cipher.getAuthTag();
      fs.writeFileSync(encryptedPath, Buffer.concat([Buffer.from("KRYZOWATCH1"), iv, tag, encrypted]));

      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", "Kryzowatch encrypted database backup • " + new Date().toISOString());
      form.append("document", new Blob([fs.readFileSync(encryptedPath)], { type: "application/octet-stream" }), "kryzowatch-database-" + Date.now() + ".sqlite.enc");
      const response = await fetch("https://api.telegram.org/bot" + token + "/sendDocument", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.description || "Telegram upload failed");
      lastHash = hash;
      console.log("Telegram database backup uploaded.");
    } catch (error) {
      console.error("Telegram database backup failed:", error.message);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      running = false;
    }
  }

  // Run once at startup, then every minute. Unchanged databases are not re-uploaded.
  backupOnce();
  const timer = setInterval(backupOnce, intervalMs);
  timer.unref?.();
  console.log("Telegram database backup scheduler started (60-second interval).");
}

module.exports = { startTelegramBackup };
