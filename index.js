// ─────────────────────────────────────────────────────────────────────────────
//  index.js  —  Pinterest → WhatsApp Bot  (Baileys edition)
//  No paid API. Connects directly to WhatsApp Web via QR code scan.
// ─────────────────────────────────────────────────────────────────────────────

import "dotenv/config";
import fs          from "fs";
import path        from "path";
import { fileURLToPath } from "url";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeInMemoryStore,
} from "@whiskeysockets/baileys";
import { Boom }         from "@hapi/boom";
import pino             from "pino";
import cron             from "node-cron";
import chalk            from "chalk";

import { fetchPinterestImage } from "./pinterest.js";
import { downloadImage }       from "./downloader.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Config ────────────────────────────────────────────────────────────────────
const TARGET          = process.env.WHATSAPP_TARGET;          // +1234567890 or groupId@g.us
const INTERVAL_MIN    = parseInt(process.env.SEND_INTERVAL_MIN ?? "5");
const CAPTION_BASE    = process.env.CAPTION ?? "Beautiful Wallpaper! ✨ | Powered by Akash";
const IMAGE_DIR       = process.env.IMAGE_DIR ?? "/tmp/pinterest_bot";
const AUTH_DIR        = process.env.AUTH_DIR  ?? "./auth_info";
const LOG_LEVEL       = process.env.LOG_LEVEL ?? "silent";   // "silent" hides Baileys noise
const KEYWORD         = process.env.PINTEREST_KEYWORD ?? "anime wallpaper 4k";
const BOARD_URL       = process.env.PINTEREST_BOARD_URL ?? "";

if (!TARGET) {
  console.error(chalk.red("❌  WHATSAPP_TARGET is not set in .env"));
  process.exit(1);
}

// Ensure image directory exists
fs.mkdirSync(IMAGE_DIR, { recursive: true });
fs.mkdirSync(AUTH_DIR,  { recursive: true });

// ── Logger ────────────────────────────────────────────────────────────────────
const log = pino({ level: LOG_LEVEL });

function info(msg)  { console.log(chalk.cyan("ℹ"), msg); }
function ok(msg)    { console.log(chalk.green("✅"), msg); }
function warn(msg)  { console.log(chalk.yellow("⚠"), msg); }
function error(msg) { console.log(chalk.red("❌"), msg); }

// ── Caption builder ───────────────────────────────────────────────────────────
const EMOJIS = ["✨","🌸","💫","🎨","🖼️","🌟","💎","🌺","🔥","🌈"];

function buildCaption() {
  const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  const now   = new Date().toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
  return `${CAPTION_BASE} ${emoji}\n🕐 ${now}`;
}

// ── Delete image from disk ────────────────────────────────────────────────────
function deleteImage(filePath) {
  try {
    fs.unlinkSync(filePath);
    info(`🗑️  Deleted: ${path.basename(filePath)}`);
  } catch (e) {
    warn(`Could not delete ${filePath}: ${e.message}`);
  }
}

// ── Core send job ─────────────────────────────────────────────────────────────
let jobCount = 0;

async function sendNextImage(sock) {
  jobCount++;
  console.log(chalk.bold(`\n━━ Job #${jobCount} ━━`));

  // 1. Get image URL from Pinterest
  const imgUrl = await fetchPinterestImage(BOARD_URL || KEYWORD, !!BOARD_URL);
  if (!imgUrl) { error("No image URL obtained — skipping."); return; }
  info(`Pinterest URL: ${imgUrl}`);

  // 2. Download to disk
  const filePath = await downloadImage(imgUrl, IMAGE_DIR);
  if (!filePath) { error("Download failed — skipping."); return; }

  // 3. Read file buffer
  let buffer;
  try {
    buffer = fs.readFileSync(filePath);
  } catch (e) {
    error(`Cannot read file: ${e.message}`);
    deleteImage(filePath);
    return;
  }

  // 4. Send via Baileys
  const caption = buildCaption();
  let sent = false;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await sock.sendMessage(TARGET, {
        image: buffer,
        caption,
        mimetype: filePath.endsWith(".png") ? "image/png" : "image/jpeg",
      });
      ok(`Image sent to ${TARGET} (attempt ${attempt})`);
      sent = true;
      break;
    } catch (e) {
      warn(`Send attempt ${attempt} failed: ${e.message}`);
      await sleep(3000 * attempt);
    }
  }

  // 5. ALWAYS delete the local file — regardless of send success
  deleteImage(filePath);

  if (!sent) error(`Failed to send after 3 attempts. File has been deleted.`);
  else       info(`Next image in ${INTERVAL_MIN} min.`);
}

// ── Baileys socket setup ──────────────────────────────────────────────────────
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version }          = await fetchLatestBaileysVersion();

  const store = makeInMemoryStore({ logger: log });

  const sock = makeWASocket({
    version,
    logger: log,
    auth: state,
    printQRInTerminal: true,         // ← QR code appears here on first run
    browser: ["PinterestBot", "Chrome", "1.0.0"],
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
  });

  store.bind(sock.ev);

  // Save credentials whenever they update
  sock.ev.on("creds.update", saveCreds);

  // Connection lifecycle
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log(chalk.bold.yellow("\n📱 Scan this QR code with WhatsApp → Linked Devices → Link a Device\n"));
    }

    if (connection === "open") {
      ok("WhatsApp connected!\n");

      // ── Send first image immediately ──────────────────────────────────────
      await sendNextImage(sock);

      // ── Schedule subsequent sends ─────────────────────────────────────────
      // Build a cron expression: every N minutes
      const cronExpr = `*/${INTERVAL_MIN} * * * *`;
      info(`Scheduler started: ${cronExpr} (every ${INTERVAL_MIN} min)`);

      cron.schedule(cronExpr, () => sendNextImage(sock));
    }

    if (connection === "close") {
      const reason = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (reason === DisconnectReason.loggedOut) {
        error("Logged out. Delete ./auth_info folder and restart to re-scan QR.");
        process.exit(1);
      } else {
        warn(`Connection closed (reason: ${reason}). Reconnecting in 5 s…`);
        setTimeout(startBot, 5000);
      }
    }
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Boot ──────────────────────────────────────────────────────────────────────
console.log(chalk.bold.magenta("\n🚀 Pinterest → WhatsApp Bot (Baileys)\n"));
console.log(`   Keyword  : ${chalk.cyan(KEYWORD)}`);
console.log(`   Target   : ${chalk.cyan(TARGET)}`);
console.log(`   Interval : ${chalk.cyan(INTERVAL_MIN + " minutes")}\n`);

startBot().catch((e) => {
  error(`Fatal error: ${e.message}`);
  process.exit(1);
});
