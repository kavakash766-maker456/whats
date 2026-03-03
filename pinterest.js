// ─────────────────────────────────────────────────────────────────────────────
//  pinterest.js  —  Scrapes Pinterest for high-resolution image URLs
// ─────────────────────────────────────────────────────────────────────────────

import axios from "axios";
import * as cheerio from "cheerio";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.google.com/",
};

// In-memory pool to avoid repeating images in the same session
const pool    = new Set();
const usedSet = new Set();

/**
 * Returns a single high-res image URL from Pinterest.
 * @param {string}  source   — keyword string OR full board URL
 * @param {boolean} isBoard  — true if source is a board URL
 */
export async function fetchPinterestImage(source, isBoard = false) {
  await replenishPool(source, isBoard);

  // Filter out already-used URLs
  const available = [...pool].filter((u) => !usedSet.has(u));

  if (available.length === 0) {
    console.log("♻️  Pool exhausted — resetting history.");
    usedSet.clear();
    pool.clear();
    await replenishPool(source, isBoard);
    available.push(...pool);
  }

  if (available.length === 0) return null;

  const url = available[Math.floor(Math.random() * available.length)];
  usedSet.add(url);
  return url;
}

// ── Pool management ───────────────────────────────────────────────────────────

async function replenishPool(source, isBoard, minSize = 15) {
  const available = [...pool].filter((u) => !usedSet.has(u));
  if (available.length >= minSize) return;

  console.log("🔍 Fetching new batch of Pinterest images…");
  const urls = isBoard
    ? await scrapeBoard(source)
    : await scrapeSearch(source);

  let added = 0;
  for (const url of urls) {
    if (!pool.has(url)) { pool.add(url); added++; }
  }
  console.log(`   Pool: +${added} new → ${pool.size} total`);
}

// ── Search scraper ────────────────────────────────────────────────────────────

async function scrapeSearch(keyword) {
  const urls = [];

  // Method 1: HTML scrape of search results page
  try {
    const encoded = encodeURIComponent(keyword);
    const resp    = await axios.get(
      `https://www.pinterest.com/search/pins/?q=${encoded}&rs=typed`,
      { headers: HEADERS, timeout: 15_000 }
    );
    urls.push(...extractUrlsFromHtml(resp.data));
  } catch (e) {
    console.warn(`Pinterest HTML scrape failed: ${e.message}`);
  }

  // Method 2: Pinterest internal resource API (JSON)
  if (urls.length < 5) {
    try {
      const more = await scrapeViaResourceApi(keyword);
      urls.push(...more);
    } catch (e) {
      console.warn(`Pinterest resource API failed: ${e.message}`);
    }
  }

  return [...new Set(urls)];
}

// ── Board scraper ─────────────────────────────────────────────────────────────

async function scrapeBoard(boardUrl) {
  try {
    const resp = await axios.get(boardUrl.replace(/\/$/, "") + "/", {
      headers: HEADERS,
      timeout: 15_000,
    });
    return extractUrlsFromHtml(resp.data);
  } catch (e) {
    console.warn(`Board scrape failed: ${e.message}`);
    return [];
  }
}

// ── Pinterest resource API ────────────────────────────────────────────────────

async function scrapeViaResourceApi(keyword) {
  const opts = { query: keyword, scope: "pins", page_size: 25 };
  const resp = await axios.get(
    "https://www.pinterest.com/resource/BaseSearchResource/get/",
    {
      params: {
        source_url: `/search/pins/?q=${keyword}`,
        data: JSON.stringify({ options: opts, context: {} }),
      },
      headers: HEADERS,
      timeout: 15_000,
    }
  );

  const pins = resp.data?.resource_response?.data?.results ?? [];
  return pins.map(bestImageFromPin).filter(Boolean);
}

// ── HTML parser ───────────────────────────────────────────────────────────────

function extractUrlsFromHtml(html) {
  const urls = [];

  // Regex over embedded JSON scripts — fastest method
  const re = /https:\/\/i\.pinimg\.com\/(?:originals|736x|564x)\/[^\s"'\\]+\.(?:jpg|jpeg|png|webp)/gi;
  const matches = html.match(re) ?? [];

  // Rank: originals > 736x > 564x
  const ranked = [...new Set(matches)].sort((a, b) => {
    const rank = (u) =>
      u.includes("/originals/") ? 0 : u.includes("/736x/") ? 1 : 2;
    return rank(a) - rank(b);
  });

  urls.push(...ranked);

  // Also parse <img> tags as fallback
  const $ = cheerio.load(html);
  $("img[src*='pinimg.com']").each((_, el) => {
    const src = $(el).attr("src") ?? "";
    if (src && !urls.includes(src)) urls.push(src);
  });

  return [...new Set(urls)];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function bestImageFromPin(pin) {
  const images = pin?.images ?? {};
  for (const size of ["orig", "736x", "564x", "474x"]) {
    if (images[size]?.url) return images[size].url;
  }
  return null;
}
