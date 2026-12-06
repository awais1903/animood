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
     • Poster images kept per entry (picture, else thumbnail)
       when the URL sits on a known source CDN; a title→poster
       map for the hand-written titles is emitted alongside so
       they get posters too (window.ANIMOOD_POSTERS). The map is
       built by exact title/synonym matching, then a stronger
       normalised re-match, then the static EXTRA_POSTERS pairs
       below (recovered once via the Kitsu API — data, never
       fetched at regeneration time)
     • Display titles are ENGLISH whenever the entry has an
       English title among its title/synonyms (see pickDisplay
       below); the original main title is kept in row field 8
       (alt_titles) so searching by it keeps working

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

/* Poster images: keep an entry's picture (else its thumbnail)
   only when the URL is http(s) on a known image CDN of one of
   the database's own sources (MyAnimeList, AniList, AniDB,
   Kitsu, Anime-Planet, AniSearch, Anime News Network). Anything
   else (aggregators, file hosts, odd mirrors) is dropped — the
   app falls back to its gradient poster for those entries.
   Picture-first matters: dataset thumbnails are ~100px wide and
   look blurry stretched across a result card; pictures are the
   full-size posters. */
const IMG_HOSTS = new Set([
  "cdn.myanimelist.net", "s4.anilist.co", "cdn.anidb.net", "media.kitsu.app",
  "cdn.anime-planet.com", "cdn.anisearch.com", "cdn.animenewsnetwork.com",
]);
function imgHostOk(host) {
  return IMG_HOSTS.has(host) || /^img\d*\.anilist\.co$/.test(host);
}
/* All usable images of an entry, best first: picture before
   thumbnail. Each candidate is tagged with whether it is the
   full picture and whether it sits on the MyAnimeList CDN, so
   the poster-lending pass can rank candidates across entries. */
function imageCandidates(e) {
  const out = [];
  for (const [field, u] of [["picture", e.picture], ["thumbnail", e.thumbnail]]) {
    if (!u || typeof u !== "string") continue;
    try {
      const url = new URL(u);
      if ((url.protocol === "https:" || url.protocol === "http:") && imgHostOk(url.host)) {
        out.push({ url: u, pic: field === "picture", mal: url.host === "cdn.myanimelist.net" });
      }
    } catch { /* unparseable URL — try the next field */ }
  }
  return out;
}
function pickImage(e) {
  const cands = imageCandidates(e);
  return cands.length ? cands[0].url : "";
}

/* Extra poster pairs for hand-written titles that the dataset
   could not cover, recovered once (2026-12-07) via the public
   Kitsu API and stored here AS DATA — regeneration never calls
   Kitsu. Keys are norm() forms of the hand-written titles;
   values are Kitsu posterImage URLs (media.kitsu.app, already
   on the allowlist above). Filled in below. */
const EXTRA_POSTERS = {
  "kare kano his and her circumstances": "https://media.kitsu.app/anime/poster_images/123/original.png",
  "tsurune kazemai high school archery club": "https://media.kitsu.app/anime/poster_images/13990/original.jpg",
  "kino s journey 2003": "https://media.kitsu.app/anime/poster_images/447/original.jpg",
};

/* ---------- English display titles ----------
   The catalogue shows each entry's title on cards and in the
   detail modal, so the display title must be the ENGLISH title
   whenever one exists; a Japanese/Chinese/Korean-script title
   is never displayed. Candidates are the entry's main title and
   its synonyms. A candidate must be Latin-script (and contain at
   least one A–Z letter). Among the Latin candidates the most
   English-like wins: +2 per common English word, −3 per romaji
   marker (Japanese particles / honorifics that essentially never
   appear in real English titles). The main title wins ties, so
   an entry whose own title is already the best candidate keeps
   it. If no candidate is English-like, the best Latin candidate
   (usually the romaji main title) is used — never a non-Latin
   one; only when an entry has no Latin candidate at all does
   its original title survive (counted in the run stats). */
const NON_LATIN_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u0370-\u03ff\uf900-\ufaff]/;
function isLatinTitle(s) {
  return typeof s === "string" && /[a-zA-Z]/.test(s) && !NON_LATIN_RE.test(s);
}
const EN_WORDS = new Set(("the of and a an in on to my your his her our their it its this that with from into under over between " +
  "love story stories world girl girls boy boys school life day days night nights star stars heart hearts dream dreams " +
  "season movie king queen princess prince dragon dragons magic sword war battle hero heroes legend legends academy club " +
  "diary letter letters song songs dance summer winter spring autumn sky sea land city town house family friend friends " +
  "teacher master lord god gods angel angels demon demons ghost ghosts spirit soul souls blood fire water wind earth " +
  "light dark black white red blue golden silver little great super ultra new first last final zero one two high " +
  "chronicle chronicles adventure adventures journey quest tale tales saga code project operation mission force power " +
  "time future another happy sweet bitter beautiful eternal infinite perfect true real phantom crystal steel iron " +
  "moon sun rain snow flower flowers cherry blossom cat dog bear wolf fox rabbit bird fish horse tiger lion witch " +
  "wizard knight warrior samurai ninja pirate vampire zombie robot alien monster hunter hunters detective doctor maid " +
  "butler idol idols music band rock pop live alive dead death born reborn return returns rising falling flying running " +
  "walking dancing singing fighting cooking baking fishing camping travel island mountain forest river ocean desert " +
  "garden park cafe shop store hotel train ship plane car bike book books game games play player players team league " +
  "champion victory glory honor pride hope faith wish wishes promise memory memories tomorrow yesterday today forever " +
  "always never again hello goodbye thank thanks sorry please mister miss saint versus part episode special specials " +
  "edition volume chapter act scene gate gates wing wings blade blades crown crowns throne thrones empire kingdom " +
  "village valley bridge castle tower towers room rooms door doors window windows mirror mirrors glass stone stones " +
  "paper scissors thread threads needle needles button buttons pocket pockets garden gardens market markets street " +
  "streets road roads path paths trail trails harbor harbour island islands continent continents planet planets " +
  "comet comets meteor meteors galaxy galaxies universe universes dimension dimensions portal portals labyrinth maze").split(" "));
const ROMAJI_MARKERS = new Set(["no", "wa", "ga", "wo", "ni", "dewa", "kara", "made", "yori", "san", "kun", "chan", "sama"]);
function englishScore(title) {
  const words = String(title).toLowerCase().replace(/[^a-z\s'-]/g, " ").split(/\s+/).filter(Boolean);
  let score = 0;
  for (const w of words) {
    if (EN_WORDS.has(w)) score += 2;
    else if (ROMAJI_MARKERS.has(w)) score -= 3;
  }
  return score;
}
/* Ranked Latin candidates for an entry (best display title
   first). Returns the preferred display title plus the full
   ranked list (the collision guard below may need fallbacks). */
function titleCandidates(e) {
  const main = String(e.title || "").trim();
  const seenC = new Set();
  const cands = [];
  for (const c of [main, ...(e.synonyms || [])]) {
    if (!isLatinTitle(c)) continue;
    const t = String(c).trim();
    const k = norm(t);
    if (!k || seenC.has(k)) continue;
    seenC.add(k);
    cands.push(t);
  }
  const ranked = cands.slice().sort((a, b) => englishScore(b) - englishScore(a)); // stable: main title wins ties
  if (!ranked.length && /[a-zA-Z]/.test(main)) {
    /* Last resort: the main title is romaji but decorated with
       non-Latin punctuation (e.g. "HA・NA・KU・SO" with katakana
       middle dots) and has no clean Latin synonym. Strip the
       non-Latin characters so the display title is Latin-only;
       norm() treats the result identically, so search and
       dedupe behaviour are unaffected. */
    const cleaned = main.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u0370-\u03ff\uf900-\ufaff]+/g, " ").replace(/\s+/g, " ").trim();
    if (cleaned) ranked.push(cleaned);
  }
  return { display: ranked.length ? ranked[0] : main, ranked };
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
  const tc = titleCandidates(e);
  rows.push({
    row: [tc.display, score, eps, year, type, [...gset].sort((a, b) => a - b), img],
    original: title, cands: tc.ranked,
  });
  stats.kept++;
}
rows.sort((a, b) => b.row[1] - a.row[1]);
console.log("Curation:", JSON.stringify(stats));

/* Display-title collision guard. app.js merges the catalogue by
   normalised title (hand-written titles first, then rows in
   file order), dropping any row whose title key was already
   seen — under the OLD titles that key was the original title;
   under the NEW titles it is the display title. To keep the
   merged pool (and therefore every mood count) EXACTLY as it
   was, simulate both merges in output order:
     • a row the old merge KEPT must survive: pick its
       best-ranked candidate whose key is free in the new merge;
     • a row the old merge DROPPED must stay dropped: give it
       the display title of the kept row that claimed its key
       (or its original title when a hand-written title claimed
       it), so its key is already seen in the new merge too.
   The final harness verifies the merged pool is unchanged. */
const seenOld = new Set(fbTitles);
const seenNew = new Set(fbTitles);
const claimDisplay = new Map(); // original-title key -> display title of the kept row that claimed it
const titleStats = { changed: 0, keptOriginal: 0, keptOriginalNoEnglish: 0, nonLatin: 0, forcedDrop: 0, preferredBlocked: 0, retroFix: 0 };
const assigned = [];
for (const { row, original, cands } of rows) {
  const oKey = norm(original);
  if (!seenOld.has(oKey)) {
    // Kept by the old merge — must survive the new one.
    let chosen = null;
    for (const c of cands) { if (!seenNew.has(norm(c))) { chosen = c; break; } }
    if (chosen === null) {
      /* Every candidate is claimed. Last resort: if the claimer
         of one of this row's candidates is an earlier kept row
         that has another free candidate, move THAT row to its
         alternative and free the key (happens when two source
         entries for the same work carry each other's titles). */
      for (const c of cands) {
        const J = assigned.find((a) => a.kept && norm(a.chosen) === norm(c));
        if (!J) continue;
        const alt = J.cands.find((c2) => norm(c2) !== norm(J.chosen) && !seenNew.has(norm(c2)));
        if (alt !== undefined) {
          seenNew.delete(norm(J.chosen));
          J.chosen = alt;
          seenNew.add(norm(alt));
          claimDisplay.set(norm(J.original), alt);
          titleStats.retroFix++;
          chosen = c;
          break;
        }
      }
    }
    if (chosen === null) chosen = original; // still stuck: keep original (harness verifies the pool)
    seenOld.add(oKey);
    seenNew.add(norm(chosen));
    claimDisplay.set(oKey, chosen);
    assigned.push({ row, original, cands, chosen, kept: true });
  } else {
    // Dropped by the old merge — keep it dropped.
    const chosen = claimDisplay.get(oKey) || original;
    titleStats.forcedDrop++;
    assigned.push({ row, original, cands, chosen, kept: false });
  }
}
const finalRows = assigned.map(({ row, original, cands, chosen, kept }) => {
  const changed = norm(chosen) !== norm(original);
  if (changed) titleStats.changed++;
  else {
    titleStats.keptOriginal++;
    if (englishScore(original) <= 0) titleStats.keptOriginalNoEnglish++;
  }
  if (kept && cands.length && chosen !== cands[0]) titleStats.preferredBlocked++;
  if (!isLatinTitle(chosen)) titleStats.nonLatin++;
  return [chosen, row[1], row[2], row[3], row[4], row[5], row[6], changed ? original : ""];
});
console.log("Display titles:", JSON.stringify(titleStats));

/* Lending has its own, narrower adult test. The curation
   filter (isAdultTag) cannot be reused here: AniDB content tags
   describe story elements, not the work's rating, and they fire
   on mainstream works — the orientation tag "heterosexual"
   alone (matched by the /sexual/ pattern) sits on Ghibli films
   and virtually every romance in the dataset, and theme tags
   like "sexual humour" or "tentacle" appear on family shows.
   Blocking loans on those tags left most hand-written titles
   poster-less even though their own dataset entries carry
   posters. The safety property for a loan is different: the
   entry's title or synonym must EXACTLY equal a curated
   hand-written title, so the poster comes from that same
   anime's own entry — and the one unambiguous work-level adult
   marker in this dataset, the "hentai" tag, still blocks. */
function blocksLending(tags) {
  return tags.includes("hentai");
}

/* Poster map for the hand-written titles: dataset entries that
   match a hand-written title lend it their poster URL.
   Hentai-tagged entries never lend posters. Matching runs in passes
   from most to least strict; an earlier pass wins and is never
   overwritten by a later one:
     1. exact norm() match on the entry's main title
     2. exact norm() match on any synonym
     3. strong-normalised match on the main title
     4. strong-normalised match on any synonym
   Within a pass, the best candidate per title wins, ranked by
   picture-over-thumbnail first and MyAnimeList-CDN-over-others
   second (score = pic ? 2 : 0, plus mal ? 1 : 0). */
const posters = {};
function lendPass(keyLists) {
  const best = new Map();
  for (let i = 0; i < d.data.length; i++) {
    const keys = keyLists[i];
    if (!keys || !keys.length) continue;
    const e = d.data[i];
    const tags = (e.tags || []).map((t) => String(t).toLowerCase());
    if (blocksLending(tags)) continue;
    const cands = imageCandidates(e);
    if (!cands.length) continue;
    for (const k of keys) {
      if (!k || !fbTitles.has(k) || k in posters) continue;
      for (const c of cands) {
        const score = (c.pic ? 2 : 0) + (c.mal ? 1 : 0);
        const cur = best.get(k);
        if (!cur || score > cur.score) best.set(k, { url: c.url, score });
      }
    }
  }
  for (const [k, v] of best) posters[k] = v.url;
}
lendPass(d.data.map((e) => [norm(e.title)]));
lendPass(d.data.map((e) => (e.synonyms || []).map((s) => norm(s))));

/* Stronger normalisation for the re-match passes: on top of
   norm(), drop a trailing ": subtitle" segment and any season /
   part / cour suffix ("2nd Season", "Season 2", "Part 2", a
   trailing roman numeral, a bare trailing "Season"). */
function strongNorm(s) {
  let t = String(s || "").split(":")[0];
  t = norm(t);
  t = t.replace(/\s+\d+(st|nd|rd|th) season$/, "");
  t = t.replace(/\s+season \d+$/, "");
  t = t.replace(/\s+part \d+$/, "");
  t = t.replace(/\s+cour \d+$/, "");
  t = t.replace(/\s+(ii|iii|iv|v|vi|vii|viii|ix|x)$/, "");
  t = t.replace(/\s+season$/, "");
  return t.trim();
}
const strongToKeys = new Map();
for (const k of fbTitles) {
  const sk = strongNorm(k);
  if (!sk) continue;
  if (!strongToKeys.has(sk)) strongToKeys.set(sk, []);
  strongToKeys.get(sk).push(k);
}
/* A strong key shared by several hand-written titles is
   ambiguous (e.g. a base title and its own sequel) — it lends
   nothing, so a sequel can never steal its prequel's poster. */
function strongLookup(s) {
  const ks = strongToKeys.get(strongNorm(s));
  return ks && ks.length === 1 ? ks : [];
}
lendPass(d.data.map((e) => strongLookup(e.title)));
lendPass(d.data.map((e) => {
  const out = [];
  for (const s of e.synonyms || []) out.push(...strongLookup(s));
  return out;
}));

/* Static recovered pairs (Kitsu) fill whatever gaps remain. */
for (const [k, u] of Object.entries(EXTRA_POSTERS)) {
  if (!fbTitles.has(k) || k in posters || !u) continue;
  try {
    const url = new URL(u);
    if ((url.protocol === "https:" || url.protocol === "http:") && imgHostOk(url.host)) posters[k] = u;
  } catch { /* bad stored URL — skip */ }
}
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
   during conversion. Poster images ARE included (row field
   7): official CDN URLs from the dataset (picture, else
   thumbnail), kept only for known source CDNs. Display titles
   (row field 1) are the entry's English title whenever one
   exists among its title/synonyms; row field 8 then holds the
   original main title (alt_titles) so it stays searchable.
   ANIMOOD_POSTERS below maps hand-written AniMood titles to
   poster URLs lent by their dataset twins, so those entries
   get posters too.
   Loaded lazily by app.js only; the app works without this file.
   Regenerate with: node scripts/rebuild-catalogue.mjs
   ================================================================ */
`;
const body = "window.ANIMOOD_CATALOGUE = (function () {\n" +
  "  var GENRES = " + JSON.stringify(GENRES) + ";\n" +
  "  var ROWS = " + JSON.stringify(finalRows) + ";\n" +
  "  return ROWS.map(function (r) {\n" +
  "    var o = { _fb: true, title: r[0], title_english: r[0], score: r[1],\n" +
  "      episodes: r[2], year: r[3], rating: \"PG-13\", type: r[4], synopsis: \"\",\n" +
  "      genres: r[5].map(function (i) { return { name: GENRES[i] }; }) };\n" +
  "    if (r[6]) o.images = { jpg: { image_url: r[6] } };\n" +
  "    if (r[7]) o.alt_titles = [r[7]];\n" +
  "    return o;\n" +
  "  });\n" +
  "})();\n" +
  "window.ANIMOOD_POSTERS = " + JSON.stringify(posters) + ";\n";
const out = header + body;

const tmp = CATALOGUE_JS + ".tmp";
fs.writeFileSync(tmp, out);
fs.renameSync(tmp, CATALOGUE_JS);
console.log(`catalogue.js rewritten: ${newCount} titles, ${(Buffer.byteLength(out) / 1024).toFixed(0)} KB`);
