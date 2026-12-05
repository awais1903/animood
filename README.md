# AniMood 🎭 — Find anime that fits your mood

A mood-based anime finder for a young audience. Pick a mood chip, or describe
what you feel like watching in a whole paragraph (English **or** Roman
Urdu/Hinglish) — AniMood understands it in the browser and recommends anime
live from MyAnimeList data.

**Live data, zero maintenance:** all anime data comes live from the free
[Jikan API](https://jikan.moe) (MyAnimeList data, no API key). Nothing is
stored in this repo — new anime, new ratings and new seasons appear
automatically. AniMood does **not** host, store or stream any anime.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole app (semantic HTML, SEO + Open Graph tags, CSP) |
| `style.css` | Dark anime aesthetic, animations, cursor glow, responsive |
| `app.js` | Mood engine, paragraph understanding, Jikan API client, UI |
| `robots.txt` | Lets search engines crawl everything, points to the sitemap |
| `sitemap.xml` | Homepage entry — update the URL after deploying (see below) |

No build step, no frameworks, no npm. Vanilla HTML/CSS/JS only.

## Features

- **Mood chips** — 😢 cry, 🤯 blow my mind, 😂 laugh, ⚡ adrenaline, 🍵 cozy,
  🌑 dark & serious, 💘 romance, 👻 scary
- **Paragraph search** — write freely, e.g.
  *"Mujhe kuch aisa chahiye jo rula de, lekin romance na ho… Naruto jesa kuch,
  short series, best rated."* The site extracts moods, genres, vibes
  (school life, vampires, robots, space…), length cues (*chhota*, "12 episodes",
  "not too long"), era cues (classic → pre-2010, latest → recent years),
  score cues ("best/top rated" → 8+), **negations** ("no romance",
  "horror nahi" → excluded), and **"like X" / "X jesa"** similarity
  (looks the title up and recommends similar anime). A small
  **"🧠 I understood: …"** summary shows what was extracted.
- **Controls** — series length (≤13 / 14–30 / 30+), minimum rating slider
- **Cards + detail modal** — poster, score, episodes, year, synopsis, studio,
  season, genres, official trailer (privacy-enhanced YouTube embed) and a
  "More info / where to watch" link to MyAnimeList
- **Age badges everywhere** — Jikan's rating in plain language:
  G → *All ages*, PG → *Kids (with parents)*, PG-13 → *13+*, R → *17+*,
  R+ → *18+ · Adults only*
- **Surprise me** shuffle, **Load more**, smooth animations, animated
  gradient/particle background, custom cursor glow (desktop), card tilt,
  fully responsive & mobile-first

## Safe Mode (always ON — cannot be turned off)

- Every API request uses Jikan's `sfw=true` filter
- Results are filtered **again** in the browser: anything rated `Rx`, or
  tagged Hentai/Erotica, is dropped before it can render
- There is deliberately no setting to disable this

## Security checklist ✅

AniMood is a static site — the strongest security feature is that there is
almost nothing to attack:

- [x] **No backend, no database, no user accounts** — nothing to breach
- [x] **No stored personal data** — searches are never saved or sent anywhere
      except the public Jikan API; by design there is nothing to steal
- [x] **HTTPS only** — the only network calls go to `https://api.jikan.moe`,
      `https://cdn.myanimelist.net` (posters) and YouTube embeds
- [x] **No API keys or secrets** anywhere in the code (Jikan needs none)
- [x] **XSS-safe rendering** — all API-supplied text is inserted with
      `textContent` / DOM APIs, never raw `innerHTML`; a strict `escapeHtml()`
      helper is included; poster URLs are validated against the MyAnimeList
      CDN host, MyAnimeList links against `myanimelist.net`, and trailer IDs
      against a strict YouTube-ID pattern before use
- [x] **Content-Security-Policy** meta tag — only `self`, `api.jikan.moe`,
      `cdn.myanimelist.net`, `www.youtube-nocookie.com` (embeds) and Google
      Fonts are allowed; `object-src 'none'`, `base-uri 'self'`
- [x] **Safe external links** — `target="_blank"` always paired with
      `rel="noopener noreferrer"`
- [x] **Privacy-enhanced trailers** — `youtube-nocookie.com` embeds inside a
      sandboxed iframe with `referrerpolicy="no-referrer"`
- [x] **Input sanitisation** — the paragraph box is capped at 500 characters
      and HTML/control characters are stripped before processing
- [x] **No `eval`, no inline event handlers, no inline scripts**
- [x] **Rate-limit friendly** — requests are queued (≥400 ms apart), cached
      in memory, and HTTP 429 is handled with backoff + a friendly message

## Deploy to Netlify (free)

**Option A — drag & drop (easiest)**
1. Go to [app.netlify.com](https://app.netlify.com) → **Sites** → drag this
   whole `animood` folder onto the page.
2. Netlify gives you a free subdomain like `animood-xyz.netlify.app`. Done.

**Option B — GitHub**
1. Push this folder to a GitHub repo.
2. Netlify → **Add new site → Import an existing project** → pick the repo.
3. Build command: *(leave empty)* · Publish directory: `/` (or the folder
   itself if the repo root is this folder). Deploy.

**After deploying**
1. Replace `YOUR-SITE.netlify.app` in `index.html` (Open Graph tags) and in
   `sitemap.xml` with your real Netlify URL (or your custom domain).
2. Optional: add an `og-image.png` (1200×630) to the folder for nice link
   previews when the site is shared on Instagram/WhatsApp.
3. Submit the site + `sitemap.xml` in Google Search Console.

It also works by simply opening `index.html` in a browser (internet needed
for the API, fonts and posters).

## How the mood → genre mapping works

Moods map to MyAnimeList genre/theme names, which are resolved to Jikan IDs
**at runtime** from Jikan's live `/genres/anime` list (with hardcoded
fallbacks for the 15 core genres), so the mapping never goes stale:

| Mood | Genres used |
|---|---|
| 😢 I want to cry | Drama, Slice of Life |
| 🤯 Blow my mind | Psychological, Suspense (Mystery) |
| 😂 Make me laugh | Comedy, Parody |
| ⚡ Pure adrenaline | Action, Adventure |
| 🍵 Cozy & healing | Slice of Life, Fantasy |
| 🌑 Dark & serious | Psychological, Suspense (Drama) |
| 💘 Romance | Romance, School |
| 👻 Scary | Horror, Supernatural |

Queries are sorted by score (best first), filtered to SFW, then filtered
again in the browser for length, safety and duplicates.

## Credits

Data & posters: [MyAnimeList](https://myanimelist.net) via the
[Jikan API](https://jikan.moe). Trailers belong to their respective owners
and are embedded from official YouTube uploads. AniMood is a fan project and
is not affiliated with MyAnimeList or Jikan.
