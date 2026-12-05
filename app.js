/* ============================================================
   AniMood — mood-based anime finder
   Data: Jikan API v4 (MyAnimeList data) — free, no key needed.
   Everything runs client-side. No backend, no accounts, no
   stored personal data, no API keys or secrets anywhere.

   Safe Mode is ALWAYS on: every request uses sfw=true and all
   results are double-filtered client-side, so adult titles
   (Rx / Hentai / Erotica) can never appear.

   Security: all API-supplied text is rendered with textContent
   (never raw innerHTML), input is sanitised before processing,
   and outbound links/images/embeds are validated below.
   ============================================================ */
"use strict";

const API_BASE = "https://api.jikan.moe/v4";
const PAGE_SIZE = 25;            // Jikan max per page
const MAX_PAGES_PER_RUN = 3;     // pages fetched per search run (rate-limit friendly)
const MIN_REQUEST_GAP = 400;     // ms between API calls (Jikan: ~3 req/sec, 60/min)
const EXPLICIT_GENRE_IDS = [49, 50]; // 49 = Erotica, 50 = Hentai — hard-blocked
const MAX_TEXT_LEN = 500;

/* ---------- Mood chips ----------
   genreNames are resolved to Jikan IDs at runtime from the live
   /genres/anime list (genres + themes share one ID space), so the
   mapping stays correct even if IDs change. Max 2 IDs per mood:
   Jikan treats multiple genres as "must have all", so 2 keeps
   result pools healthy. */
const MOODS = [
  { key: "cry",        emoji: "😢", label: "I want to cry",   sub: "emotional & heartfelt",
    genres: ["Drama", "Slice of Life"] },
  { key: "mindblown",  emoji: "🤯", label: "Blow my mind",    sub: "twists & psychological",
    genres: ["Psychological", "Suspense", "Mystery"] },
  { key: "laugh",      emoji: "😂", label: "Make me laugh",   sub: "comedy & good vibes",
    genres: ["Comedy", "Parody"] },
  { key: "adrenaline", emoji: "⚡", label: "Pure adrenaline", sub: "action & epic battles",
    genres: ["Action", "Adventure"] },
  { key: "cozy",       emoji: "🍵", label: "Cozy & healing",  sub: "calm & wholesome",
    genres: ["Slice of Life", "Fantasy"] },
  { key: "dark",       emoji: "🌑", label: "Dark & serious",  sub: "gritty & mature themes",
    genres: ["Psychological", "Suspense", "Drama"] },
  { key: "romance",    emoji: "💘", label: "Romance",         sub: "love stories",
    genres: ["Romance", "School"] },
  { key: "scary",      emoji: "👻", label: "Scary",           sub: "horror & supernatural",
    genres: ["Horror", "Supernatural"] },
];
const MOOD_BY_KEY = Object.fromEntries(MOODS.map(m => [m.key, m]));

/* ---------- Paragraph-understanding dictionary ----------
   Each entry: phrases (matched on word boundaries, longest first)
   → a mood key OR a genre/theme name. English + Roman Urdu/Hinglish. */
const MOOD_WORDS = [
  { mood: "cry", phrases: ["i want to cry", "make me cry", "rulana", "rula de", "rulayega",
    "cry", "crying", "sad", "emotional", "tearjerker", "tears", "heartbreak", "heartbreaking",
    "touching", "depressing", "grief", "feels", "sentimental", "bittersweet", "rona", "rone",
    "udaas", "dukhi", "jazbati", "aansoo", "ansoo", "move me"] },
  { mood: "mindblown", phrases: ["blow my mind", "mind blowing", "mind-blowing", "mind blown",
    "plot twist", "plot twists", "mindblown", "twist", "twists", "psychological", "thriller",
    "mystery", "suspense", "shocking", "unpredictable", "time travel", "genius", "complex",
    "confusing", "dimagh", "dimag", "sochne par majboor", "uljha hua", "smart"] },
  { mood: "laugh", phrases: ["make me laugh", "funny", "laugh", "comedy", "hilarious", "silly",
    "parody", "humour", "humor", "goofy", "lighthearted", "light-hearted", "hasna", "hansi",
    "hasi", "mazak", "mazahiya", "fun"] },
  { mood: "adrenaline", phrases: ["pure adrenaline", "adrenaline", "action packed", "action",
    "fight", "fighting", "battle", "battles", "epic", "hype", "war", "martial arts", "intense",
    "shounen", "shonen", "tournament", "ladhai", "ladai", "maar dhaad", "josh", "jung",
    "powerful", "badass"] },
  { mood: "cozy", phrases: ["cozy", "cosy", "healing", "relaxing", "relax", "calm", "chill",
    "wholesome", "comfort", "peaceful", "slice of life", "cute", "iyashikei", "sukoon",
    "araam", "aram", "halka phulka", "slow paced", "slow"] },
  { mood: "dark", phrases: ["dark", "serious", "mature", "gritty", "violent", "gore",
    "disturbing", "seinen", "tragic", "brutal", "grim", "dark vibes", "sanjeeda", "heavy"] },
  { mood: "romance", phrases: ["romance", "romantic", "love story", "love", "couple", "blush",
    "crush", "relationship", "dating", "shoujo", "shojo", "mohabbat", "pyaar", "pyar", "ishq"] },
  { mood: "scary", phrases: ["scary", "horror", "ghost", "ghosts", "creepy", "haunted", "demon",
    "demons", "vampire", "vampires", "zombie", "zombies", "terrifying", "spooky", "darawna",
    "darawni", "bhoot", "khauf", "paranormal"] },
];

/* Direct vibe/genre words → Jikan genre or theme name. */
const GENRE_WORDS = [
  { name: "Action", phrases: ["action"] },
  { name: "Adventure", phrases: ["adventure", "adventures"] },
  { name: "Comedy", phrases: ["comedy"] },
  { name: "Drama", phrases: ["drama", "dramatic"] },
  { name: "Fantasy", phrases: ["fantasy", "magic", "magical", "wizard", "wizards", "witch"] },
  { name: "Horror", phrases: ["horror"] },
  { name: "Mystery", phrases: ["mystery", "detective", "crime"] },
  { name: "Romance", phrases: ["romance", "romantic"] },
  { name: "Sci-Fi", phrases: ["sci-fi", "scifi", "science fiction"] },
  { name: "Slice of Life", phrases: ["slice of life", "daily life", "school life"] },
  { name: "Sports", phrases: ["sports", "football", "soccer", "basketball", "boxing", "racing"] },
  { name: "Supernatural", phrases: ["supernatural", "spirits", "spirit"] },
  { name: "Suspense", phrases: ["suspense", "thriller"] },
  { name: "Psychological", phrases: ["psychological"] },
  { name: "School", phrases: ["school", "high school", "classroom", "students"] },
  { name: "Space", phrases: ["space", "galaxy", "astronaut"] },
  { name: "Mecha", phrases: ["mecha", "robots", "robot", "gundam"] },
  { name: "Vampire", phrases: ["vampire", "vampires"] },
  { name: "Military", phrases: ["military", "army", "soldiers", "war"] },
  { name: "Music", phrases: ["music", "musical", "band", "idol", "singing"] },
  { name: "Video Game", phrases: ["video game", "gaming", "game world", "mmorpg", "isekai game"] },
  { name: "Historical", phrases: ["historical", "samurai", "history", "ancient", "medieval"] },
  { name: "Gourmet", phrases: ["cooking", "food", "chef", "culinary"] },
  { name: "Fantasy", phrases: ["isekai", "reincarnation", "another world"] },
];

const NEGATION_WORDS = new Set(["no", "not", "never", "without", "nahi", "nahin", "na",
  "don't", "dont", "avoid", "hate", "excluding", "except"]);

/* Fallback IDs for core MAL genres, used only if the live genre
   list cannot be loaded. Themes are resolved live or skipped. */
const FALLBACK_GENRE_IDS = {
  "Action": 1, "Adventure": 2, "Avant Garde": 3, "Award Winning": 4,
  "Comedy": 5, "Drama": 6, "Fantasy": 7, "Horror": 8, "Mystery": 9,
  "Romance": 10, "Sci-Fi": 11, "Slice of Life": 12, "Sports": 13,
  "Supernatural": 14, "Suspense": 15,
};

/* ---------- State ---------- */
const state = {
  mood: null,            // selected MOODS entry (chip path)
  length: "any",         // any | short | medium | long (controls)
  minScore: 0,           // slider
  spec: null,            // active search spec (see buildSpec*)
  results: [],           // currently displayed anime objects
  seenIds: new Set(),    // mal_ids already shown (dedupe across pages)
  nextPage: 1,
  hasNextPage: false,
  loading: false,
};

/* ---------- Small DOM helpers (textContent only — XSS safe) ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
/* Strict escaper, available for any HTML-string context. */
function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* ---------- Genre ID resolution ---------- */
let genreIdByName = null; // Map<lowercase name, id>
async function loadGenreMap() {
  if (genreIdByName) return genreIdByName;
  genreIdByName = new Map();
  for (const [name, id] of Object.entries(FALLBACK_GENRE_IDS)) {
    genreIdByName.set(name.toLowerCase(), id);
  }
  try {
    const json = await apiGet("/genres/anime");
    for (const g of json.data || []) {
      if (g && g.name && typeof g.mal_id === "number") {
        genreIdByName.set(String(g.name).toLowerCase(), g.mal_id);
      }
    }
  } catch (e) { /* fallbacks above still cover the core genres */ }
  return genreIdByName;
}
function genreId(name) {
  if (!genreIdByName) return undefined;
  const id = genreIdByName.get(String(name).toLowerCase());
  return (typeof id === "number" && !EXPLICIT_GENRE_IDS.includes(id)) ? id : undefined;
}
function resolveGenreIds(names, max = 2) {
  const ids = [];
  for (const name of names) {
    const id = genreId(name);
    if (id !== undefined && !ids.includes(id)) {
      ids.push(id);
      if (ids.length >= max) break;
    }
  }
  return ids;
}

/* ---------- API layer: queue + cache + 429 handling ----------
   Jikan limits: ~3 requests/second, 60/minute. All calls are
   serialised through a queue with a minimum gap, cached by URL
   in memory, and a 429 is retried once after a pause. */
const cache = new Map();
let queueTail = Promise.resolve();
let lastRequestAt = 0;

function apiGet(path) {
  const url = API_BASE + path;
  if (cache.has(url)) return Promise.resolve(cache.get(url));
  const run = async () => {
    if (cache.has(url)) return cache.get(url);
    const wait = Math.max(0, MIN_REQUEST_GAP - (Date.now() - lastRequestAt));
    if (wait) await sleep(wait);
    lastRequestAt = Date.now();
    let res = await fetch(url, { headers: { "Accept": "application/json" } });
    if (res.status === 429) {
      await sleep(1300);
      lastRequestAt = Date.now();
      res = await fetch(url, { headers: { "Accept": "application/json" } });
      if (res.status === 429) throw new Error("RATE_LIMIT");
    }
    if (!res.ok) throw new Error("HTTP_" + res.status);
    const json = await res.json();
    cache.set(url, json);
    return json;
  };
  const p = queueTail.then(run, run);
  queueTail = p.catch(() => {});
  return p;
}

/* ---------- Safety, length & age helpers ---------- */
function isSafe(anime) {
  if (!anime) return false;
  if (anime.rating && /^Rx/i.test(anime.rating)) return false;
  const groups = [...(anime.genres || []), ...(anime.themes || []), ...(anime.demographics || [])];
  for (const g of groups) {
    if (EXPLICIT_GENRE_IDS.includes(g.mal_id)) return false;
    if (/^(hentai|erotica)$/i.test(g.name || "")) return false;
  }
  return true;
}
function lengthMatches(anime, spec) {
  const eps = anime.episodes;
  if (spec.maxEpisodes != null) {
    return typeof eps === "number" && eps > 0 && eps <= spec.maxEpisodes;
  }
  if (spec.length === "any") return true;
  if (typeof eps !== "number" || eps <= 0) return false; // unknown length only passes "any"
  if (spec.length === "short") return eps <= 13;
  if (spec.length === "medium") return eps >= 14 && eps <= 30;
  if (spec.length === "long") return eps > 30;
  return true;
}
/* Jikan rating → plain-language age badge. Rx never reaches here. */
function ageBadge(rating) {
  if (!rating) return null;
  const code = String(rating).split(" - ")[0].trim().toUpperCase();
  switch (code) {
    case "G":     return { label: "All ages",          cls: "age-all" };
    case "PG":    return { label: "Kids (with parents)", cls: "age-kids" };
    case "PG-13": return { label: "13+",               cls: "age-teen" };
    case "R":     return { label: "17+",               cls: "age-mature" };
    case "R+":    return { label: "18+ · Adults only", cls: "age-adult" };
    default:      return null;
  }
}
function cleanSynopsis(text) {
  if (!text) return "No synopsis available yet.";
  return text.replace(/\[Written by MAL Rewrite\]/gi, "").trim();
}
function yearOf(anime) {
  if (anime.year) return anime.year;
  if (anime.aired && anime.aired.from) return new Date(anime.aired.from).getFullYear();
  return "—";
}
function posterOf(anime) {
  const img = (anime.images && anime.images.jpg) || {};
  const url = img.large_image_url || img.image_url || img.small_image_url || "";
  return /^https:\/\/cdn\.myanimelist\.net\//.test(url) ? url : "";
}
function titleOf(anime) {
  return anime.title_english || anime.title || "Untitled";
}

/* ================================================================
   PARAGRAPH UNDERSTANDING (100% client-side, no AI API)
   Turns free text — English or Roman Urdu/Hinglish — into a
   search spec: genres to include/exclude, length, era, score,
   type, and "similar to <title>".
   ================================================================ */
function sanitizeText(raw) {
  return String(raw == null ? "" : raw)
    .slice(0, MAX_TEXT_LEN)
    .replace(/<[^>]*>/g, " ")                 // strip any HTML
    .replace(/[<>"'`\\]/g, " ")              // strip stray markup chars
    .replace(/[\u0000-\u001F\u007F]/g, " ")   // control chars
    .replace(/\s+/g, " ")
    .trim();
}

/* Find every phrase occurrence as a word-index span, so negation
   can be detected from neighbouring words. */
function findPhraseSpans(words, phrases) {
  const spans = [];
  const sorted = [...phrases].sort((a, b) => b.split(" ").length - a.split(" ").length);
  const used = new Array(words.length).fill(false);
  for (const phrase of sorted) {
    const pw = phrase.split(" ");
    for (let i = 0; i + pw.length <= words.length; i++) {
      let ok = true;
      for (let j = 0; j < pw.length; j++) {
        if (words[i + j] !== pw[j] || used[i + j]) { ok = false; break; }
      }
      if (ok) {
        spans.push({ start: i, end: i + pw.length - 1, phrase });
        for (let j = 0; j < pw.length; j++) used[i + j] = true;
      }
    }
  }
  return spans;
}
/* Collect every mood/genre phrase hit, then assign each negation
   word to the single closest hit (a negation before its target —
   "no romance", "without horror" — or right after it — "romance
   nahi"). All hits sharing that span are negated together, so
   "funny without horror" negates horror only, never funny. */
function collectEntries(words) {
  const hits = [];
  for (const entry of MOOD_WORDS) {
    for (const span of findPhraseSpans(words, entry.phrases)) hits.push({ kind: "mood", entry, span, negated: false });
  }
  for (const entry of GENRE_WORDS) {
    for (const span of findPhraseSpans(words, entry.phrases)) hits.push({ kind: "genre", entry, span, negated: false });
  }
  words.forEach((w, ni) => {
    if (!NEGATION_WORDS.has(w)) return;
    let best = null, bestDist = Infinity, bestDir = -2;
    for (const hit of hits) {
      let dist = null, dir = 0;
      if (ni < hit.span.start && hit.span.start - ni <= 3) { dist = hit.span.start - ni; dir = 1; }
      else if (ni > hit.span.end && ni - hit.span.end <= 1) { dist = ni - hit.span.end; dir = -1; }
      if (dist !== null && (dist < bestDist || (dist === bestDist && dir > bestDir))) {
        best = hit; bestDist = dist; bestDir = dir;
      }
    }
    if (best) {
      for (const hit of hits) {
        if (hit.span.start <= best.span.end && best.span.start <= hit.span.end) hit.negated = true;
      }
    }
  });
  return hits;
}

const TITLE_STOPWORDS = new Set(["but", "lekin", "and", "aur", "with", "jo", "ki", "ka", "ke",
  "chahiye", "something", "kuch", "type", "style", "wala", "wali", "jesi", "jaisa", "jesa",
  "like", "the", "a", "an", "ho", "hai", "mein", "main", "please", "show", "suggest"]);

const LEADING_TRIM = new Set(["mujhe", "mujhay", "kuch", "aisa", "aisi", "koi", "i", "want",
  "need", "show", "give", "suggest", "find", "anime", "the", "a", "an"]);
function cleanTitleWords(segment) {
  let words = String(segment || "").trim().split(/\s+/).filter(Boolean);
  while (words.length && (LEADING_TRIM.has(words[0].toLowerCase()) ||
         TITLE_STOPWORDS.has(words[0].toLowerCase()))) words.shift();
  const kept = [];
  for (const w of words) {
    if (TITLE_STOPWORDS.has(w.toLowerCase())) break;
    kept.push(w);
    if (kept.length >= 5) break;
  }
  const t = kept.join(" ").trim();
  return t.length >= 2 ? t : null;
}
/* Extract "<title>" from "like X", "similar to X" or "X jesa/jaisa".
   For "like X" the title starts the capture; for "X jesa" it ends it,
   so there we keep only the last sentence segment of the capture. */
function extractSimilarTitle(text) {
  const likeM = text.match(/(?:similar to|shows like|anime like|like)\s+([a-z0-9][a-z0-9 '&.\-]{1,40})/i);
  if (likeM) {
    const t = cleanTitleWords(likeM[1].split(/[.,;]/)[0]);
    if (t) return t;
  }
  const jesaM = text.match(/([a-z0-9][a-z0-9 '&.\-]{1,60}?)\s+(?:jesa|jaisa|jaisi|jesi)\b/i);
  if (jesaM) {
    const segs = jesaM[1].split(/[.,;]/).filter(s => s.trim());
    const t = cleanTitleWords(segs[segs.length - 1]);
    if (t) return t;
  }
  return null;
}

/* Look a title up on Jikan and borrow its genres for "similar" picks. */
async function similarToSpec(title) {
  const q = encodeURIComponent(title);
  const json = await apiGet(`/anime?q=${q}&limit=5&sfw=true&order_by=members&sort=desc`);
  const candidates = (json.data || []).filter(isSafe);
  if (!candidates.length) return null;
  const base = candidates[0];
  const names = [...(base.genres || []), ...(base.themes || [])]
    .map(g => g.name)
    .filter(n => !/^(hentai|erotica)$/i.test(n));
  return {
    title: titleOf(base),
    malId: base.mal_id,
    genreIds: resolveGenreIds(names, 2),
  };
}

async function understandParagraph(rawText) {
  const clean = sanitizeText(rawText);
  const text = " " + clean.toLowerCase() + " ";
  const words = clean.toLowerCase().replace(/[^a-z0-9'\s-]/g, " ").split(/\s+/).filter(Boolean);

  const spec = emptySpec();
  spec.source = "text";
  const understood = spec.understood;

  /* --- "like X" / "X jesa" --- */
  const similarTitle = extractSimilarTitle(clean.toLowerCase());
  if (similarTitle) {
    try {
      const sim = await similarToSpec(similarTitle);
      if (sim && sim.genreIds.length) {
        spec.genreIds.push(...sim.genreIds);
        spec.excludeMalIds.push(sim.malId);
        understood.push({ text: `Similar to “${sim.title}”` });
      } else {
        understood.push({ text: `Couldn't find “${similarTitle}” — used your other words` });
      }
    } catch (e) {
      understood.push({ text: `Couldn't look up “${similarTitle}” just now` });
    }
  }

  /* --- moods & genres (with negation) --- */
  const includeNames = new Set();
  const moodHits = [];
  for (const hit of collectEntries(words)) {
    if (hit.kind === "mood") {
      const mood = MOOD_BY_KEY[hit.entry.mood];
      if (!mood) continue;
      if (hit.negated) {
        for (const n of mood.genres) {
          const id = genreId(n);
          if (id !== undefined && !spec.excludeGenreIds.includes(id)) spec.excludeGenreIds.push(id);
        }
        understood.push({ text: `No ${mood.label.toLowerCase()}`, exclude: true });
      } else if (!moodHits.includes(hit.entry.mood)) {
        moodHits.push(hit.entry.mood);
        mood.genres.forEach(n => includeNames.add(n));
        understood.push({ text: `${mood.emoji} ${mood.label}` });
      }
    } else {
      const id = genreId(hit.entry.name);
      if (id === undefined) continue;
      if (hit.negated) {
        if (!spec.excludeGenreIds.includes(id)) spec.excludeGenreIds.push(id);
        understood.push({ text: `No ${hit.entry.name}`, exclude: true });
      } else if (!includeNames.has(hit.entry.name)) {
        includeNames.add(hit.entry.name);
        understood.push({ text: hit.entry.name });
      }
    }
  }
  for (const name of includeNames) {
    const id = genreId(name);
    if (id !== undefined && !spec.genreIds.includes(id) && spec.genreIds.length < 3) {
      spec.genreIds.push(id);
    }
  }
  // an excluded genre must never also be included
  spec.genreIds = spec.genreIds.filter(id => !spec.excludeGenreIds.includes(id));

  /* --- length cues --- */
  const numEp = clean.match(/(\d{1,3})\s*(?:episodes?|eps?|episode)/i);
  if (/not too long|bohat lamba nahi|zyada lambi nahi|not very long/i.test(clean)) {
    spec.maxEpisodes = 26;
    understood.push({ text: "Not too long (≤26 eps)" });
  } else if (numEp) {
    spec.maxEpisodes = parseInt(numEp[1], 10);
    understood.push({ text: `Up to ${spec.maxEpisodes} episodes` });
  } else if (/\b(short|chhota|choti|chhoti|one season|single season|mini series)\b/i.test(clean)) {
    spec.length = "short";
    understood.push({ text: "Short series (≤13 eps)" });
  } else if (/\b(long series|lambi series|lamba|lambi|long)\b/i.test(clean)) {
    spec.length = "long";
    understood.push({ text: "Long series (30+ eps)" });
  }
  if (/\b(movie|film)\b/i.test(clean) && !/movies like/i.test(clean)) {
    spec.type = "Movie";
    understood.push({ text: "Movies only" });
  }

  /* --- era cues --- */
  const thisYear = new Date().getFullYear();
  if (/\b(old|classic|classics|retro|purana|purani|90s|80s|vintage)\b/i.test(clean)) {
    spec.endDate = "2009-12-31";
    understood.push({ text: "Classics (before 2010)" });
  } else if (/\b(new|latest|recent|naya|nayi|naye|modern|fresh)\b/i.test(clean)) {
    spec.startDate = `${thisYear - 4}-01-01`;
    understood.push({ text: `Recent (${thisYear - 4} onwards)` });
  }

  /* --- score cues --- */
  if (/\b(best|top rated|top-rated|highest rated|behtareen|behtreen|sab se acha|sab se best|masterpiece)\b/i.test(clean)) {
    spec.minScore = Math.max(spec.minScore, 8);
    understood.push({ text: "Top rated (8+)" });
  }
  spec.minScore = Math.max(spec.minScore, state.minScore);
  if (spec.length === "any" && spec.maxEpisodes == null && state.length !== "any") {
    spec.length = state.length; // honour the on-screen length control too
  }
  return spec;
}

function emptySpec() {
  return {
    source: "chips", label: "", sub: "", understood: [],
    genreIds: [], excludeGenreIds: [], excludeMalIds: [],
    minScore: 0, type: null, startDate: null, endDate: null,
    length: "any", maxEpisodes: null, fallback: false,
  };
}

/* Spec from the mood chips + on-screen controls. */
function specFromChips(mood) {
  const spec = emptySpec();
  spec.source = "chips";
  spec.label = `${mood.emoji} ${mood.label}`;
  spec.sub = `Top-rated ${mood.sub} anime, matched live from MyAnimeList.`;
  spec.genreIds = resolveGenreIds(mood.genres, 2);
  spec.length = state.length;
  spec.minScore = state.minScore;
  spec.understood = [{ text: `${mood.emoji} ${mood.label}` }];
  if (state.length !== "any") {
    spec.understood.push({ text: { short: "Short (≤13 eps)", medium: "Medium (14–30 eps)", long: "Long (30+ eps)" }[state.length] });
  }
  if (state.minScore > 0) spec.understood.push({ text: `Rated ${state.minScore}+` });
  return spec;
}

/* Spec for "Surprise me": a random mood, results shuffled. */
function specSurprise() {
  const mood = MOODS[Math.floor(Math.random() * MOODS.length)];
  const spec = specFromChips(mood);
  spec.source = "surprise";
  spec.label = `🎲 Surprise: ${mood.label}`;
  spec.shuffle = true;
  return spec;
}

/* ================================================================
   SEARCH ENGINE — chips, paragraph and surprise all land here.
   ================================================================ */
function buildQuery(spec, page) {
  const p = new URLSearchParams();
  p.set("sfw", "true");                       // Safe Mode: always
  p.set("limit", String(PAGE_SIZE));
  p.set("page", String(page));
  p.set("order_by", "score");
  p.set("sort", "desc");
  if (spec.genreIds.length) p.set("genres", spec.genreIds.join(","));
  if (spec.excludeGenreIds.length) p.set("genres_exclude", spec.excludeGenreIds.join(","));
  if (spec.minScore > 0) p.set("min_score", String(spec.minScore));
  if (spec.type) p.set("type", spec.type);
  if (spec.startDate) p.set("start_date", spec.startDate);
  if (spec.endDate) p.set("end_date", spec.endDate);
  return `/anime?${p.toString()}`;
}

function friendlyError(err) {
  if (err && err.message === "RATE_LIMIT") {
    return "The anime database is getting a lot of requests right now 😅 Give it a few seconds and tap again.";
  }
  return "Couldn't reach the anime database. Check your internet and try again in a moment.";
}

async function runSearch(spec, { append = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  setBusy(true);

  if (!append) {
    state.spec = spec;
    state.results = [];
    state.seenIds = new Set();
    state.nextPage = 1;
    state.hasNextPage = false;
    showResultsView(spec);
  }
  const statusEl = document.getElementById("results-status");
  setStatus(statusEl, "Searching thousands of anime for you…", true);

  try {
    const before = state.results.length;
    let pagesThisRun = 0;
    while (pagesThisRun < MAX_PAGES_PER_RUN) {
      const json = await apiGet(buildQuery(spec, state.nextPage));
      const pageData = (json.data || []).filter(a =>
        isSafe(a) && lengthMatches(a, spec) && !spec.excludeMalIds.includes(a.mal_id));
      const fresh = pageData.filter(a => !state.seenIds.has(a.mal_id));
      fresh.forEach(a => state.seenIds.add(a.mal_id));
      state.results.push(...fresh);
      state.hasNextPage = Boolean(json.pagination && json.pagination.has_next_page);
      state.nextPage += 1;
      pagesThisRun += 1;
      renderCards();
      if (state.results.length - before >= 10 || !state.hasNextPage) break;
    }

    if (state.results.length === 0) {
      // Graceful fallback: relax to top-rated SFW picks, keep exclusions.
      if (!spec.fallback) {
        const fb = emptySpec();
        fb.fallback = true;
        fb.source = spec.source;
        fb.label = "Top-rated picks for you";
        fb.sub = "I couldn't find an exact match for that — so here are the highest-rated, family-friendly anime of all time instead.";
        fb.excludeGenreIds = spec.excludeGenreIds;
        fb.excludeMalIds = spec.excludeMalIds;
        fb.minScore = Math.max(state.minScore, 7);
        fb.understood = [...spec.understood, { text: "Fallback: all-time top rated" }];
        state.loading = false;
        setBusy(false);
        return runSearch(fb);
      }
      setStatus(statusEl, "No anime matched that — try fewer filters or a different mood.", false, true);
    } else {
      if (spec.shuffle) { shuffleInPlace(state.results); renderCards(); }
      setStatus(statusEl, "", false);
    }
  } catch (err) {
    setStatus(statusEl, friendlyError(err), false, true);
  } finally {
    state.loading = false;
    setBusy(false);
    updateLoadMore();
  }
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

/* ---------- Rendering (DOM + textContent only) ---------- */
function showResultsView(spec) {
  document.getElementById("picker").classList.remove("active");
  document.getElementById("results").classList.add("active");
  document.getElementById("results-title").textContent = spec.label || "Your matches";
  document.getElementById("results-sub").textContent = spec.sub || "";
  const box = document.getElementById("understood");
  const chips = document.getElementById("understood-chips");
  chips.replaceChildren();
  if (spec.understood && spec.understood.length) {
    const seenChips = new Set();
    for (const u of spec.understood) {
      const key = u.text.toLowerCase();
      if (seenChips.has(key)) continue;
      seenChips.add(key);
      chips.appendChild(el("span", "u-chip" + (u.exclude ? " exclude" : ""), u.text));
    }
    box.hidden = false;
  } else {
    box.hidden = true;
  }
  document.getElementById("cards").replaceChildren();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderCards() {
  const wrap = document.getElementById("cards");
  wrap.replaceChildren();
  for (const anime of state.results) wrap.appendChild(cardElement(anime));
}

function cardElement(anime) {
  const card = el("article", "card");
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", titleOf(anime));

  const poster = el("div", "card-poster");
  const img = document.createElement("img");
  const src = posterOf(anime);
  if (src) { img.src = src; }
  img.alt = titleOf(anime) + " poster";
  img.loading = "lazy";
  poster.appendChild(img);

  if (typeof anime.score === "number") {
    poster.appendChild(el("span", "card-score", `★ ${anime.score.toFixed(2)}`));
  }
  const badge = ageBadge(anime.rating);
  if (badge) {
    const b = el("span", `age-badge card-age ${badge.cls}`, badge.label);
    poster.appendChild(b);
  }
  card.appendChild(poster);

  const body = el("div", "card-body");
  body.appendChild(el("h3", "card-title", titleOf(anime)));
  const meta = el("div", "card-meta");
  meta.appendChild(el("span", null, `📅 ${yearOf(anime)}`));
  meta.appendChild(el("span", null, anime.episodes ? `📺 ${anime.episodes} eps` : "📺 Ongoing"));
  if (anime.type) meta.appendChild(el("span", null, anime.type));
  body.appendChild(meta);
  body.appendChild(el("p", "card-syn", cleanSynopsis(anime.synopsis)));
  card.appendChild(body);

  card.addEventListener("click", () => openModal(anime));
  card.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openModal(anime); }
  });
  attachTilt(card);
  return card;
}

/* ---------- Detail modal ---------- */
const modalBackdrop = document.getElementById("modal-backdrop");
function openModal(anime) {
  document.getElementById("modal-title").textContent = titleOf(anime);
  document.getElementById("modal-title-jp").textContent = anime.title_japanese || "";
  const img = document.getElementById("modal-img");
  const src = posterOf(anime);
  if (src) img.src = src; else img.removeAttribute("src");
  img.alt = titleOf(anime) + " artwork";

  const stats = document.getElementById("modal-stats");
  stats.replaceChildren();
  const addStat = (htmlText) => stats.appendChild(el("span", "stat-chip", htmlText));
  if (typeof anime.score === "number") addStat(`★ Score: ${anime.score.toFixed(2)}`);
  addStat(anime.episodes ? `📺 ${anime.episodes} episodes` : "📺 Ongoing / TBA");
  const season = anime.season ? `${anime.season[0].toUpperCase() + anime.season.slice(1)} ` : "";
  addStat(`🗓 ${season}${yearOf(anime)}`);
  if (anime.type) addStat(`🎬 ${anime.type}`);
  if (anime.status) addStat(anime.status);
  const studio = (anime.studios || [])[0];
  if (studio && studio.name) addStat(`🏢 ${studio.name}`);
  const badge = ageBadge(anime.rating);
  if (badge) {
    const b = el("span", `age-badge ${badge.cls}`, `Age: ${badge.label}`);
    stats.appendChild(b);
  }

  const genres = document.getElementById("modal-genres");
  genres.replaceChildren();
  const allGroups = [...(anime.genres || []), ...(anime.themes || []), ...(anime.demographics || [])];
  for (const g of allGroups) genres.appendChild(el("span", "genre-chip", g.name));

  document.getElementById("modal-synopsis").textContent = cleanSynopsis(anime.synopsis);

  // Trailer: privacy-enhanced YouTube embed, built from the video ID only.
  const trailerBox = document.getElementById("modal-trailer");
  const iframe = document.getElementById("modal-iframe");
  const ytId = anime.trailer && anime.trailer.youtube_id;
  if (ytId && /^[A-Za-z0-9_-]{6,20}$/.test(ytId)) {
    iframe.src = `https://www.youtube-nocookie.com/embed/${ytId}?rel=0`;
    trailerBox.hidden = false;
  } else {
    iframe.removeAttribute("src");
    trailerBox.hidden = true;
  }

  const link = document.getElementById("modal-mal-link");
  if (anime.url && /^https:\/\/myanimelist\.net\//.test(anime.url)) {
    link.href = anime.url;
    link.hidden = false;
  } else {
    link.hidden = true;
  }

  modalBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeModal() {
  modalBackdrop.hidden = true;
  document.getElementById("modal-iframe").removeAttribute("src"); // stop playback
  document.body.style.overflow = "";
}

/* ---------- Status / busy helpers ---------- */
function setStatus(elm, msg, loading = false, isError = false) {
  elm.replaceChildren();
  elm.classList.toggle("error", isError);
  if (!msg) return;
  if (loading) {
    const s = el("span", "spinner");
    s.setAttribute("aria-hidden", "true");
    elm.appendChild(s);
  }
  elm.appendChild(document.createTextNode(msg));
}
function setBusy(busy) {
  for (const id of ["find-btn", "surprise-btn", "reshuffle-btn", "load-more-btn"]) {
    const b = document.getElementById(id);
    if (b) b.disabled = busy;
  }
}
function updateLoadMore() {
  const btn = document.getElementById("load-more-btn");
  btn.hidden = !(state.hasNextPage && state.results.length > 0);
}

/* ---------- Card tilt (desktop pointers only) ---------- */
const finePointer = window.matchMedia("(pointer: fine)").matches;
function attachTilt(card) {
  if (!finePointer) return;
  card.addEventListener("mousemove", e => {
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    card.style.transform = `perspective(800px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg) translateY(-4px)`;
  });
  card.addEventListener("mouseleave", () => { card.style.transform = ""; });
}

/* ---------- UI wiring ---------- */
function renderMoodChips() {
  const grid = document.getElementById("mood-grid");
  grid.replaceChildren();
  for (const mood of MOODS) {
    const chip = el("button", "mood-chip");
    chip.type = "button";
    chip.setAttribute("role", "radio");
    chip.setAttribute("aria-checked", "false");
    chip.dataset.key = mood.key;
    chip.appendChild(el("span", "emoji", mood.emoji));
    chip.appendChild(el("span", "label", mood.label));
    chip.appendChild(el("span", "sub", mood.sub));
    chip.addEventListener("click", () => selectMood(mood.key));
    grid.appendChild(chip);
  }
}
function selectMood(key) {
  state.mood = state.mood && state.mood.key === key ? null : MOOD_BY_KEY[key];
  document.querySelectorAll(".mood-chip").forEach(c => {
    const on = state.mood && c.dataset.key === state.mood.key;
    c.classList.toggle("selected", Boolean(on));
    c.setAttribute("aria-checked", on ? "true" : "false");
  });
}

function showPicker() {
  document.getElementById("results").classList.remove("active");
  document.getElementById("picker").classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function onFind() {
  const pickerStatus = document.getElementById("picker-status");
  const rawText = document.getElementById("mood-text").value;
  if (state.loading) return;
  setStatus(pickerStatus, "Reading your mood…", true);
  try {
    await loadGenreMap();
    if (sanitizeText(rawText).length >= 3) {
      const spec = await understandParagraph(rawText);
      spec.label = "Picked from your words";
      spec.sub = "Matched live from MyAnimeList based on what you described.";
      if (!spec.genreIds.length && !spec.type && spec.minScore <= 0 && !spec.startDate && !spec.endDate) {
        spec.fallback = false; // runSearch will relax to top-rated picks if needed
        spec.understood.push({ text: "No specific mood spotted — showing top-rated picks" });
      }
      setStatus(pickerStatus, "");
      runSearch(spec);
    } else if (state.mood) {
      setStatus(pickerStatus, "");
      runSearch(specFromChips(state.mood));
    } else {
      setStatus(pickerStatus, "Pick a mood above — or describe what you feel like watching in your own words. 🎭", false, true);
    }
  } catch (err) {
    setStatus(pickerStatus, friendlyError(err), false, true);
  }
}

function initControls() {
  document.getElementById("length-control").addEventListener("click", e => {
    const btn = e.target.closest(".seg");
    if (!btn) return;
    state.length = btn.dataset.length;
    document.querySelectorAll("#length-control .seg").forEach(s =>
      s.classList.toggle("active", s === btn));
  });

  const range = document.getElementById("score-range");
  const scoreVal = document.getElementById("score-value");
  range.addEventListener("input", () => {
    state.minScore = parseFloat(range.value);
    scoreVal.textContent = state.minScore > 0 ? `${state.minScore}+ / 10` : "Any score";
  });

  const text = document.getElementById("mood-text");
  const count = document.getElementById("char-count");
  text.addEventListener("input", () => {
    count.textContent = `${text.value.length} / ${MAX_TEXT_LEN}`;
  });

  document.getElementById("find-btn").addEventListener("click", onFind);
  document.getElementById("surprise-btn").addEventListener("click", async () => {
    if (state.loading) return;
    await loadGenreMap();
    runSearch(specSurprise());
  });
  document.getElementById("new-mood-btn").addEventListener("click", showPicker);
  document.getElementById("logo-home").addEventListener("click", e => {
    e.preventDefault();
    showPicker();
  });
  document.getElementById("reshuffle-btn").addEventListener("click", () => {
    if (state.results.length > 1) {
      shuffleInPlace(state.results);
      renderCards();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  document.getElementById("load-more-btn").addEventListener("click", () => {
    if (state.spec && !state.loading) runSearch(state.spec, { append: true });
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  modalBackdrop.addEventListener("click", e => {
    if (e.target === modalBackdrop) closeModal();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !modalBackdrop.hidden) closeModal();
  });
}

/* ---------- Background particles ---------- */
function initParticles() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = document.getElementById("particles");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const COLORS = ["255,77,141", "139,92,246", "34,211,238", "255,209,102"];
  let w, h, dots = [];
  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    const n = Math.min(70, Math.floor(w * h / 26000));
    dots = Array.from({ length: n }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: Math.random() * 1.8 + 0.4,
      s: Math.random() * 0.35 + 0.08,
      drift: Math.random() * 0.4 - 0.2,
      c: COLORS[Math.floor(Math.random() * COLORS.length)],
      a: Math.random() * 0.5 + 0.2,
    }));
  }
  function tick() {
    ctx.clearRect(0, 0, w, h);
    for (const d of dots) {
      d.y -= d.s;
      d.x += d.drift;
      if (d.y < -4) { d.y = h + 4; d.x = Math.random() * w; }
      if (d.x < -4) d.x = w + 4; else if (d.x > w + 4) d.x = -4;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${d.c},${d.a})`;
      ctx.fill();
    }
    requestAnimationFrame(tick);
  }
  resize();
  window.addEventListener("resize", resize);
  tick();
}

/* ---------- Custom cursor glow ---------- */
function initCursorGlow() {
  if (!finePointer) return;
  const glow = document.getElementById("cursor-glow");
  let tx = -400, ty = -400, x = -400, y = -400;
  document.addEventListener("mousemove", e => {
    tx = e.clientX; ty = e.clientY;
    document.body.classList.add("cursor-on");
  });
  (function follow() {
    x += (tx - x) * 0.12;
    y += (ty - y) * 0.12;
    glow.style.transform = `translate(${x - 170}px, ${y - 170}px)`;
    requestAnimationFrame(follow);
  })();
}

/* ---------- Init ---------- */
renderMoodChips();
initControls();
initParticles();
initCursorGlow();
loadGenreMap(); // warm up the genre list in the background (queued + cached)
