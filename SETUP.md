# Pinterest → WhatsApp Bot (Baileys) — Setup Guide

## What this uses
| Component | Library | Cost |
|-----------|---------|------|
| WhatsApp sending | `@whiskeysockets/baileys` | **Free** — connects via WhatsApp Web QR |
| Pinterest scraping | `axios` + `cheerio` | Free |
| Scheduling | `node-cron` | Free |

No UltraMsg. No Twilio. No API keys for WhatsApp.

---

## Step 1 — Install Node.js 18+ on your VPS

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # should print v20.x.x
```

---

## Step 2 — Copy files & install packages

```bash
mkdir ~/pinterest_bot && cd ~/pinterest_bot
# Copy: index.js  pinterest.js  downloader.js  package.json  .env.example
npm install
```

---

## Step 3 — Configure .env

```bash
cp .env.example .env
nano .env
```

Only **two required fields:**
- `WHATSAPP_TARGET` — your phone number with country code, e.g. `+911234567890`
- `PINTEREST_KEYWORD` — what to search, e.g. `sunset wallpaper 4k`

---

## Step 4 — First run (scan QR code)

```bash
node index.js
```

A **QR code** appears in the terminal.
Open WhatsApp on your phone → **Linked Devices** → **Link a Device** → scan.

The bot will:
1. Connect to WhatsApp
2. Send the first image immediately
3. Send a new image every 5 minutes
4. Delete each image from disk right after sending

> ✅ **Session is saved** in `./auth_info/` — you only need to scan the QR once.
> If you delete that folder, you'll need to scan again.

---

## Step 5 — Find a Group JID (to send to a group)

To send to a WhatsApp **group**, you need the group's JID.
Temporarily add this snippet to `index.js` inside `connection === "open"`:

```js
const groups = await sock.groupFetchAllParticipating();
console.log(JSON.stringify(Object.keys(groups), null, 2));
```

This prints all group IDs. Copy the one you want into `WHATSAPP_TARGET` in `.env`.

---

## Step 6 — Run as a background daemon (systemd)

```ini
# /etc/systemd/system/pinterest-bot.service

[Unit]
Description=Pinterest WhatsApp Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/pinterest_bot
ExecStart=/usr/bin/node index.js
Restart=on-failure
RestartSec=15

[Install]
WantedBy=multi-user.target
```

```bash
sudo cp pinterest-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now pinterest-bot
sudo systemctl status pinterest-bot
sudo journalctl -u pinterest-bot -f    # live logs
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| QR appears but scan fails | Make sure WhatsApp is connected to internet; try again |
| `Connection closed: 401` | Delete `./auth_info/` and re-scan QR |
| No images found | Try a different `PINTEREST_KEYWORD` (e.g. add `4k hd`) |
| Images not sending | Check `WHATSAPP_TARGET` format — needs `+` and country code |
| Bot crashes after hours | systemd `Restart=on-failure` handles this automatically |
