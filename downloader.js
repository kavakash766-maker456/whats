// ─────────────────────────────────────────────────────────────────────────────
//  downloader.js  —  Downloads a Pinterest image URL to disk
// ─────────────────────────────────────────────────────────────────────────────

import axios  from "axios";
import fs     from "fs";
import path   from "path";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PinterestBot/1.0)",
  Referer:      "https://www.pinterest.com/",
};

/**
 * Downloads an image from `url` into `dir`.
 * Returns the local file path on success, or null on failure.
 */
export async function downloadImage(url, dir) {
  const ext      = (url.split(".").pop().split("?")[0] ?? "jpg").toLowerCase();
  const safeExt  = ["jpg","jpeg","png","webp"].includes(ext) ? ext : "jpg";
  const filename = `pin_${Date.now()}_${Math.floor(Math.random() * 9000 + 1000)}.${safeExt}`;
  const dest     = path.join(dir, filename);

  try {
    const resp = await axios.get(url, {
      headers:      HEADERS,
      responseType: "stream",
      timeout:      30_000,
    });

    await new Promise((resolve, reject) => {
      const writer = fs.createWriteStream(dest);
      resp.data.pipe(writer);
      writer.on("finish", resolve);
      writer.on("error",  reject);
    });

    const sizeKB = Math.round(fs.statSync(dest).size / 1024);
    console.log(`⬇️  Downloaded: ${filename} (${sizeKB} KB)`);
    return dest;
  } catch (e) {
    console.error(`Download failed [${url}]: ${e.message}`);
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    return null;
  }
}
