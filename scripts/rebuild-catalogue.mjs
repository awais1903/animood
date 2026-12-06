#!/usr/bin/env node
/* ================================================================
   AniMood — weekly catalogue rebuild
   ---------------------------------------------------------------
   Downloads the latest manami-project/anime-offline-database
   release and regenerates catalogue.js (the bulk built-in
   catalogue used by AniMood's offline fallback) with exactly the
   same curation rules that produced the current file:

     • AniDB tags mapped to AniMood genre names (TAG2GENRE below)
     • SFW: any entry carrying an adult tag is excluded entirely
     • Types kept: TV / Movie / OVA / ONA (SPECIAL etc. dropped)
     • Must have a MyAnimeList or AniList source link
     • Score = cross-source arithmetic mean, kept when 6.0–9.6
     • Must map to at least one AniMood genre
     • Hand-written titles in app.js always win (deduped out)
     • Self-dedupe on normalised title + year
     • Poster thumbnails kept per entry (thumbnail, else picture)
       when the URL sits on a known source CDN; a title→poster
       map for the hand-written titles is emitted alongside so
       they get posters too (window.ANIMOOD_POSTERS)

   Safety: the new catalogue replaces the old one ONLY if it has
   at least as many titles; otherwise the script refuses and
   leaves catalogue.js untouched.

   Usage (from the repo root):  node scripts/rebuild-catalogue.mjs
   Data source: manami-project/anime-offline-database (ODbL 1.0).
   ================================================================ */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_JS = path.join(REPO_ROOT, "app.js");
const CATALOGUE_JS = path.join(REPO_ROOT, "catalogue.js");
const DOWNLOAD_URL =
  "https://github.com/manami-project/anime-offline-database/releases/download/latest/anime-offline-database-minified.json";

/* ---------- curation rules (identical to the original build) ---------- */
const GENRES = ["Action", "Adventure", "Comedy", "Drama", "Fantasy", "Historical", "Horror", "Mecha",
  "Military", "Music", "Mystery", "Parody", "Psychological", "Romance", "School", "Sci-Fi",
  "Slice of Life", "Sports", "Supernatural", "Suspense"];
const GIDX = Object.fromEntries(GENRES.map((g, i) => [g, i]));
const TAG2GENRE = {
  "action": "Action", "martial arts": "Action", "swordplay": "Action", "super power": "Action", "superhero": "Action",
  "adventure": "Adventure",
  "comedy": "Comedy", "slapstick": "Comedy",
  "drama": "Drama", "tragedy": "Drama", "coming of age": "Drama", "angst": "Drama",
  "fantasy": "Fantasy", "magic": "Fantasy", "isekai": "Fantasy", "alternative world": "Fantasy",
  "parallel world": "Fantasy", "contemporary fantasy": "Fantasy", "urban fantasy": "Fantasy",
  "fairy tale": "Fantasy", "mythology": "Fantasy", "reincarnation": "Fantasy", "dragons": "Fantasy", "elf": "Fantasy",
  "horror": "Horror", "gore": "Horror", "zombie": "Horror",
  "mystery": "Mystery", "detective": "Mystery",
  "romance": "Romance",
  "sci-fi": "Sci-Fi", "science fiction": "Sci-Fi", "sci fi": "Sci-Fi", "science-fiction": "Sci-Fi",
  "cyberpunk": "Sci-Fi", "space": "Sci-Fi", "time travel": "Sci-Fi", "alien": "Sci-Fi", "aliens": "Sci-Fi",
  "dystopia": "Sci-Fi", "post-apocalyptic": "Sci-Fi", "steampunk": "Sci-Fi", "virtual reality": "Sci-Fi", "robot": "Sci-Fi",
  "slice of life": "Slice of Life", "family life": "Slice of Life", "work life": "Slice of Life",
  "sports": "Sports", "racing": "Sports",
  "supernatural": "Supernatural", "demon": "Supernatural", "demons": "Supernatural", "angels": "Supernatural",
  "vampire": "Supernatural", "werewolf": "Supernatural", "ghost": "Supernatural", "curse": "Supernatural",
  "gods": "Supernatural", "witch": "Supernatural", "monsters": "Supernatural",
  "suspense": "Suspense", "thriller": "Suspense",
  "psychological": "Psychological",
  "school": "School", "school life": "School", "high school": "School",
  "parody": "Parody",
  "historical": "Historical", "samurai": "Historical",
  "music": "Music", "idol": "Music", "band": "Music",
  "military": "Military", "war": "Military",
  "mecha": "Mecha",
};
function isAdultTag(t) {
  return t === "hentai" || t === "adult audience only" || t === "sex" ||
    /porn|erotic|hentai/.test(t) ||
    /(^|\s)sex(\s|$)/.test(t) || t.startsWith("sex ") || t.endsWith(" sex") ||
    /rape|incest|bondage|fetish|tentacle|prostitut|sexual/.test(t);
}
const TYPEMAP = { TV: "TV", MOVIE: "Movie", OVA: "OVA", ONA: "ONA" }; // SPECIAL dropped (extras/clips)

/* Poster images: keep an entry's thumbnail (else its picture)
   only when the URL is http(s) on a known image CDN of one of
   the database's own sources (MyAnimeList, AniList, AniDB,
   Kitsu, Anime-Planet, AniSearch, Anime News Network). Anything
   else (aggregators, file hosts, odd mirrors) is dropped — the
   app falls back to its gradient poster for those entries. */
const IMG_HOSTS = new Set([
  "cdn.myanimelist.net", "s4.anilist.co", "cdn.anidb.net", "media.kitsu.app",
  "cdn.anime-planet.com", "cdn.anisearch.com", "cdn.animenewsnetwork.com",
]);
function imgHostOk(host) {
  return IMG_HOSTS.has(host) || /^img\d*\.anilist\.co$/.test(host);
}
function pickImage(e) {
  for (const u of [e.thumbnail, e.picture]) {
    if (!u || typeof u !== "string") continue;
    try {
      const url = new URL(u);
      if ((url.protocol === "https:" || url.protocol === "http:") && imgHostOk(url.host)) return u;
    } catch { /* unparseable URL — try the next field */ }
  }
  return "";
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

/* ---------- helpers ---------- */
function existingRowCount() {
  if (!fs.existsSync(CATALOGUE_JS)) return 0;
  const src = fs.readFileSync(CATALOGUE_JS, "utf8");
  const m = src.match(/var ROWS = (\[[\s\S]*?\]);/);
  if (!m) throw new Error("Could not find the ROWS array in the existing catalogue.js — refusing to touch it.");
  return JSON.parse(m[1]).length;
}

function handWrittenTitles() {
  const appSrc = fs.readFileSync(APP_JS, "utf8");
  const titles = new Set();
  const re = /\bfb\("((?:[^"\\]|\\.)*)"/g;
  let mm;
  while ((mm = re.exec(appSrc))) {
    try { titles.add(norm(JSON.parse('"' + mm[1] + '"'))); } catch { titles.add(norm(mm[1])); }
  }
  return titles;
}

async function downloadDatabase() {
  console.log("Downloading latest anime-offline-database…");
  console.log("  " + DOWNLOAD_URL);
  const res = await fetch(DOWNLOAD_URL, {
    headers: { "User-Agent": "AniMood-catalogue-rebuild" },
    signal: AbortSignal.timeout(600_000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const text = await res.text();
  console.log(`  downloaded ${(text.length / 1e6).toFixed(1)} MB`);
  return JSON.parse(text);
}

/* ---------- main ---------- */
const oldCount = existingRowCount();
console.log(`Existing catalogue.js: ${oldCount} titles`);

const d = await downloadDatabase();
if (!d || !Array.isArray(d.data)) throw new Error("Downloaded file has no data[] array — aborting.");
console.log(`Source database: ${d.data.length} entries, lastUpdate ${d.lastUpdate}`);

const fbTitles = handWrittenTitles();
console.log(`Hand-written titles in app.js (always win): ${fbTitles.size}`);

const stats = { total: d.data.length, adult: 0, type: 0, source: 0, score: 0, genre: 0, dupHw: 0, dupSelf: 0, kept: 0, withImg: 0 };
const rows = [];
const seenKey = new Set();
for (const e of d.data) {
  const tags = (e.tags || []).map((t) => String(t).toLowerCase());
  if (tags.some(isAdultTag)) { stats.adult++; continue; }
  const type = TYPEMAP[e.type];
  if (!type) { stats.type++; continue; }
  const srcs = e.sources || [];
  if (!srcs.some((s) => s.includes("myanimelist.net") || s.includes("anilist.co"))) { stats.source++; continue; }
  const score = e.score && typeof e.score.arithmeticMean === "number"
    ? Math.round(e.score.arithmeticMean * 100) / 100 : null;
  if (score == null || score < 6.0 || score > 9.6) { stats.score++; continue; }
  const gset = new Set();
  for (const t of tags) { const g = TAG2GENRE[t]; if (g) gset.add(GIDX[g]); }
  if (!gset.size) { stats.genre++; continue; }
  const title = String(e.title || "").trim();
  if (!title) continue;
  if (fbTitles.has(norm(title))) { stats.dupHw++; continue; }
  const year = e.animeSeason && typeof e.animeSeason.year === "number" ? e.animeSeason.year : null;
  const key = norm(title) + "|" + (year || "?");
  if (seenKey.has(key)) { stats.dupSelf++; continue; }
  seenKey.add(key);
  const eps = typeof e.episodes === "number" && e.episodes > 0 ? e.episodes : null;
  const img = pickImage(e);
  if (img) stats.withImg++;
  rows.push([title, score, eps, year, type, [...gset].sort((a, b) => a - b), img]);
  stats.kept++;
}
rows.sort((a, b) => b[1] - a[1]);
console.log("Curation:", JSON.stringify(stats));

/* Poster map for the hand-written titles: dataset entries that
   match a hand-written title (by main title, or failing that by
   any synonym) lend it their poster URL. Adult-tagged entries
   never lend posters. First good URL wins per title. */
const posters = {};
function lendPoster(e, keys) {
  const tags = (e.tags || []).map((t) => String(t).toLowerCase());
  if (tags.some(isAdultTag)) return;
  const img = pickImage(e);
  if (!img) return;
  for (const k of keys) {
    if (k && fbTitles.has(k) && !(k in posters)) posters[k] = img;
  }
}
for (const e of d.data) lendPoster(e, [norm(e.title)]);
for (const e of d.data) lendPoster(e, (e.synonyms || []).map((s) => norm(s)));
console.log(`Poster map for hand-written titles: ${Object.keys(posters).length} of ${fbTitles.size} covered`);

const newCount = rows.length;
console.log(`Titles: old ${oldCount} → new ${newCount}`);
if (newCount < oldCount) {
  console.error(`REFUSING to overwrite: new catalogue (${newCount}) is smaller than the existing one (${oldCount}). catalogue.js left untouched.`);
  process.exit(1);
}
if (newCount === 0) {
  console.error("REFUSING to overwrite: new catalogue is empty. catalogue.js left untouched.");
  process.exit(1);
}

const header = `/* ================================================================
   AniMood BULK built-in catalogue (auto-generated — do not edit)
   Source: manami-project/anime-offline-database (GitHub release
   "latest", database lastUpdate ${d.lastUpdate}), licensed under
   ODbL 1.0 / DbCL 1.0. Converted for AniMood's offline fallback:
   AniDB tags mapped to AniMood genre names, score = cross-source
   arithmetic mean (1-10 scale). The source dataset has no
   synopsis and no age rating, so synopsis is empty (the UI shows
   "No synopsis available yet.") and rating is a blanket "PG-13"
   for every entry — adult/hentai entries were excluded entirely
   during conversion. Poster thumbnails ARE included (row field
   7): official CDN URLs from the dataset (thumbnail, else
   picture), kept only for known source CDNs. ANIMOOD_POSTERS
   below maps hand-written AniMood titles to poster URLs lent by
   their dataset twins, so those entries get posters too.
   Loaded lazily by app.js only; the app works without this file.
   Regenerate with: node scripts/rebuild-catalogue.mjs
   ================================================================ */
`;
const body = "window.ANIMOOD_CATALOGUE = (function () {\n" +
  "  var GENRES = " + JSON.stringify(GENRES) + ";\n" +
  "  var ROWS = " + JSON.stringify(rows) + ";\n" +
  "  return ROWS.map(function (r) {\n" +
  "    var o = { _fb: true, title: r[0], title_english: r[0], score: r[1],\n" +
  "      episodes: r[2], year: r[3], rating: \"PG-13\", type: r[4], synopsis: \"\",\n" +
  "      genres: r[5].map(function (i) { return { name: GENRES[i] }; }) };\n" +
  "    if (r[6]) o.images = { jpg: { image_url: r[6] } };\n" +
  "    return o;\n" +
  "  });\n" +
  "})();\n" +
  "window.ANIMOOD_POSTERS = " + JSON.stringify(posters) + ";\n";
const out = header + body;

const tmp = CATALOGUE_JS + ".tmp";
fs.writeFileSync(tmp, out);
fs.renameSync(tmp, CATALOGUE_JS);
console.log(`catalogue.js rewritten: ${newCount} titles, ${(Buffer.byteLength(out) / 1024).toFixed(0)} KB`);
