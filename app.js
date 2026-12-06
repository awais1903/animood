/* ============================================================
   AniMood — mood-based anime finder
   Data: Jikan API v4 (MyAnimeList data) — free, no key needed,
   with a fully offline built-in catalogue as fallback.
   No accounts and no API keys or secrets anywhere. The only
   server storage is the optional website-rating box: an
   anonymous visitor id plus whatever name/comment a visitor
   chooses to leave with their stars (see the ratings section).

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
const LIVE_TIMEOUT_MS = 4000;    // hard cap per request in the local-first live path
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
  { key: "happy",      emoji: "😊", label: "Happy vibes",     sub: "feel-good & uplifting",
    genres: ["Comedy", "Slice of Life"] },
  { key: "motivated",  emoji: "🔥", label: "Get me motivated", sub: "hype & never give up",
    genres: ["Sports", "Action"] },
  { key: "nostalgic",  emoji: "📼", label: "Nostalgic classics", sub: "90s & 2000s throwbacks",
    genres: ["Action", "Adventure"], endDate: "2009-12-31" },
  { key: "comfort",    emoji: "🧸", label: "Comfort watch",   sub: "healing for heavy hearts",
    genres: ["Slice of Life", "Drama"] },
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
  { mood: "happy", phrases: ["feel good", "feel-good", "uplifting", "cheer me up", "cheer up",
    "cheerful", "joyful", "happy", "happiness", "positive vibes", "good vibes", "mood acha",
    "mood acha karna", "dil khush", "khush", "khushi", "khushgawar", "masti"] },
  { mood: "motivated", phrases: ["motivation chahiye", "motivate me", "get me motivated",
    "motivated", "motivation", "motivational", "inspire me", "inspirational", "inspiration",
    "never give up", "give up nahi", "perseverance", "determination", "hustle", "grind",
    "hosla", "hosla chahiye", "mehnat", "kaamyaabi", "kamyaabi", "success", "underdog",
    "training arc", "work hard", "jeetna hai"] },
  { mood: "nostalgic", phrases: ["purani yaadein", "bachpan ki yaadein", "bachpan ki yaad",
    "nostalgic", "nostalgia", "throwback", "childhood", "bachpan", "yaadein", "old memories",
    "90s anime", "2000s anime", "retro vibes", "classic anime", "old school"] },
  { mood: "comfort", phrases: ["comfort watch", "comforting", "comfort show", "feeling alone",
    "akelapan", "akela", "akele", "lonely", "loneliness", "tanhai", "tanha", "soothing",
    "gentle", "dil halka", "mann halka", "heavy heart", "healing vibes", "warm hug"] },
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

/* ================================================================
   BUILT-IN FALLBACK CATALOGUE
   A hand-picked local dataset used ONLY when the Jikan API
   cannot be reached (down, timeout, rate-limited). Entries are
   shaped like Jikan objects so the normal rendering, length,
   score and safety logic works unchanged. Entries carry no
   image URLs of their own (nothing fabricated): when the bulk
   catalogue (catalogue.js) is loaded, its ANIMOOD_POSTERS map
   attaches a real CDN poster URL to every hand-written title
   that has a twin in the dataset. Titles without a poster — and
   posters that fail to load — render a CSS-gradient poster with
   the title initial instead, and the detail modal simply omits
   trailer / studio / MAL-link fields.
   mal_id values are synthetic negatives so they can never clash
   with real MyAnimeList IDs. All titles are SFW — Safe Mode rules
   apply to this list exactly as to live data.
   ================================================================ */
const fb = (title, genres, score, episodes, year, rating, type, synopsis) => ({
  _fb: true, title, title_english: title, score, episodes, year, rating, type,
  synopsis, genres: genres.map(name => ({ name })),
});
const FALLBACK_ANIME = [
  fb("Naruto", ["Action", "Adventure"], 8.0, 220, 2002, "PG-13", "TV",
    "A loud, lonely orphan ninja trains relentlessly to earn his village's respect and one day lead it as Hokage."),
  fb("Attack on Titan", ["Action", "Drama", "Suspense"], 8.6, 89, 2013, "R", "TV",
    "Humanity cowers behind giant walls from man-eating Titans — until one attack shatters the peace and a boy swears revenge."),
  fb("Death Note", ["Psychological", "Suspense", "Supernatural"], 8.6, 37, 2006, "R", "TV",
    "A brilliant student finds a notebook that kills anyone whose name is written in it, and a genius detective sets out to catch him."),
  fb("Fullmetal Alchemist: Brotherhood", ["Action", "Adventure", "Drama"], 9.1, 64, 2009, "R", "TV",
    "Two brothers who paid a terrible price for a forbidden ritual search for the Philosopher's Stone to make themselves whole again."),
  fb("Demon Slayer: Kimetsu no Yaiba", ["Action", "Fantasy", "Supernatural"], 8.5, 63, 2019, "R", "TV",
    "After demons slaughter his family and curse his sister, a kind-hearted boy joins the Demon Slayer Corps to hunt them and find a cure."),
  fb("Jujutsu Kaisen", ["Action", "Supernatural", "School"], 8.6, 47, 2020, "R", "TV",
    "A student swallows a cursed finger to save his friends and ends up sharing his body with the King of Curses himself."),
  fb("Spy x Family", ["Action", "Comedy", "Slice of Life"], 8.5, 37, 2022, "PG-13", "TV",
    "A spy, an assassin and a telepath child fake a family for a mission — and slowly, secretly, become a real one."),
  fb("Your Name", ["Romance", "Drama", "Supernatural"], 8.9, 1, 2016, "PG-13", "Movie",
    "A Tokyo boy and a small-town girl keep waking up in each other's bodies, racing against time and fate to finally meet."),
  fb("Spirited Away", ["Adventure", "Fantasy", "Supernatural"], 8.8, 1, 2001, "PG", "Movie",
    "A girl stumbles into a bathhouse for spirits and must work there to free her parents, who have been turned into pigs."),
  fb("One Piece", ["Action", "Adventure", "Comedy", "Fantasy"], 8.7, null, 1999, "PG-13", "TV",
    "A rubber-bodied pirate captain and his loyal crew sail the Grand Line chasing the legendary One Piece treasure."),
  fb("Bleach", ["Action", "Adventure", "Supernatural"], 8.2, 366, 2004, "PG-13", "TV",
    "A teenager who can see ghosts becomes a Soul Reaper and defends the living and the dead from corrupted spirits."),
  fb("Hunter x Hunter (2011)", ["Action", "Adventure", "Fantasy"], 9.0, 148, 2011, "PG-13", "TV",
    "A boy takes the deadly Hunter Exam to find his father, making friends — and meeting men and monsters far darker than expected."),
  fb("Vinland Saga", ["Action", "Adventure", "Drama", "Historical"], 8.8, 48, 2019, "R", "TV",
    "A young Viking raised on revenge slowly learns the true cost of violence on a brutal road toward redemption."),
  fb("Berserk (1997)", ["Action", "Drama", "Horror", "Supernatural"], 8.7, 25, 1997, "R+", "TV",
    "A lone swordsman joins a mercenary band whose charismatic leader's ambition drags them all toward a horrifying fate."),
  fb("Made in Abyss", ["Adventure", "Drama", "Fantasy", "Mystery"], 8.7, 25, 2017, "R", "TV",
    "An orphan girl and a robot boy descend into a beautiful, merciless chasm from which no one returns unchanged."),
  fb("Steins;Gate", ["Sci-Fi", "Psychological", "Suspense", "Drama"], 9.1, 24, 2011, "PG-13", "TV",
    "A self-proclaimed mad scientist accidentally invents time travel by text message — and every attempt to fix the past makes things worse."),
  fb("Cowboy Bebop", ["Action", "Adventure", "Sci-Fi", "Drama"], 8.9, 26, 1998, "R", "TV",
    "Bounty hunters drift through space chasing criminals while running from pasts that refuse to let them go."),
  fb("Mob Psycho 100", ["Action", "Comedy", "Supernatural"], 8.7, 37, 2016, "PG-13", "TV",
    "The world's strongest psychic is a shy schoolboy who just wants to be normal — until his emotions hit 100%."),
  fb("One Punch Man", ["Action", "Comedy", "Parody"], 8.5, 24, 2015, "R", "TV",
    "A hero so strong he ends every fight in a single punch is bored out of his mind and hunting for a worthy opponent."),
  fb("Kaguya-sama: Love Is War", ["Comedy", "Romance", "School"], 8.6, 37, 2019, "PG-13", "TV",
    "Two proud student-council geniuses are in love but refuse to confess first, turning romance into all-out psychological warfare."),
  fb("Frieren: Beyond Journey's End", ["Adventure", "Drama", "Fantasy"], 9.3, 28, 2023, "PG-13", "TV",
    "An elf mage who will far outlive her hero party retraces their old journey, finally learning what their short lives together meant."),
  fb("Chainsaw Man", ["Action", "Horror", "Supernatural"], 8.5, 12, 2022, "R", "TV",
    "A broke devil hunter merges with his chainsaw-dog devil and joins a public safety squad for food, shelter and a shot at a normal life."),
  fb("Tokyo Ghoul", ["Action", "Horror", "Psychological", "Supernatural"], 7.8, 12, 2014, "R", "TV",
    "A shy student becomes half-ghoul after a deadly date and is pulled into a hidden war between humans and flesh-eating ghouls."),
  fb("Parasyte: The Maxim", ["Action", "Horror", "Psychological", "Sci-Fi"], 8.3, 24, 2014, "R", "TV",
    "Alien parasites are quietly taking over human bodies — except one that got stuck in a teenager's right hand instead of his brain."),
  fb("Monster", ["Drama", "Mystery", "Psychological", "Suspense"], 8.7, 74, 2004, "R+", "TV",
    "A surgeon saves a boy's life instead of a powerful man's — and years later learns the boy grew up to be a remorseless killer."),
  fb("Code Geass", ["Action", "Drama", "Mecha", "Sci-Fi"], 8.7, 50, 2006, "R", "TV",
    "An exiled prince gains the power to command anyone once, and wages a masked rebellion against the empire that destroyed his family."),
  fb("Gurren Lagann", ["Action", "Adventure", "Comedy", "Mecha"], 8.6, 27, 2007, "PG-13", "TV",
    "Two underground villagers steal a tiny mech and drill their way to the surface — then keep going, all the way to the stars."),
  fb("Haikyuu!!", ["Sports", "Comedy", "Drama", "School"], 8.7, 85, 2014, "PG-13", "TV",
    "A short, hyper-determined spiker and a genius setter set out to turn a fallen volleyball team into national contenders."),
  fb("Kuroko's Basketball", ["Sports", "Comedy", "School"], 8.2, 75, 2012, "PG-13", "TV",
    "A nearly invisible playmaker and a fiery ace take on the five prodigies of the legendary Generation of Miracles."),
  fb("Slam Dunk", ["Sports", "Comedy", "Drama", "School"], 8.5, 101, 1993, "PG-13", "TV",
    "A delinquent joins the basketball team just to impress a girl — and slowly falls in love with the game itself."),
  fb("Fruits Basket (2019)", ["Drama", "Romance", "Slice of Life", "Supernatural"], 8.6, 63, 2019, "PG-13", "TV",
    "A kind orphan is taken in by a family cursed to turn into zodiac animals when hugged, and begins healing their broken hearts."),
  fb("Toradora!", ["Comedy", "Drama", "Romance", "School", "Slice of Life"], 8.1, 25, 2008, "PG-13", "TV",
    "A scary-faced softie and a pocket-sized terror team up to help each other confess to their crushes — and fall for each other instead."),
  fb("Violet Evergarden", ["Drama", "Fantasy", "Slice of Life"], 8.7, 13, 2018, "PG-13", "TV",
    "A former child soldier becomes a letter-writer, helping others put feelings into words while learning what 'I love you' means."),
  fb("A Silent Voice", ["Drama", "Romance", "School"], 8.9, 1, 2016, "PG-13", "Movie",
    "A boy who once bullied a deaf classmate grows up crushed by guilt and seeks her out to make amends."),
  fb("Weathering With You", ["Drama", "Fantasy", "Romance"], 8.3, 1, 2019, "PG-13", "Movie",
    "A runaway teen in endlessly rainy Tokyo meets a girl who can pray the sun back out — at a price neither of them understands."),
  fb("Erased", ["Mystery", "Psychological", "Supernatural", "Suspense"], 8.5, 12, 2016, "R", "TV",
    "A failed manga artist is thrown 18 years back into his childhood body to stop a kidnapping — and save his murdered mother."),
  fb("Re:Zero - Starting Life in Another World", ["Drama", "Fantasy", "Psychological", "Suspense"], 8.2, 50, 2016, "R", "TV",
    "A shut-in wakes in a fantasy world where every death rewinds time to a checkpoint — and he remembers every single death."),
  fb("Mushoku Tensei: Jobless Reincarnation", ["Adventure", "Drama", "Fantasy"], 8.6, 23, 2021, "R", "TV",
    "A jobless shut-in dies and is reborn in a world of swords and magic with his memories intact, determined to live without regrets this time."),
  fb("Solo Leveling", ["Action", "Adventure", "Fantasy"], 8.3, 25, 2024, "R", "TV",
    "The weakest hunter alive survives a deadly hidden dungeon and gains a mysterious system that lets him level up without limit."),
  fb("Dandadan", ["Action", "Comedy", "Romance", "Supernatural"], 8.5, 12, 2024, "PG-13", "TV",
    "An occult-obsessed boy and a ghost-believing girl dare each other into haunted spots and alien encounters — and total chaos follows."),
  fb("Gintama", ["Action", "Comedy", "Parody", "Sci-Fi"], 8.9, 201, 2006, "PG-13", "TV",
    "In an Edo ruled by aliens, a lazy samurai runs an odd-jobs shop — equal parts absurd comedy and genuinely heartbreaking arcs."),
  fb("Black Clover", ["Action", "Adventure", "Comedy", "Fantasy"], 8.1, 170, 2017, "PG-13", "TV",
    "A boy born with no magic in a world where magic is everything trains, screams and refuses to ever give up on becoming Wizard King."),
  fb("Fairy Tail", ["Action", "Adventure", "Comedy", "Fantasy"], 7.6, 328, 2009, "PG-13", "TV",
    "A fire dragon-slayer and a celestial wizard join a rowdy guild where every job turns into a friendship-powered brawl."),
  fb("Dr. Stone", ["Adventure", "Comedy", "Sci-Fi"], 8.3, 57, 2019, "PG-13", "TV",
    "Thousands of years after humanity turns to stone, a science genius wakes up and vows to rebuild civilisation from scratch."),
  fb("The Promised Neverland", ["Horror", "Mystery", "Psychological", "Suspense"], 8.5, 12, 2019, "R", "TV",
    "Three brilliant orphans discover their idyllic home is actually a farm — and they are the livestock. Their escape plan begins."),
  fb("Psycho-Pass", ["Action", "Psychological", "Sci-Fi", "Suspense"], 8.3, 22, 2012, "R", "TV",
    "In a future where a system judges every mind's crime potential, a rookie inspector and a so-called latent criminal hunt real monsters."),
  fb("Banana Fish", ["Action", "Drama", "Suspense"], 8.5, 24, 2018, "R", "TV",
    "A New York gang leader and a gentle Japanese photographer unravel the conspiracy behind a drug that drove his brother mad."),
  fb("Given", ["Drama", "Music", "Romance", "Slice of Life"], 8.2, 11, 2019, "PG-13", "TV",
    "A guitarist who lost his spark for music meets a quiet boy with a broken guitar — and a voice that brings it all back."),
  fb("Horimiya", ["Comedy", "Romance", "School", "Slice of Life"], 8.2, 13, 2021, "PG-13", "TV",
    "A popular girl and a gloomy boy discover each other's secret sides outside school and fall quietly, sweetly in love."),
  fb("Komi Can't Communicate", ["Comedy", "Romance", "School", "Slice of Life"], 8.2, 24, 2021, "PG-13", "TV",
    "The school's goddess has crippling social anxiety; a classmate who reads her like a book vows to help her make 100 friends."),
  fb("Bocchi the Rock!", ["Comedy", "Music", "Slice of Life"], 8.8, 12, 2022, "PG-13", "TV",
    "A painfully shy guitarist who only ever played alone online gets dragged into a real band — and real friendships."),
  fb("A Place Further Than the Universe", ["Adventure", "Comedy", "Drama", "Slice of Life"], 8.5, 13, 2018, "PG-13", "TV",
    "Four girls with almost nothing in common chase an impossible dream: a journey to Antarctica, and a youth they refuse to waste."),
  fb("Clannad: After Story", ["Drama", "Romance", "Slice of Life", "Supernatural"], 8.9, 24, 2008, "PG-13", "TV",
    "A delinquent and a gentle girl build a life and a family together — a story about love, loss and what it really means to grow up."),
  fb("Your Lie in April", ["Drama", "Music", "Romance", "School"], 8.6, 22, 2014, "PG-13", "TV",
    "A piano prodigy who can no longer hear his own playing meets a free-spirited violinist who drags him back to the stage — and into the light."),
  fb("Assassination Classroom", ["Action", "Comedy", "School"], 8.0, 47, 2015, "PG-13", "TV",
    "A smiley octopus who blew up the moon gives his failing class one year to kill him before he does the same to Earth."),
  fb("The Disastrous Life of Saiki K.", ["Comedy", "School", "Supernatural"], 8.4, 120, 2016, "PG-13", "TV",
    "An all-powerful psychic's only dream is a quiet, average life — which his ridiculous classmates make utterly impossible."),
  fb("Nichijou: My Ordinary Life", ["Comedy", "School", "Slice of Life"], 8.5, 26, 2011, "PG-13", "TV",
    "Everyday school life turned up to eleven: a robot schoolgirl, a talking cat and the most dramatic ordinary days ever animated."),
  fb("Another", ["Horror", "Mystery", "Supernatural", "Suspense"], 7.5, 12, 2012, "R", "TV",
    "A transfer student finds his class trapped in a decades-old curse that kills students one by one — and one classmate who shouldn't exist."),
  fb("Higurashi: When They Cry", ["Horror", "Mystery", "Psychological", "Supernatural", "Suspense"], 7.9, 26, 2006, "R", "TV",
    "A boy moves to a quiet village where the same festival night keeps ending in murder — and time itself seems to be looping."),
  fb("Shiki", ["Drama", "Horror", "Mystery", "Supernatural"], 7.7, 22, 2010, "R", "TV",
    "In a remote village the dead are coming back thirsty, and the line between monster and human slowly rots away."),
  fb("Barakamon", ["Comedy", "Slice of Life"], 8.4, 12, 2014, "PG-13", "TV",
    "A calligrapher exiled to a rural island for punching a critic is healed by sunshine, sea air and one unstoppable little girl."),
  fb("Laid-Back Camp", ["Comedy", "Slice of Life"], 8.3, 12, 2018, "PG-13", "TV",
    "Tents, hot springs and Mount Fuji in winter: the coziest possible argument for the simple joy of camping."),
  fb("Mushishi", ["Adventure", "Drama", "Fantasy", "Slice of Life", "Supernatural"], 8.7, 26, 2005, "PG-13", "TV",
    "A wandering healer crosses a misty old Japan treating people afflicted by mushi — ancient life forms somewhere between spirit and nature."),
  fb("86 Eighty-Six", ["Action", "Drama", "Military", "Sci-Fi"], 8.7, 23, 2021, "R", "TV",
    "A republic boasts its war is fought by unmanned drones — secretly piloted by persecuted children it refuses to call human."),
  fb("To Your Eternity", ["Adventure", "Drama", "Fantasy", "Supernatural"], 8.4, 20, 2021, "PG-13", "TV",
    "An immortal orb learns what it means to be human by living — and losing — the lives of everyone it meets."),
  fb("Ranking of Kings", ["Action", "Adventure", "Fantasy"], 8.5, 23, 2021, "PG-13", "TV",
    "A deaf, powerless little prince everyone laughs at sets out to become a great king, armed with kindness and one loyal shadow."),
  fb("Odd Taxi", ["Drama", "Mystery", "Psychological"], 8.7, 13, 2021, "PG-13", "TV",
    "A walrus taxi driver overhears his animal passengers' secrets, and every small story clicks into one dangerous puzzle."),
  fb("Summer Time Rendering", ["Mystery", "Supernatural", "Suspense"], 8.5, 25, 2022, "R", "TV",
    "A young man returns to his island hometown for a funeral and is pulled into a looping battle against shadow doubles of the people he loves."),
  fb("Classroom of the Elite", ["Drama", "Psychological", "School"], 7.8, 12, 2017, "PG-13", "TV",
    "In an elite school where everything is earned by merit, an unreadable student hides his true ability while quietly outplaying everyone."),
  fb("The Apothecary Diaries", ["Drama", "Historical", "Mystery"], 8.9, 24, 2023, "PG-13", "TV",
    "A poison-obsessed apothecary girl sold into the imperial palace keeps solving its deadliest mysteries, one small clue at a time."),
  fb("Naruto: Shippuden", ["Action", "Adventure"], 8.3, 500, 2007, "PG-13", "TV",
    "Naruto returns to the village after years of training, just as the Akatsuki begin hunting the tailed beasts — and everyone he loves."),
  fb("Dragon Ball Z", ["Action", "Adventure", "Comedy"], 8.2, 291, 1989, "PG-13", "TV",
    "Goku and his friends defend Earth from ever-stronger invaders, from Saiyan warriors to the tyrant Frieza and the android Cell."),
  fb("Dragon Ball", ["Action", "Adventure", "Comedy", "Fantasy"], 8.0, 153, 1986, "PG-13", "TV",
    "A wild boy with a tail journeys with Bulma to gather the seven Dragon Balls, making friends and rivals along the way."),
  fb("Dragon Ball Super", ["Action", "Adventure", "Comedy"], 7.4, 131, 2015, "PG-13", "TV",
    "After Majin Buu's defeat, Goku faces gods of destruction, alternate universes and a tournament where entire worlds are erased."),
  fb("Yu Yu Hakusho", ["Action", "Adventure", "Supernatural"], 8.5, 112, 1992, "PG-13", "TV",
    "A delinquent who dies saving a child is brought back as a Spirit Detective, solving cases and fighting demons in brutal tournaments."),
  fb("Rurouni Kenshin", ["Action", "Adventure", "Historical", "Romance"], 8.4, 94, 1996, "PG-13", "TV",
    "A former assassin who has sworn never to kill again wanders Meiji-era Japan, protecting the weak with a reverse-blade sword."),
  fb("Inuyasha", ["Action", "Adventure", "Fantasy", "Romance", "Supernatural"], 7.9, 167, 2000, "PG-13", "TV",
    "A schoolgirl falls through a well into feudal Japan and frees a half-demon; together they hunt the shards of a shattered sacred jewel."),
  fb("My Hero Academia", ["Action", "School", "Supernatural"], 8.1, 159, 2016, "PG-13", "TV",
    "In a world where most people have superpowers, a powerless boy inherits the strongest hero's ability and trains to become a symbol of peace."),
  fb("Soul Eater", ["Action", "Adventure", "Comedy", "Fantasy", "Supernatural"], 7.9, 51, 2008, "PG-13", "TV",
    "Students at Death's own academy pair up as weapons and wielders, hunting evil souls to forge a death scythe."),
  fb("Noragami", ["Action", "Adventure", "Fantasy", "Supernatural"], 7.9, 25, 2014, "PG-13", "TV",
    "A broke minor god who takes any job for five yen crosses paths with a girl whose soul keeps slipping out of her body."),
  fb("The Seven Deadly Sins", ["Action", "Adventure", "Fantasy", "Supernatural"], 7.7, 96, 2014, "PG-13", "TV",
    "A princess seeks out a legendary band of knights — each named for a deadly sin — to save her kingdom from corrupt Holy Knights."),
  fb("Fire Force", ["Action", "Fantasy", "Supernatural"], 7.7, 48, 2019, "PG-13", "TV",
    "In a world where people spontaneously burst into flame, a young man with ignited feet joins a fire brigade that fights fire with fire."),
  fb("Katekyo Hitman Reborn!", ["Action", "Comedy", "School", "Supernatural"], 8.1, 203, 2006, "PG-13", "TV",
    "A hopeless middle-schooler learns he is heir to a mafia family — and his home tutor is a baby hitman with a gun."),
  fb("D.Gray-man", ["Action", "Adventure", "Horror", "Supernatural"], 7.9, 103, 2006, "PG-13", "TV",
    "A cursed boy joins an order of exorcists battling the Millennium Earl and his Akuma, weapons made from grieving souls."),
  fb("Samurai Champloo", ["Action", "Adventure", "Comedy", "Historical"], 8.5, 26, 2004, "R", "TV",
    "A waitress recruits two wildly different swordsmen — a breakdancing rogue and a stoic ronin — to find a samurai who smells of sunflowers."),
  fb("Trigun", ["Action", "Adventure", "Sci-Fi"], 8.2, 26, 1998, "PG-13", "TV",
    "On a desert planet, the most wanted man alive is a goofy pacifist with a sixty-billion-dollar bounty and a mysterious past."),
  fb("Black Lagoon", ["Action", "Suspense"], 8.0, 24, 2006, "R", "TV",
    "A Japanese salaryman kidnapped by modern-day pirates ditches his old life to join them in the lawless port of Roanapur."),
  fb("Baccano!", ["Action", "Comedy", "Mystery", "Supernatural"], 8.4, 13, 2007, "R", "TV",
    "Immortal alchemists, mafiosi and a pair of cheerful thieves collide aboard a 1930s train in a story told delightfully out of order."),
  fb("Durarara!!", ["Action", "Mystery", "Supernatural", "Suspense"], 8.0, 60, 2010, "R", "TV",
    "In Ikebukuro, a headless rider, a superhuman bartender and scheming students tangle in one sprawling urban web of secrets."),
  fb("Akame ga Kill!", ["Action", "Adventure", "Drama", "Fantasy"], 7.5, 24, 2014, "R", "TV",
    "A country boy joins a team of assassins fighting a rotten empire — where no one, hero or villain, is safe from death."),
  fb("Kill la Kill", ["Action", "Comedy", "School"], 8.0, 24, 2013, "PG-13", "TV",
    "A girl with half a scissor-blade storms an academy ruled by superpowered uniforms to find her father's killer."),
  fb("Fate/stay night: Unlimited Blade Works", ["Action", "Fantasy", "Supernatural"], 8.2, 26, 2014, "R", "TV",
    "Seven mages summon legendary heroes to fight for the Holy Grail, and an idealistic boy is dragged into the war."),
  fb("Fate/Zero", ["Action", "Drama", "Fantasy", "Supernatural", "Suspense"], 8.5, 25, 2011, "R", "TV",
    "The Grail War before: a mercenary who kills for peace, a king who questions her crown, and heroes colliding in tragedy."),
  fb("Sword Art Online", ["Action", "Adventure", "Fantasy", "Romance"], 7.2, 25, 2012, "PG-13", "TV",
    "Thousands of players are trapped in a VR game where dying in-game means dying for real — one solo swordsman fights to the top floor."),
  fb("Log Horizon", ["Action", "Adventure", "Fantasy"], 7.9, 25, 2013, "PG-13", "TV",
    "Thirty thousand gamers wake up inside their MMO and must build a working society, led by a strategist who thinks ten steps ahead."),
  fb("Overlord", ["Action", "Adventure", "Fantasy"], 7.9, 52, 2015, "R", "TV",
    "A player stays logged in as his game shuts down and wakes as his undead overlord avatar, his NPC servants suddenly alive and fanatically loyal."),
  fb("The Rising of the Shield Hero", ["Action", "Adventure", "Drama", "Fantasy"], 7.9, 25, 2019, "PG-13", "TV",
    "Summoned as the weakest of four heroes and falsely accused, a young man must survive a hostile kingdom with only a shield."),
  fb("That Time I Got Reincarnated as a Slime", ["Action", "Adventure", "Comedy", "Fantasy"], 8.1, 72, 2018, "PG-13", "TV",
    "A murdered office worker reincarnates as a humble slime — and ends up building a nation where monsters and humans live together."),
  fb("Konosuba: God's Blessing on This Wonderful World!", ["Adventure", "Comedy", "Fantasy", "Parody", "Supernatural"], 8.1, 31, 2016, "PG-13", "TV",
    "A shut-in dies embarrassingly and is reborn in a fantasy world with a useless goddess, an explosion-obsessed mage and a masochist knight."),
  fb("Saga of Tanya the Evil", ["Action", "Fantasy", "Military"], 8.0, 12, 2017, "R", "TV",
    "A ruthless salaryman is reborn as a young girl soldier in a magic-fuelled world war, defying the god who put her there."),
  fb("Goblin Slayer", ["Action", "Adventure", "Fantasy"], 7.4, 24, 2018, "R", "TV",
    "While heroes chase glory, one grim adventurer devotes his life to wiping out the goblins everyone else underestimates."),
  fb("Dororo", ["Action", "Adventure", "Drama", "Historical", "Supernatural"], 8.3, 24, 2019, "R", "TV",
    "A lord sold his infant son's body to demons for power; grown, the boy hunts those demons down to take himself back, piece by piece."),
  fb("Golden Kamuy", ["Action", "Adventure", "Historical"], 8.2, 49, 2018, "R", "TV",
    "A war veteran, a young Ainu girl, escaped convicts and the army race across Hokkaido for a fortune in stolen gold."),
  fb("Magi: The Labyrinth of Magic", ["Action", "Adventure", "Fantasy"], 8.0, 50, 2012, "PG-13", "TV",
    "A mysterious boy who commands the world's magic joins a kind-hearted prince candidate to conquer dungeons full of treasure and djinn."),
  fb("Seraph of the End", ["Action", "Drama", "Supernatural"], 7.5, 24, 2015, "R", "TV",
    "After a virus kills the adults and vampires enslave the children, one boy escapes and swears to exterminate every last vampire."),
  fb("Blue Exorcist", ["Action", "Fantasy", "School", "Supernatural"], 7.5, 25, 2011, "PG-13", "TV",
    "The son of Satan enrolls at an exorcist academy to fight his father — while hiding his own blue flames from everyone."),
  fb("Ajin: Demi-Human", ["Action", "Horror", "Mystery", "Supernatural", "Suspense"], 7.8, 26, 2016, "R", "TV",
    "A student who cannot die becomes the most hunted person in Japan, caught between the government and a terrorist who shares his curse."),
  fb("DanMachi: Is It Wrong to Try to Pick Up Girls in a Dungeon?", ["Action", "Adventure", "Fantasy", "Romance"], 7.4, 13, 2015, "PG-13", "TV",
    "A rookie adventurer serving a tiny, broke goddess dives into a monster-filled dungeon dreaming of becoming a hero."),
  fb("Shangri-La Frontier", ["Action", "Adventure", "Fantasy"], 8.1, 50, 2023, "PG-13", "TV",
    "A connoisseur of trash games finally plays a god-tier VR title — and his janky playstyle starts breaking it in the best ways."),
  fb("Hell's Paradise", ["Action", "Adventure", "Fantasy", "Horror"], 8.1, 13, 2023, "R", "TV",
    "A condemned ninja is offered a pardon if he finds the elixir of life on an island where paradise and hell grow on the same trees."),
  fb("Delicious in Dungeon", ["Action", "Adventure", "Comedy", "Fantasy"], 8.6, 24, 2024, "PG-13", "TV",
    "Broke adventurers survive a dungeon the only way they can afford: by cooking and eating the monsters they kill."),
  fb("Claymore", ["Action", "Adventure", "Fantasy", "Horror"], 7.7, 26, 2007, "R", "TV",
    "Silver-eyed warrior women hunt the man-eating Yoma — while the organisation that made them hides a far darker secret."),
  fb("Grave of the Fireflies", ["Drama", "Historical"], 8.5, 1, 1988, "PG-13", "Movie",
    "In the last months of the war, a boy and his little sister struggle to survive on their own after losing everything."),
  fb("Wolf Children", ["Drama", "Fantasy", "Slice of Life"], 8.6, 1, 2012, "PG", "Movie",
    "A young mother raises two half-wolf children alone, letting each choose whether to live as human or wolf."),
  fb("The Girl Who Leapt Through Time", ["Drama", "Romance", "Sci-Fi"], 8.1, 1, 2006, "PG", "Movie",
    "A clumsy schoolgirl gains the power to leap back in time and keeps wasting it on small things — until it really matters."),
  fb("5 Centimeters per Second", ["Drama", "Romance", "Slice of Life"], 7.9, 1, 2007, "PG-13", "Movie",
    "Two childhood sweethearts are slowly pulled apart by distance and time in three quiet, beautiful chapters."),
  fb("I Want to Eat Your Pancreas", ["Drama", "Romance", "Slice of Life"], 8.6, 1, 2018, "PG-13", "Movie",
    "A withdrawn boy learns his cheerful classmate is secretly dying, and becomes the only person who knows her truth."),
  fb("Josee, the Tiger and the Fish", ["Drama", "Romance"], 8.4, 1, 2020, "PG-13", "Movie",
    "A university student becomes carer to a wheelchair-using girl whose world has always been four walls — and slowly opens it."),
  fb("Maquia: When the Promised Flower Blooms", ["Drama", "Fantasy"], 8.4, 1, 2018, "PG-13", "Movie",
    "An immortal girl raises a mortal orphan boy, knowing she must watch him grow old while she stays unchanged."),
  fb("In This Corner of the World", ["Drama", "Historical"], 8.2, 1, 2016, "PG-13", "Movie",
    "A gentle, daydreaming young wife keeps her household and her spirit together in a port town as the war closes in."),
  fb("March Comes in Like a Lion", ["Drama", "Slice of Life"], 8.7, 44, 2016, "PG-13", "TV",
    "A lonely young shogi pro is slowly warmed back to life by three sisters, their grandfather, and a home full of food."),
  fb("Honey and Clover", ["Comedy", "Drama", "Romance", "Slice of Life"], 7.9, 36, 2005, "PG-13", "TV",
    "Art students in a tiny apartment block stumble through first loves, talent and the terror of graduating into adulthood."),
  fb("Natsume's Book of Friends", ["Drama", "Fantasy", "Slice of Life", "Supernatural"], 8.3, 90, 2008, "PG-13", "TV",
    "A boy who can see spirits inherits a book of names bound by his grandmother, and spends his days giving them back."),
  fb("AnoHana: The Flower We Saw That Day", ["Drama", "Romance", "Slice of Life", "Supernatural"], 8.5, 11, 2011, "PG-13", "TV",
    "A shut-in is visited by the ghost of his childhood friend, dragging their broken group back together to grant her wish."),
  fb("Angel Beats!", ["Action", "Comedy", "Drama", "School", "Supernatural"], 8.1, 13, 2010, "PG-13", "TV",
    "Teens who died with regrets wage a chaotic war against an angel in a schoolyard afterlife — until the truth about it breaks your heart."),
  fb("Plastic Memories", ["Drama", "Romance", "Sci-Fi", "Slice of Life"], 7.9, 13, 2015, "PG-13", "TV",
    "In a world of androids with expiry dates, a rookie joins the team that retrieves them — and is partnered with one nearing her end."),
  fb("Charlotte", ["Drama", "School", "Supernatural"], 7.8, 13, 2015, "PG-13", "TV",
    "Teens briefly gain flawed superpowers at puberty, and one boy who can steal abilities is hunted down to round them all up."),
  fb("The Anthem of the Heart", ["Drama", "Romance", "School"], 7.8, 1, 2015, "PG-13", "Movie",
    "A girl who believes her words only hurt people has sealed her speech away — until a school musical gives her a song instead."),
  fb("Millennium Actress", ["Drama", "Fantasy", "Romance"], 8.2, 1, 2001, "PG-13", "Movie",
    "A retired actress recounts her life to a film crew, her memories and her movie roles blurring into one lifelong chase after a lost love."),
  fb("Perfect Blue", ["Drama", "Horror", "Psychological", "Suspense"], 8.5, 1, 1997, "R+", "Movie",
    "A pop idol turned actress is stalked by an obsessed fan — and by a version of herself that refuses to let her change."),
  fb("Paprika", ["Drama", "Fantasy", "Mystery", "Sci-Fi"], 8.0, 1, 2006, "R", "Movie",
    "A device that lets therapists enter dreams is stolen, and reality itself starts melting into a parade of other people's subconscious."),
  fb("Tokyo Godfathers", ["Adventure", "Comedy", "Drama"], 8.3, 1, 2003, "PG-13", "Movie",
    "Three homeless people find an abandoned baby on Christmas Eve and cross Tokyo to return her, confronting their own pasts on the way."),
  fb("The Tale of the Princess Kaguya", ["Drama", "Fantasy", "Historical"], 8.6, 1, 2013, "G", "Movie",
    "A bamboo cutter raises a tiny girl found inside a stalk, but the court life he dreams for her slowly crushes the freedom she loves."),
  fb("Whisper of the Heart", ["Drama", "Romance", "Slice of Life"], 8.2, 1, 1995, "G", "Movie",
    "A book-loving girl follows a mysterious cat and a violin-making boy toward the first real dream of her life."),
  fb("The Wind Rises", ["Drama", "Historical", "Romance"], 8.1, 1, 2013, "PG-13", "Movie",
    "Aircraft designer Jiro Horikoshi chases beautiful flight through earthquakes, war and a love shadowed by illness."),
  fb("Clannad", ["Drama", "Romance", "School", "Slice of Life", "Supernatural"], 8.0, 23, 2007, "PG-13", "TV",
    "A delinquent with a bleak home life helps a frail girl revive the school drama club, and their small town slowly works its magic on him."),
  fb("Kanon (2006)", ["Drama", "Romance", "Slice of Life", "Supernatural"], 7.9, 24, 2006, "PG-13", "TV",
    "A boy returns to a snowy town he barely remembers, where girls from his forgotten past are waiting with unfinished promises."),
  fb("Air", ["Drama", "Romance", "Slice of Life", "Supernatural"], 7.7, 13, 2005, "PG-13", "TV",
    "A wandering puppeteer searches for a girl with wings from an ancient legend, in a seaside town where everyone carries a quiet sorrow."),
  fb("Lovely Complex", ["Comedy", "Romance", "School"], 8.0, 24, 2007, "PG-13", "TV",
    "The tallest girl and the shortest boy in school are everyone's favourite comedy duo — and the last to realise they're perfect for each other."),
  fb("Kimi ni Todoke: From Me to You", ["Drama", "Romance", "School", "Slice of Life"], 8.0, 43, 2009, "PG-13", "TV",
    "A sweet girl who looks like a horror-movie ghost slowly finds friendship and first love with the school's most popular boy."),
  fb("Ao Haru Ride", ["Drama", "Romance", "School", "Slice of Life"], 7.6, 12, 2014, "PG-13", "TV",
    "A girl who hid her femininity to fit in reunites with her changed first love, now cold and carrying a family tragedy."),
  fb("Orange", ["Drama", "Romance", "Sci-Fi", "School"], 7.6, 13, 2016, "PG-13", "TV",
    "A girl receives letters from her future self begging her to watch over a transfer student — and save him from a fate she couldn't."),
  fb("Say I Love You", ["Drama", "Romance", "School"], 7.4, 13, 2012, "PG-13", "TV",
    "A girl who trusts no one after a childhood betrayal is slowly, stubbornly drawn out of her shell by the school's kindest popular boy."),
  fb("My Little Monster", ["Comedy", "Romance", "School"], 7.5, 13, 2012, "PG-13", "TV",
    "A grades-obsessed girl and a wild boy who skips school keep colliding until their oddball honesty turns into something more."),
  fb("Maid Sama!", ["Comedy", "Romance", "School"], 8.0, 26, 2010, "PG-13", "TV",
    "The strict student council president secretly works at a maid café — and the one boy who finds out decides to keep her secret, and her attention."),
  fb("Skip Beat!", ["Comedy", "Drama", "Romance"], 8.1, 25, 2008, "PG-13", "TV",
    "Dumped by the pop star she devoted her life to, a girl storms show business purely for revenge — and discovers real talent on the way."),
  fb("The Pet Girl of Sakurasou", ["Comedy", "Drama", "Romance", "School", "Slice of Life"], 8.1, 24, 2012, "PG-13", "TV",
    "A dorm of brilliant eccentrics gains a genius painter who can't even dress herself, and her new caretaker's life turns upside down."),
  fb("Golden Time", ["Comedy", "Drama", "Romance"], 7.7, 24, 2013, "PG-13", "TV",
    "A university freshman with amnesia falls for a glamorous, overwhelming girl while the ghost of his past self refuses to let go."),
  fb("Nisekoi: False Love", ["Comedy", "Romance", "School"], 7.6, 32, 2014, "PG-13", "TV",
    "Two gang heirs must fake a romance to stop a turf war, while he searches for the girl who holds the key to his childhood promise."),
  fb("Bakuman", ["Comedy", "Drama", "Romance", "Slice of Life"], 8.3, 75, 2010, "PG-13", "TV",
    "Two friends team up to become top manga artists, racing rivals, deadlines and a promise to marry when their dream comes true."),
  fb("Rascal Does Not Dream of Bunny Girl Senpai", ["Drama", "Romance", "School", "Supernatural"], 8.2, 13, 2018, "PG-13", "TV",
    "A boy keeps meeting girls afflicted by a strange 'adolescence syndrome' — starting with a senior wandering the library in a bunny costume no one else can see."),
  fb("Tsuki ga Kirei", ["Drama", "Romance", "School"], 8.1, 12, 2017, "PG-13", "TV",
    "Two quiet third-years fall into a first love told in small glances, text messages and all the awkwardness of being fourteen."),
  fb("ReLIFE", ["Drama", "Romance", "School", "Slice of Life"], 8.0, 13, 2016, "PG-13", "TV",
    "A 27-year-old NEET takes a pill that makes him seventeen again and repeats high school for one year — knowing it will all be forgotten."),
  fb("My Teen Romantic Comedy SNAFU", ["Comedy", "Drama", "Romance", "School", "Slice of Life"], 8.0, 39, 2013, "PG-13", "TV",
    "A cynical loner is forced into a club that solves other students' problems, armed with the most self-destructive honesty in school."),
  fb("Hyouka", ["Mystery", "School", "Slice of Life"], 8.1, 22, 2012, "PG-13", "TV",
    "An energy-conserving boy is dragged by an endlessly curious girl into solving small, beautifully observed school mysteries."),
  fb("The World God Only Knows", ["Comedy", "Romance", "Supernatural"], 7.9, 36, 2010, "PG-13", "TV",
    "A dating-sim god who has never dated in real life must woo real girls to capture the runaway spirits hiding in their hearts."),
  fb("Love, Chunibyo & Other Delusions!", ["Comedy", "Drama", "Romance", "School"], 7.7, 24, 2012, "PG-13", "TV",
    "A boy desperate to bury his delusional past is blackmailed by a girl still deep in hers — eyepatch, imaginary battles and all."),
  fb("Beyond the Boundary", ["Action", "Fantasy", "School", "Supernatural"], 7.7, 12, 2013, "PG-13", "TV",
    "A half-demon boy who cannot die meets a spirit warrior girl whose cursed blood makes her an outcast among her own kind."),
  fb("A Lull in the Sea", ["Drama", "Fantasy", "Romance"], 7.8, 26, 2013, "PG-13", "TV",
    "Four children from an undersea village must attend school on the surface, where love, jealousy and old prejudices churn like tides."),
  fb("Bloom Into You", ["Drama", "Romance", "School"], 7.9, 13, 2018, "PG-13", "TV",
    "A girl who has never felt romantic love joins the student council, where the perfect president falls for her at first sight."),
  fb("Sasaki and Miyano", ["Romance", "School", "Slice of Life"], 8.2, 12, 2022, "PG-13", "TV",
    "A sweet underclassman who secretly loves boys'-love manga lends one to a kind senior, and their story starts writing itself."),
  fb("The Dangers in My Heart", ["Comedy", "Romance", "School"], 8.3, 25, 2023, "PG-13", "TV",
    "A gloomy boy who fantasises about murder keeps getting disarmed by the cheerful model who snacks in his library refuge."),
  fb("Insomniacs After School", ["Romance", "School", "Slice of Life"], 8.1, 13, 2023, "PG-13", "TV",
    "Two insomniac students share the school observatory as a secret nap spot, and slowly become each other's reason to sleep — and wake."),
  fb("Kubo Won't Let Me Be Invisible", ["Comedy", "Romance", "School"], 7.7, 12, 2023, "PG-13", "TV",
    "A boy so unnoticeable he nearly vanishes is constantly spotted — and teased — by the one girl who always sees him."),
  fb("Yamada-kun and the Seven Witches", ["Comedy", "Mystery", "Romance", "School", "Supernatural"], 7.6, 12, 2015, "PG-13", "TV",
    "A delinquent and the school's top girl swap bodies with a kiss, uncovering a circle of witches each hiding a strange power."),
  fb("Boys Over Flowers", ["Drama", "Romance", "School"], 7.7, 51, 1996, "PG-13", "TV",
    "A poor scholarship girl stands up to the four rich heirs who rule her elite school — and melts the coldest of them."),
  fb("Kare Kano: His and Her Circumstances", ["Comedy", "Drama", "Romance", "School", "Slice of Life"], 7.9, 26, 1998, "PG-13", "TV",
    "Two model students, each hiding a sloppy true self, drop the act for each other and fall messily, honestly in love."),
  fb("Vampire Knight", ["Drama", "Mystery", "Romance", "School", "Supernatural"], 6.9, 26, 2008, "PG-13", "TV",
    "At an academy where vampires attend night classes, a guardian girl is torn between her human friend and the pureblood who saved her life."),
  fb("Kamisama Kiss", ["Comedy", "Fantasy", "Romance", "Supernatural"], 8.0, 25, 2012, "PG-13", "TV",
    "A homeless girl inherits a rundown shrine and its fox-familiar — who is furious that the new god of the land is her."),
  fb("My Happy Marriage", ["Drama", "Fantasy", "Romance"], 7.8, 25, 2023, "PG-13", "TV",
    "A mistreated girl with no spirit powers is married off to a supposedly cold commander — who turns out to be the first person to treat her gently."),
  fb("7th Time Loop: The Villainess Enjoys a Carefree Life", ["Fantasy", "Romance"], 7.6, 12, 2024, "PG-13", "TV",
    "On her seventh reincarnation, a lady who has lived six extraordinary lives decides to relax — by marrying the villain who killed her in one of them."),
  fb("Oshi no Ko", ["Drama", "Supernatural"], 8.6, 24, 2023, "PG-13", "TV",
    "A doctor reborn as his favourite idol's secret son grows up inside show business, hunting the truth behind her murder."),
  fb("Cromartie High School", ["Comedy", "School"], 7.9, 26, 2003, "PG-13", "TV",
    "The toughest delinquent school in Japan gains its most polite student, a robot, a gorilla, and Freddie Mercury. Nobody questions any of it."),
  fb("Azumanga Daioh", ["Comedy", "School", "Slice of Life"], 8.2, 26, 2002, "PG-13", "TV",
    "Six girls and their gloriously odd teachers drift through three years of school festivals, exams and the world's slowest jokes."),
  fb("Lucky Star", ["Comedy", "Parody", "School", "Slice of Life"], 7.8, 24, 2007, "PG-13", "TV",
    "An otaku girl and her friends turn everyday school life into rapid-fire conversations about anime, food and absolutely nothing."),
  fb("K-On!", ["Comedy", "Music", "School", "Slice of Life"], 8.0, 39, 2009, "PG-13", "TV",
    "Four (then five) girls save the light music club, drink a lot of tea, occasionally practise, and somehow become a real band."),
  fb("The Melancholy of Haruhi Suzumiya", ["Comedy", "Mystery", "School", "Sci-Fi", "Supernatural"], 7.8, 28, 2006, "PG-13", "TV",
    "A bored girl who is secretly a reality-warping god drafts her classmates into a club of aliens, time travellers and espers — plus one very tired narrator."),
  fb("Ouran High School Host Club", ["Comedy", "Romance", "School"], 8.2, 26, 2006, "PG-13", "TV",
    "A scholarship girl breaks a priceless vase and must work off her debt in her rich school's host club — disguised as a boy."),
  fb("Monthly Girls' Nozaki-kun", ["Comedy", "Romance", "School"], 7.9, 12, 2014, "PG-13", "TV",
    "A girl confesses to her crush and, through a misunderstanding, becomes his manga assistant — he is a famous shoujo author and utterly clueless."),
  fb("Wotakoi: Love Is Hard for Otaku", ["Comedy", "Romance", "Slice of Life"], 7.9, 11, 2018, "PG-13", "TV",
    "Two office workers who are secretly hardcore otaku start dating and must hide both the relationship and the fandom from their coworkers."),
  fb("The Quintessential Quintuplets", ["Comedy", "Drama", "Romance", "School"], 7.8, 24, 2019, "PG-13", "TV",
    "A broke top student is hired to tutor five identical, failing sisters — one of whom he will someday marry."),
  fb("My Dress-Up Darling", ["Comedy", "Romance", "School", "Slice of Life"], 8.2, 24, 2022, "PG-13", "TV",
    "A shy doll-maker's sewing skills are discovered by the school's most dazzling girl, who recruits him for her cosplay dreams."),
  fb("Daily Lives of High School Boys", ["Comedy", "School", "Slice of Life"], 8.2, 12, 2012, "PG-13", "TV",
    "Three friends and their classmates turn the most ordinary school days into deadpan masterpieces of pointless male bonding."),
  fb("Grand Blue Dreaming", ["Comedy", "Slice of Life"], 8.4, 12, 2018, "PG-13", "TV",
    "A freshman joins a diving club that does very little diving and a legendary amount of partying and mislabelled drinks."),
  fb("Haven't You Heard? I'm Sakamoto", ["Comedy", "School"], 7.5, 12, 2016, "PG-13", "TV",
    "The coolest, most flawlessly stylish student alive defeats every bully, chore and crisis with impossible elegance."),
  fb("Asobi Asobase: Workshop of Fun", ["Comedy", "School"], 8.2, 12, 2018, "PG-13", "TV",
    "Three middle-school girls form a pastimes club and unleash the most unhinged, face-melting comedy ever hidden behind a cute art style."),
  fb("Hinamatsuri", ["Comedy", "Sci-Fi", "Slice of Life", "Supernatural"], 8.2, 12, 2018, "PG-13", "TV",
    "A yakuza's life is hijacked by a deadpan psychic girl who falls from the sky and moves in for the food."),
  fb("The Devil Is a Part-Timer!", ["Action", "Comedy", "Fantasy", "Romance", "Supernatural"], 7.7, 13, 2013, "PG-13", "TV",
    "The Demon King flees to Tokyo and ends up flipping burgers, while the hero who chased him works in a call centre."),
  fb("Working!!", ["Comedy", "Romance", "Slice of Life"], 7.7, 39, 2010, "PG-13", "TV",
    "A family restaurant staffed by a katana-carrying waitress, an androphobic server and a manager who only eats parfaits."),
  fb("Silver Spoon", ["Comedy", "School", "Slice of Life"], 8.1, 22, 2013, "PG-13", "TV",
    "A city boy flees academic pressure to an agricultural high school, where 5 a.m. farm work teaches him what textbooks never could."),
  fb("Cells at Work!", ["Comedy", "Fantasy"], 7.6, 21, 2018, "PG-13", "TV",
    "Inside one human body, a cheerful red blood cell and a ruthless white blood cell fight germs, cuts and cholesterol together."),
  fb("Mashle: Magic and Muscles", ["Action", "Comedy", "Fantasy", "School"], 7.7, 24, 2023, "PG-13", "TV",
    "In a world ranked by magic, a boy with none enrolls at a magic academy and solves every problem with cream puffs and raw muscle."),
  fb("Sket Dance", ["Comedy", "Drama", "School"], 8.2, 77, 2011, "PG-13", "TV",
    "A school help club of three oddballs solves everyone's problems — slapstick on the surface, surprisingly heartfelt underneath."),
  fb("Beelzebub", ["Action", "Comedy", "School", "Supernatural"], 7.8, 60, 2011, "PG-13", "TV",
    "The strongest delinquent in school is chosen to raise the Demon King's baby, who electrocutes anyone who makes him cry."),
  fb("Good Luck Girl!", ["Comedy", "Parody", "Supernatural"], 7.7, 13, 2012, "PG-13", "TV",
    "A girl born with absurdly good fortune is hunted by a poverty god sent to drain it before her luck ruins everyone around her."),
  fb("Space Dandy", ["Adventure", "Comedy", "Sci-Fi"], 7.9, 26, 2014, "PG-13", "TV",
    "A pompadoured alien hunter and his robot and cat crew drift through the weirdest corners of space, one bizarre planet at a time."),
  fb("Run with the Wind", ["Drama", "Sports"], 8.4, 23, 2018, "PG-13", "TV",
    "Ten broke students, most of them total beginners, are talked into running Japan's most gruelling university relay race."),
  fb("Yuri!!! on Ice", ["Comedy", "Sports"], 7.9, 12, 2016, "PG-13", "TV",
    "A washed-up Japanese skater gets one last chance when his idol becomes his coach — and the whole world starts watching."),
  fb("Free! - Iwatobi Swim Club", ["Comedy", "Drama", "Sports"], 7.3, 12, 2013, "PG-13", "TV",
    "Four childhood friends reunite around a school swim club, chasing the rival who left them behind."),
  fb("Ace of the Diamond", ["Comedy", "School", "Sports"], 8.1, 75, 2013, "PG-13", "TV",
    "A small-town pitcher with a wild moving fastball joins an elite baseball school and fights for the mound against a genius rival."),
  fb("Eyeshield 21", ["Comedy", "Sports"], 7.9, 145, 2005, "PG-13", "TV",
    "A timid errand boy with lightning legs is blackmailed into American football as a masked running back."),
  fb("The Prince of Tennis", ["Comedy", "School", "Sports"], 7.9, 178, 2001, "PG-13", "TV",
    "A tennis prodigy fresh from America joins a powerhouse middle school team and humbles seniors one impossible shot at a time."),
  fb("Baby Steps", ["Romance", "School", "Sports"], 7.8, 50, 2014, "PG-13", "TV",
    "A straight-A note-taker tries tennis for exercise and attacks it like an exam — analysing his way toward the pros."),
  fb("Chihayafuru", ["Drama", "Romance", "School", "Slice of Life", "Sports"], 8.4, 74, 2011, "PG-13", "TV",
    "A girl devoted to karuta — a lightning-fast poetry card game — chases the national title and the two boys the game bound to her."),
  fb("Hajime no Ippo: The Fighting!", ["Comedy", "Drama", "Sports"], 8.8, 75, 2000, "PG-13", "TV",
    "A bullied fishing-boat boy discovers boxing, and asks the question that drives him through every brutal round: what does it mean to be strong?"),
  fb("Initial D First Stage", ["Action", "Drama", "Sports"], 8.5, 26, 1998, "PG-13", "TV",
    "A tofu delivery boy who has unknowingly mastered mountain drifting starts humiliating street racers in his dad's old AE86."),
  fb("Yowamushi Pedal", ["Comedy", "Drama", "School", "Sports"], 7.7, 38, 2013, "PG-13", "TV",
    "An anime otaku who rides a granny bike to Akihabara is scouted by his school's cycling team for his freakish climbing talent."),
  fb("Tsurune: Kazemai High School Archery Club", ["Drama", "School", "Sports"], 7.4, 13, 2018, "PG-13", "TV",
    "A former archery prodigy who quit after developing target panic is drawn back by the sound of a perfect release."),
  fb("SK8 the Infinity", ["Comedy", "Sports"], 8.0, 12, 2021, "PG-13", "TV",
    "A reckless skater and a Canadian transfer student dive into 'S', an illegal midnight downhill race full of eccentrics."),
  fb("Blue Lock", ["Action", "Sports"], 8.2, 38, 2022, "PG-13", "TV",
    "Three hundred young strikers are locked in a ruthless programme to forge the world's most egoistic forward — everyone else gets eliminated."),
  fb("Ao Ashi", ["Sports"], 8.2, 24, 2022, "PG-13", "TV",
    "A raw small-town football talent is scouted by a Tokyo youth academy and must rebuild his game around vision and teamwork."),
  fb("Aria the Animation", ["Drama", "Fantasy", "Sci-Fi", "Slice of Life"], 7.9, 13, 2005, "G", "TV",
    "On a terraformed Mars covered in canals, a trainee gondolier in Neo-Venezia learns the gentle art of noticing small wonders."),
  fb("Non Non Biyori", ["Comedy", "School", "Slice of Life"], 7.9, 36, 2013, "PG-13", "TV",
    "A Tokyo transfer student joins a countryside school with five pupils total, where days are measured in seasons, snacks and sunsets."),
  fb("Flying Witch", ["Comedy", "Fantasy", "Slice of Life", "Supernatural"], 7.7, 12, 2016, "PG-13", "TV",
    "A young witch moves in with relatives in rural Aomori, where magic is just another everyday thing, like mandrakes screaming at dawn."),
  fb("Tanaka-kun Is Always Listless", ["Comedy", "School", "Slice of Life"], 7.9, 12, 2016, "PG-13", "TV",
    "A boy who has perfected the art of doing nothing is lovingly dragged through school life by his impossibly capable best friend."),
  fb("Sweetness & Lightning", ["Comedy", "Drama", "Slice of Life"], 7.8, 12, 2016, "PG-13", "TV",
    "A widowed teacher who can't cook learns recipe by recipe for his little daughter, with help from one of his students."),
  fb("Poco's Udon World", ["Fantasy", "Slice of Life"], 7.7, 12, 2016, "PG-13", "TV",
    "A burnt-out web designer returns to his hometown and finds a toddler in his late father's udon shop — who is secretly a tanuki."),
  fb("Do It Yourself!!", ["Comedy", "School", "Slice of Life"], 7.7, 12, 2022, "PG-13", "TV",
    "In a near-future of drones and 3D printers, a daydreamy girl revives her school's DIY club and builds things the slow, hands-on way."),
  fb("Akebi's Sailor Uniform", ["School", "Slice of Life"], 7.7, 12, 2022, "PG-13", "TV",
    "A girl who has dreamed of wearing a sailor uniform finally starts at her mother's old school, glowing through every small first."),
  fb("Super Cub", ["Slice of Life"], 7.9, 12, 2021, "PG-13", "TV",
    "A girl with no hobbies, no friends and no plans buys a cheap Honda Super Cub — and her grey world quietly gains colour."),
  fb("Shirokuma Cafe", ["Comedy", "Slice of Life"], 8.0, 50, 2012, "PG-13", "TV",
    "A polar bear runs a café, serves terrible puns to a panda and a penguin, and nothing urgent ever happens. Perfect."),
  fb("How to Keep a Mummy", ["Comedy", "Slice of Life", "Supernatural"], 7.6, 12, 2018, "PG-13", "TV",
    "A student receives a coffin from his adventurer father — inside is a tiny, adorable mummy who becomes the household's beloved pet."),
  fb("Somali and the Forest Spirit", ["Adventure", "Drama", "Fantasy", "Slice of Life"], 7.9, 12, 2020, "PG-13", "TV",
    "In a world where monsters rule and humans are hunted, a golem escorts a human girl across the wilds to find her kind."),
  fb("Restaurant to Another World", ["Fantasy", "Slice of Life"], 7.4, 24, 2017, "PG-13", "TV",
    "Every Saturday, one ordinary Tokyo diner's door opens onto a fantasy world, and knights, dragons and demons queue for the food."),
  fb("New Game!", ["Comedy", "Slice of Life"], 7.7, 24, 2016, "PG-13", "TV",
    "A fresh graduate joins the game studio behind her favourite title and learns character design, crunch and office friendship."),
  fb("Shirobako", ["Comedy", "Drama", "Slice of Life"], 8.3, 24, 2014, "PG-13", "TV",
    "Five friends chase their dream of making anime together — a funny, frantic love letter to how anime actually gets made."),
  fb("Keep Your Hands Off Eizouken!", ["Adventure", "Comedy", "Drama", "School"], 8.2, 12, 2020, "PG-13", "TV",
    "Three girls start an animation club: a world-design maniac, a money-obsessed producer and a model who draws like a pro."),
  fb("Sound! Euphonium", ["Drama", "Music", "School"], 8.1, 39, 2015, "PG-13", "TV",
    "A high school concert band clawing its way to nationals, where every rehearsal exposes rivalries, regrets and first loves."),
  fb("Sakura Quest", ["Comedy", "Slice of Life"], 7.4, 25, 2017, "PG-13", "TV",
    "A Tokyo girl desperate to escape the countryside is hired as 'queen' of a failing rural town's tourism board — for a whole year."),
  fb("Amagi Brilliant Park", ["Comedy", "Fantasy"], 7.5, 13, 2014, "PG-13", "TV",
    "A narcissistic student is given three months to save a magical amusement park staffed by real fairies — or it closes forever."),
  fb("Humanity Has Declined", ["Adventure", "Comedy", "Fantasy"], 7.7, 12, 2012, "PG-13", "TV",
    "In a pastel post-apocalypse, a mediator between fading humanity and hyperactive fairies deadpans her way through absurdity."),
  fb("Elfen Lied", ["Action", "Drama", "Horror", "Psychological", "Romance", "Supernatural"], 7.5, 13, 2004, "R+", "TV",
    "An amnesiac mutant girl with invisible arms is taken in by kind students, while the organisation that caged her hunts her down."),
  fb("Deadman Wonderland", ["Action", "Horror", "Sci-Fi", "Supernatural", "Suspense"], 7.1, 12, 2011, "R", "TV",
    "Framed for a massacre, a boy is sent to a prison amusement park where inmates fight with weapons made of their own blood."),
  fb("Future Diary", ["Action", "Mystery", "Psychological", "Supernatural", "Suspense"], 7.4, 26, 2011, "R", "TV",
    "Twelve diary holders who can each glimpse a slice of the future must kill each other to become god — and one of them loves him terrifyingly."),
  fb("Blood+", ["Action", "Drama", "Horror", "Supernatural"], 7.6, 50, 2005, "R", "TV",
    "An amnesiac girl with a katana hunts vampiric Chiropterans across the world, uncovering a past soaked in blood and betrayal."),
  fb("Hellsing", ["Action", "Horror", "Supernatural"], 7.5, 13, 2001, "R", "TV",
    "The Hellsing Organisation's greatest weapon against vampires is one of their own: the ancient, gleefully terrifying Alucard."),
  fb("Hellsing Ultimate", ["Action", "Drama", "Horror", "Supernatural"], 8.4, 10, 2006, "R", "OVA",
    "Nazi vampires, a crusading army and Alucard collide in an all-out war for London, retold in lavish, brutal OVAs."),
  fb("Devilman Crybaby", ["Action", "Drama", "Horror", "Supernatural"], 7.8, 10, 2018, "R+", "ONA",
    "A kind boy merges with a demon to fight demonkind, as the world outside spirals into paranoia, mobs and apocalypse."),
  fb("Vampire Hunter D: Bloodlust", ["Action", "Drama", "Fantasy", "Horror", "Romance", "Sci-Fi"], 7.9, 1, 2000, "R", "Movie",
    "A half-vampire hunter is hired to rescue a girl taken by a noble vampire — who may have gone entirely willingly."),
  fb("Ninja Scroll", ["Action", "Adventure", "Horror", "Supernatural"], 7.8, 1, 1993, "R+", "Movie",
    "A wandering swordsman is poisoned into helping stop the Eight Devils of Kimon, each more monstrous than the last."),
  fb("Ghost Hunt", ["Comedy", "Horror", "Mystery", "Supernatural"], 7.9, 25, 2006, "PG-13", "TV",
    "A schoolgirl joins a narcissistic paranormal researcher whose cold science keeps colliding with very real ghosts."),
  fb("Mononoke", ["Fantasy", "Horror", "Mystery", "Psychological", "Supernatural"], 8.4, 12, 2007, "R", "TV",
    "A travelling medicine seller can only slay a mononoke once he learns its form, its truth and the reason for its rage."),
  fb("Junji Ito Collection", ["Drama", "Horror", "Mystery", "Psychological", "Supernatural", "Suspense"], 6.5, 12, 2018, "R", "TV",
    "An anthology of Junji Ito's short nightmares: cursed models, spirals of dread and neighbours you should never meet."),
  fb("Mieruko-chan", ["Comedy", "Horror", "Supernatural"], 7.4, 12, 2021, "PG-13", "TV",
    "A girl suddenly able to see horrific ghosts survives by the hardest rule imaginable: pretend, at all costs, that she can't."),
  fb("Call of the Night", ["Comedy", "Romance", "Supernatural"], 8.0, 13, 2022, "PG-13", "TV",
    "An insomniac boy falls for the night itself — and the free-spirited vampire who shows him its quiet, neon freedom."),
  fb("Highschool of the Dead", ["Action", "Drama", "Horror", "Supernatural", "Suspense"], 7.1, 12, 2010, "R+", "TV",
    "A zombie outbreak traps a group of students who fight their way across a collapsing city, one desperate stand at a time."),
  fb("School-Live!", ["Drama", "Horror", "Mystery", "Psychological", "Slice of Life"], 7.6, 12, 2015, "R", "TV",
    "A cheerful school club lives happily in their classroom — and slowly, terribly, you learn why they can never leave."),
  fb("Angels of Death", ["Adventure", "Horror", "Psychological", "Suspense"], 6.9, 16, 2018, "R", "TV",
    "A girl who has lost her will to live wakes in a murder building and makes a pact with a scythe-wielding killer to escape it."),
  fb("Hell Girl", ["Drama", "Horror", "Mystery", "Psychological", "Supernatural", "Suspense"], 7.6, 26, 2005, "R", "TV",
    "At midnight, a website lets you send one person straight to hell — but the price is your own soul when you die."),
  fb("xxxHOLiC", ["Comedy", "Drama", "Horror", "Mystery", "Supernatural"], 8.0, 24, 2006, "PG-13", "TV",
    "A boy who sees spirits works off his wish at a shop where every desire is granted — always at exactly the right, painful price."),
  fb("Blood Lad", ["Action", "Comedy", "Fantasy", "Supernatural"], 7.2, 10, 2013, "PG-13", "TV",
    "A vampire boss who would rather watch anime must resurrect a human girl who died in his territory and became a ghost."),
  fb("Toilet-Bound Hanako-kun", ["Comedy", "School", "Supernatural"], 7.8, 12, 2020, "PG-13", "TV",
    "A girl summons the bathroom ghost Hanako for a love wish and ends up his assistant, policing the school's seven mysteries."),
  fb("From the New World", ["Drama", "Horror", "Mystery", "Psychological", "Sci-Fi", "Supernatural"], 8.3, 25, 2012, "R", "TV",
    "A thousand years after psychic humans remade society, five children learn the monstrous truths their utopia is built on."),
  fb("Danganronpa: The Animation", ["Action", "Horror", "Mystery", "Psychological"], 7.2, 13, 2013, "R", "TV",
    "Elite students are trapped by a sadistic bear: the only way out is to murder a classmate and get away with it in trial."),
  fb("Akira", ["Action", "Horror", "Sci-Fi", "Suspense"], 8.7, 1, 1988, "R", "Movie",
    "In Neo-Tokyo, a biker gang member gains uncontrollable psychic power, and the city races toward the catastrophe that destroyed it once before."),
  fb("Ghost in the Shell: Stand Alone Complex", ["Action", "Mystery", "Psychological", "Sci-Fi"], 8.4, 52, 2002, "R", "TV",
    "A cyborg counter-terror unit hunts hackers and ghosts in the machine, including a laughing man who may not exist."),
  fb("Neon Genesis Evangelion", ["Action", "Drama", "Psychological", "Sci-Fi"], 8.5, 26, 1995, "R", "TV",
    "A reluctant boy pilots a giant bio-mech against angels, while his father's organisation hides what the battles are really for."),
  fb("Serial Experiments Lain", ["Drama", "Mystery", "Psychological", "Sci-Fi", "Supernatural"], 8.1, 13, 1998, "R", "TV",
    "A quiet girl receives an email from a classmate who killed herself, and the border between the Wired and the real world dissolves."),
  fb("Ergo Proxy", ["Mystery", "Psychological", "Sci-Fi", "Suspense"], 7.9, 23, 2006, "R", "TV",
    "An inspector in a domed utopia chases a monster called Proxy and follows an immigrant drifter into the ruined world outside."),
  fb("Kino's Journey (2003)", ["Adventure", "Drama", "Fantasy", "Slice of Life"], 8.3, 13, 2003, "R", "TV",
    "A traveller and a talking motorcycle visit a new country every three days, observing each strange society without ever interfering."),
  fb("Haibane Renmei", ["Drama", "Fantasy", "Mystery", "Slice of Life"], 8.0, 13, 2002, "PG-13", "TV",
    "A girl hatches from a cocoon with small grey wings in a walled town no one may leave, and wonders what sin brought her there."),
  fb("Planetes", ["Drama", "Romance", "Sci-Fi"], 8.3, 26, 2003, "PG-13", "TV",
    "Orbital garbage collectors dream bigger than their thankless job — a grounded, human story of space, debt and ambition."),
  fb("Space Brothers", ["Comedy", "Drama", "Sci-Fi", "Slice of Life"], 8.5, 99, 2012, "PG-13", "TV",
    "Two brothers promised to become astronauts together; one made it, the other is unemployed at 31 and starting over."),
  fb("Legend of the Galactic Heroes", ["Drama", "Military", "Sci-Fi"], 9.0, 110, 1988, "R", "TV",
    "A genius admiral of a corrupt empire and a reluctant historian of a flawed democracy reshape a galaxy at war."),
  fb("Vivy: Fluorite Eye's Song", ["Action", "Drama", "Sci-Fi", "Suspense"], 8.5, 13, 2021, "R", "TV",
    "A songstress AI is given a 100-year mission: sing, and quietly rewrite the future to stop a war between humans and machines."),
  fb("Link Click", ["Drama", "Mystery", "Supernatural", "Suspense"], 8.7, 23, 2021, "PG-13", "TV",
    "Two friends run a photo studio that lets them dive into clients' pictures and relive the moment — never changing anything. In theory."),
  fb("Moriarty the Patriot", ["Drama", "Mystery", "Psychological", "Suspense"], 8.2, 24, 2020, "R", "TV",
    "Sherlock Holmes' nemesis reimagined: a nobleman who murders the corrupt elite to burn down Victorian England's class system."),
  fb("91 Days", ["Action", "Drama", "Suspense"], 7.7, 12, 2016, "R", "TV",
    "During Prohibition, a young man infiltrates the mafia family that murdered his own, serving them loyally while he plans their ruin."),
  fb("Akudama Drive", ["Action", "Sci-Fi"], 7.6, 12, 2020, "R", "TV",
    "An ordinary girl arrested by mistake is swept into a heist with legendary criminals, each branded an Akudama by the state."),
  fb("Cyberpunk: Edgerunners", ["Action", "Drama", "Psychological", "Romance", "Sci-Fi"], 8.6, 10, 2022, "R+", "ONA",
    "A street kid in Night City installs military-grade chrome and runs with a crew of edgerunners, burning bright toward the top."),
  fb("Pluto", ["Action", "Drama", "Mystery", "Psychological", "Sci-Fi"], 8.5, 8, 2023, "R", "ONA",
    "A robot detective investigates the murders of the world's greatest robots — and the humans connected to a forgotten war."),
  fb("Zom 100: Bucket List of the Dead", ["Action", "Adventure", "Comedy", "Horror", "Supernatural", "Suspense"], 7.8, 12, 2023, "R", "TV",
    "A burnt-out office worker greets the zombie apocalypse with joy: finally, a day off. He writes a bucket list and lives it."),
  fb("Heavenly Delusion", ["Adventure", "Mystery", "Sci-Fi"], 8.2, 13, 2023, "R", "TV",
    "A boy and his bodyguard cross a ruined Japan searching for heaven, while sheltered children in a sterile facility start asking questions."),
  fb("The Case Study of Vanitas", ["Action", "Fantasy", "Mystery", "Supernatural"], 7.9, 24, 2021, "R", "TV",
    "In steampunk Paris, a human doctor wields a grimoire that can cure — or corrupt — vampires whose true names are being stolen."),
  fb("Inuyashiki", ["Action", "Drama", "Psychological", "Sci-Fi"], 7.7, 11, 2017, "R", "TV",
    "An old man and a teenage boy are rebuilt as weapons by aliens; one becomes a saviour, the other a mass murderer."),
  fb("Yu-Gi-Oh! Duel Monsters", ["Action", "Adventure", "Comedy", "Fantasy"], 7.9, 224, 2000, "PG-13", "TV",
    "A boy who solved an ancient puzzle shares his body with a duelling pharaoh's spirit and defends the world one card game at a time."),
  fb("Digimon Adventure", ["Action", "Adventure", "Comedy", "Drama", "Fantasy"], 7.8, 54, 1999, "PG", "TV",
    "Seven kids at summer camp are pulled into a digital world and partner with monsters to save both worlds from darkness."),
  fb("Cardcaptor Sakura", ["Action", "Adventure", "Comedy", "Drama", "Fantasy", "Romance"], 8.1, 70, 1998, "PG", "TV",
    "A fourth-grader accidentally scatters a deck of magical cards and must recapture them all with a staff, a costume and a tiny winged guardian."),
  fb("Sailor Moon", ["Action", "Fantasy", "Romance"], 7.7, 46, 1992, "PG-13", "TV",
    "A crybaby schoolgirl learns she is Sailor Moon, reborn guardian of love and justice, and gathers her fellow scouts to save Earth."),
  fb("Detective Conan", ["Adventure", "Comedy", "Mystery"], 8.2, null, 1996, "PG-13", "TV",
    "A teen detective shrunk into a child's body by a poison solves a new murder case in nearly every town he visits."),
  fb("Great Teacher Onizuka", ["Comedy", "Drama", "School", "Slice of Life"], 8.7, 43, 1999, "R", "TV",
    "An ex-gang member becomes a teacher and takes on the most troubled class in school with fists, heart and zero professionalism."),
  fb("The Cat Returns", ["Adventure", "Comedy", "Drama", "Fantasy"], 7.5, 1, 2002, "G", "Movie",
    "A girl who saves a cat prince is whisked to the Cat Kingdom to marry him, and must escape before she turns into a cat herself."),
  fb("The Secret World of Arrietty", ["Adventure", "Fantasy"], 7.9, 1, 2010, "G", "Movie",
    "A tiny Borrower girl living under a house's floorboards is seen by a sickly boy, endangering her family's hidden life."),
  fb("Ponyo", ["Adventure", "Comedy", "Fantasy"], 7.7, 1, 2008, "G", "Movie",
    "A goldfish princess who wants to be human washes up with a five-year-old boy, and her magic starts unbalancing the sea itself."),
  fb("Howl's Moving Castle", ["Adventure", "Drama", "Fantasy", "Romance"], 8.2, 1, 2004, "PG", "Movie",
    "A young hat-maker cursed into old age takes refuge in a wizard's walking castle as war closes in on both of them."),
  fb("Kiki's Delivery Service", ["Adventure", "Comedy", "Drama", "Fantasy"], 8.2, 1, 1989, "G", "Movie",
    "A thirteen-year-old witch leaves home for her training year and starts a flying delivery service in a seaside town."),
  fb("Castle in the Sky", ["Action", "Adventure", "Fantasy", "Romance", "Sci-Fi"], 8.2, 1, 1986, "PG", "Movie",
    "A boy miner and a girl who falls from the sky race pirates and soldiers to the floating island of Laputa."),
  fb("Nausicaä of the Valley of the Wind", ["Action", "Adventure", "Fantasy", "Sci-Fi"], 8.4, 1, 1984, "PG", "Movie",
    "A princess of a small valley tries to broker peace between warring kingdoms and the toxic jungle slowly reclaiming the world."),
  fb("Princess Mononoke", ["Action", "Adventure", "Fantasy"], 8.7, 1, 1997, "PG-13", "Movie",
    "A cursed prince travels west and is caught between an iron town devouring the forest and the gods who fight to save it."),
  fb("My Neighbor Totoro", ["Adventure", "Comedy", "Supernatural"], 8.2, 1, 1988, "G", "Movie",
    "Two sisters move to the countryside while their mother recovers, and find the forest is watched over by the great, gentle Totoro."),
  fb("Porco Rosso", ["Adventure", "Comedy", "Drama"], 8.0, 1, 1992, "PG", "Movie",
    "A pig ace pilot — once human, never explained — hunts air pirates over the Adriatic between the world wars."),
  fb("The Boy and the Heron", ["Adventure", "Drama", "Fantasy"], 7.6, 1, 2023, "PG-13", "Movie",
    "A grieving boy follows a grey heron into a tower where worlds of the living and the dead fold into each other."),
  fb("Suzume", ["Action", "Adventure", "Fantasy"], 8.1, 1, 2022, "PG-13", "Movie",
    "A girl joins a mysterious stranger travelling Japan to close doors that are letting disasters spill into the world."),
  fb("Belle", ["Drama", "Fantasy", "Music", "Sci-Fi"], 7.5, 1, 2021, "PG", "Movie",
    "A shy village girl becomes a world-famous singer inside a virtual world — where a hated beast hides a real-world pain."),
  fb("Summer Wars", ["Action", "Comedy", "Sci-Fi"], 8.0, 1, 2009, "PG", "Movie",
    "A maths whiz at his fake-fiancée's family estate accidentally helps a rogue AI seize the world's biggest social network."),
  fb("Mirai", ["Adventure", "Drama", "Fantasy"], 7.4, 1, 2018, "PG", "Movie",
    "A jealous four-year-old, displaced by his baby sister, meets his family across time in their magical garden."),
  fb("The Boy and the Beast", ["Action", "Adventure", "Supernatural"], 7.9, 1, 2015, "PG-13", "Movie",
    "A runaway boy becomes apprentice to a gruff beast swordsman, growing up between the human and beast worlds."),
];
FALLBACK_ANIME.forEach((a, i) => { a.mal_id = -(i + 1); });

/* ================================================================
   BULK BUILT-IN CATALOGUE (catalogue.js)
   A much larger offline dataset (thousands of titles, generated
   from the open manami-project anime-offline-database) that
   catalogue.js exposes as window.ANIMOOD_CATALOGUE. It is loaded
   LAZILY — after the page goes idle, or on demand when a live
   search has failed and the fallback is about to run — and merged
   into the fallback pool. The hand-written FALLBACK_ANIME above
   always wins on duplicate titles. If catalogue.js is missing or
   fails to load, the app behaves exactly as before.
   ================================================================ */
let bulkEntries = null;   // null = not loaded yet; [] = loaded, none usable
let bulkPromise = null;
let cachedPool = null;    // merged offline pool (hand-written + bulk), cached
let genreIndex = null;    // Map<lowercase genre name, entry[]> over the pool
function mergeBulkCatalogue() {
  const raw = window.ANIMOOD_CATALOGUE;
  cachedPool = null;
  genreIndex = null;
  if (!Array.isArray(raw)) { bulkEntries = []; return bulkEntries; }
  const seen = new Set(FALLBACK_ANIME.map(a => normalizeTitleText(titleOf(a))));
  const out = [];
  for (const a of raw) {
    if (!a || !a.title || !Array.isArray(a.genres)) continue;
    const key = normalizeTitleText(a.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    a.mal_id = -(FALLBACK_ANIME.length + out.length + 1);
    out.push(a);
  }
  bulkEntries = out;
  // Posters for the hand-written picks: catalogue.js also carries
  // ANIMOOD_POSTERS (normalised title → CDN poster URL), recovered
  // from the dataset twins of these titles. Attach a poster to
  // every hand-written entry that doesn't already have artwork.
  const posters = window.ANIMOOD_POSTERS;
  if (posters && typeof posters === "object") {
    for (const a of FALLBACK_ANIME) {
      if (posterOf(a)) continue;
      const u = posters[normalizeTitleText(titleOf(a))];
      if (u) a.images = { jpg: { image_url: u } };
    }
  }
  return bulkEntries;
}
function ensureBulkCatalogue() {
  if (bulkEntries) return Promise.resolve(bulkEntries);
  if (window.ANIMOOD_CATALOGUE) return Promise.resolve(mergeBulkCatalogue());
  if (!bulkPromise) {
    bulkPromise = new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve(mergeBulkCatalogue());
      };
      const s = document.createElement("script");
      s.src = "catalogue.js?v=3"; // versioned: phones must not reuse a stale cached build
      s.async = true;
      s.onload = finish;
      s.onerror = finish; // missing file → empty bulk pool, app unchanged
      document.head.appendChild(s);
      setTimeout(finish, 5000); // never block a search on a hung load
    });
  }
  return bulkPromise;
}
/* The full offline pool: hand-written picks first, bulk after.
   The merged array is built once and cached — searches reuse it
   instead of re-concatenating thousands of entries every time. */
function fallbackPool() {
  if (!cachedPool) {
    cachedPool = bulkEntries && bulkEntries.length
      ? FALLBACK_ANIME.concat(bulkEntries)
      : FALLBACK_ANIME;
  }
  return cachedPool;
}
/* Genre → entries index over the merged pool, built once when
   the bulk catalogue lands and reused by every fallback search,
   so a search only ever walks the entries that can match. */
function buildGenreIndex() {
  const idx = new Map();
  for (const a of fallbackPool()) {
    for (const g of a.genres || []) {
      const k = String(g.name || "").toLowerCase();
      if (!k) continue;
      let arr = idx.get(k);
      if (!arr) { arr = []; idx.set(k, arr); }
      arr.push(a);
    }
  }
  return idx;
}

/* ---------- State ---------- */
const state = {
  mood: null,            // selected MOODS entry (chip path)
  length: "any",         // any | short | medium | long (controls)
  minScore: 0,           // slider
  spec: null,            // active search spec (see buildSpec*)
  results: [],           // currently displayed anime objects
  renderLimit: PAGE_SIZE, // how many of `results` are painted as cards (chunked rendering)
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
let genreRefreshStarted = false;
/* The fallback map is built synchronously, so callers can await
   this without ever blocking on the network. The live genre list
   only refreshes the map in the background, through the bounded
   fast getter — a hung API can no longer stall a search here. */
async function loadGenreMap() {
  if (!genreIdByName) {
    genreIdByName = new Map();
    for (const [name, id] of Object.entries(FALLBACK_GENRE_IDS)) {
      genreIdByName.set(name.toLowerCase(), id);
    }
  }
  if (!genreRefreshStarted) {
    genreRefreshStarted = true;
    apiGetFast("/genres/anime", LIVE_TIMEOUT_MS).then(json => {
      for (const g of json.data || []) {
        if (g && g.name && typeof g.mal_id === "number") {
          genreIdByName.set(String(g.name).toLowerCase(), g.mal_id);
        }
      }
    }).catch(() => { /* fallback map above already covers the core genres */ });
  }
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

/* Fast one-shot API getter for anything that must never block
   the UI: it bypasses the serialised queue entirely, makes a
   single attempt (no retries), and is hard-capped by an
   AbortController timeout — a hung network fails within
   timeoutMs instead of stalling the app behind a spinner.
   Shares the response cache with apiGet. */
function apiGetFast(path, timeoutMs = LIVE_TIMEOUT_MS) {
  const url = API_BASE + path;
  if (cache.has(url)) return Promise.resolve(cache.get(url));
  return (async () => {
    let ctrl = null;
    let timer = null;
    try {
      const init = { headers: { "Accept": "application/json" } };
      if (typeof AbortController === "function") {
        ctrl = new AbortController();
        init.signal = ctrl.signal;
      }
      const res = await Promise.race([
        fetch(url, init),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            if (ctrl) ctrl.abort();
            reject(new Error("TIMEOUT"));
          }, timeoutMs);
        }),
      ]);
      if (res.status === 429) throw new Error("RATE_LIMIT");
      if (!res.ok) throw new Error("HTTP_" + res.status);
      const json = await res.json();
      cache.set(url, json);
      return json;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();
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
/* Poster URLs are only ever taken from known anime-database
   image CDNs (MyAnimeList for live Jikan data; the built-in
   catalogue's entries point at the same family of CDNs). Any
   other host is rejected and the gradient poster is used. */
const POSTER_HOSTS = new Set([
  "cdn.myanimelist.net", "s4.anilist.co", "cdn.anidb.net", "media.kitsu.app",
  "cdn.anime-planet.com", "cdn.anisearch.com", "cdn.animenewsnetwork.com",
]);
function posterOf(anime) {
  const img = (anime.images && anime.images.jpg) || {};
  const url = img.large_image_url || img.image_url || img.small_image_url || "";
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return "";
    return (POSTER_HOSTS.has(u.hostname) || /^img\d*\.anilist\.co$/.test(u.hostname)) ? url : "";
  } catch (e) {
    return "";
  }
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

/* Look a title up on Jikan and borrow its genres for "similar" picks.
   Uses the bounded fast getter: a hung API fails within ~3s and the
   caller falls back to the built-in catalogue instead of stalling. */
async function similarToSpec(title) {
  const q = encodeURIComponent(title);
  const json = await apiGetFast(`/anime?q=${q}&limit=5&sfw=true&order_by=members&sort=desc`, 3000);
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
    names,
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
    /* Local first: if the title is in the built-in catalogue,
       borrow its genres instantly — no network wait at all. Only
       titles the catalogue doesn't know go to the (bounded) live
       lookup, so a hung API can never stall the paragraph here. */
    const borrowLocal = () => {
      const local = findFallbackByTitle(similarTitle);
      if (!local) return false;
      for (const g of local.genres) {
        if (!spec.genreNames.includes(g.name)) spec.genreNames.push(g.name);
      }
      // Mirror the live path: resolve up to 2 genre IDs from the
      // borrowed names so the live enhancement query stays on-topic.
      for (const id of resolveGenreIds(spec.genreNames, 2)) {
        if (!spec.genreIds.includes(id)) spec.genreIds.push(id);
      }
      spec.similarName = titleOf(local);
      understood.push({ text: `Similar to “${titleOf(local)}”` });
      return true;
    };
    if (!borrowLocal()) {
      try {
        const sim = await similarToSpec(similarTitle);
        if (sim) {
          spec.genreIds.push(...sim.genreIds);
          spec.excludeMalIds.push(sim.malId);
          spec.similarName = sim.title;
          for (const n of sim.names) {
            if (!spec.genreNames.includes(n)) spec.genreNames.push(n);
          }
          understood.push({ text: `Similar to “${sim.title}”` });
        } else {
          understood.push({ text: `Couldn't find “${similarTitle}” — used your other words` });
        }
      } catch (e) {
        understood.push({ text: `Couldn't look up “${similarTitle}” just now` });
      }
    }
  }

  /* --- moods & genres (with negation) --- */
  const includeNames = new Set();
  const excludeNames = new Set();
  const moodHits = [];
  for (const hit of collectEntries(words)) {
    if (hit.kind === "mood") {
      const mood = MOOD_BY_KEY[hit.entry.mood];
      if (!mood) continue;
      if (hit.negated) {
        for (const n of mood.genres) {
          excludeNames.add(n);
          const id = genreId(n);
          if (id !== undefined && !spec.excludeGenreIds.includes(id)) spec.excludeGenreIds.push(id);
        }
        understood.push({ text: `No ${mood.label.toLowerCase()}`, exclude: true });
      } else if (!moodHits.includes(hit.entry.mood)) {
        moodHits.push(hit.entry.mood);
        mood.genres.forEach(n => includeNames.add(n));
        understood.push({ text: `${mood.emoji} ${mood.label}` });
      }
    } else if (hit.negated) {
      excludeNames.add(hit.entry.name);
      const id = genreId(hit.entry.name);
      if (id !== undefined && !spec.excludeGenreIds.includes(id)) spec.excludeGenreIds.push(id);
      understood.push({ text: `No ${hit.entry.name}`, exclude: true });
    } else {
      const id = genreId(hit.entry.name);
      if (id === undefined) continue;
      if (!includeNames.has(hit.entry.name)) {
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
  // name-based mirrors for the local fallback catalogue
  for (const name of includeNames) {
    if (!spec.genreNames.includes(name)) spec.genreNames.push(name);
  }
  spec.excludeGenreNames = [...excludeNames];
  spec.genreNames = spec.genreNames.filter(n => !spec.excludeGenreNames.includes(n));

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
  if (/\b(old|classic|classics|retro|purana|purani|90s|80s|vintage|nostalgic|nostalgia|throwback|bachpan)\b/i.test(clean)) {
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
    /* Name-based mirrors of the genre filters, used by the local
       fallback catalogue (which has no Jikan IDs to match on). */
    genreNames: [], excludeGenreNames: [], similarName: null,
    minScore: 0, type: null, startDate: null, endDate: null,
    length: "any", maxEpisodes: null, fallback: false,
  };
}

/* Spec from the mood chips + on-screen controls. */
function specFromChips(mood) {
  const spec = emptySpec();
  spec.source = "chips";
  spec.label = `${mood.emoji} ${mood.label}`;
  spec.sub = `Top-rated ${mood.sub} anime, picked for your mood.`;
  spec.genreIds = resolveGenreIds(mood.genres, 2);
  spec.genreNames = [...mood.genres];
  // A mood may pin an era (e.g. nostalgic classics = before 2010);
  // both the live query and the local fallback honour these dates.
  if (mood.startDate) spec.startDate = mood.startDate;
  if (mood.endDate) spec.endDate = mood.endDate;
  spec.length = state.length;
  spec.minScore = state.minScore;
  spec.understood = [{ text: `${mood.emoji} ${mood.label}` }];
  if (mood.endDate) spec.understood.push({ text: "Classics (before 2010)" });
  if (mood.startDate) spec.understood.push({ text: "Recent picks" });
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
    return "Lots of fans are searching right now 😅 Give it a few seconds and tap again.";
  }
  return "Something went wrong while searching — check your internet and try again in a moment.";
}

/* ================================================================
   LOCAL FALLBACK SEARCH — runs the same spec (mood genres,
   negations, length, min score, type, era, "similar to") against
   the built-in catalogue when the Jikan API cannot be reached.
   Genre matching is by name: an entry qualifies if it has at
   least one included genre and none of the excluded ones, then
   results are ranked by genre-match count, then score — the
   closest local equivalent of the live query.
   ================================================================ */
/* Deterministic per-title gradient for poster-less (built-in)
   entries — same title always gets the same colours. */
function fallbackHue(anime) {
  const t = titleOf(anime);
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 360;
  return h;
}
function fallbackGradient(anime) {
  const h = fallbackHue(anime);
  return `linear-gradient(150deg, hsl(${h} 72% 46%), hsl(${(h + 45) % 360} 78% 32%) 55%, hsl(${(h + 95) % 360} 65% 20%))`;
}
/* Paint the gradient-initial poster into a card's poster box.
   Used both when an entry has no poster URL and as the swap-in
   when a poster image fails to load, so a dead CDN link never
   leaves a broken-image hole in the grid. */
function paintGradientPoster(poster, anime) {
  poster.classList.add("card-poster-fallback");
  poster.style.background = fallbackGradient(anime);
  const initial = el("span", "poster-initial",
    (titleOf(anime).trim()[0] || "A").toUpperCase());
  poster.insertBefore(initial, poster.firstChild);
  return initial;
}
function normalizeTitleText(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
/* Every name an entry answers to: its display title plus any
   alternate titles (bulk entries whose display title was changed
   to the English title keep their original main title in
   alt_titles, so searching by the romaji name keeps working). */
function allTitlesOf(a) {
  const out = [titleOf(a)];
  if (a && Array.isArray(a.alt_titles)) {
    for (const t of a.alt_titles) if (t) out.push(t);
  }
  return out;
}
function findFallbackByTitle(rawTitle) {
  const q = normalizeTitleText(rawTitle);
  if (q.length < 2) return null;
  for (const a of fallbackPool()) {
    for (const t of allTitlesOf(a)) {
      const nt = normalizeTitleText(t);
      if (nt === q || (q.length >= 3 && (nt.startsWith(q) || q.startsWith(nt)))) return a;
    }
  }
  return null;
}
function searchFallbackCatalogue(spec) {
  const include = (spec.genreNames || []).map(s => s.toLowerCase());
  const exclude = new Set((spec.excludeGenreNames || []).map(s => s.toLowerCase()));
  let pool = fallbackPool();
  if (include.length) {
    // Narrow through the genre index first: only entries carrying
    // at least one included genre can match. The pool array itself
    // is filtered (not the index), so pool order — and therefore
    // the ranking of equally-scored results — is unchanged.
    if (!genreIndex) genreIndex = buildGenreIndex();
    const cand = new Set();
    for (const name of include) {
      const arr = genreIndex.get(name);
      if (arr) for (const a of arr) cand.add(a);
    }
    pool = pool.filter(a => cand.has(a));
  }
  pool = pool.filter(a => isSafe(a));
  pool = pool.filter(a => !a.genres.some(g => exclude.has(g.name.toLowerCase())));
  if (spec.similarName) {
    const sim = normalizeTitleText(spec.similarName);
    pool = pool.filter(a => !allTitlesOf(a).some(t => normalizeTitleText(t) === sim));
  }
  if (spec.type) pool = pool.filter(a => a.type === spec.type);
  if (spec.startDate) {
    const y = parseInt(spec.startDate, 10);
    if (!Number.isNaN(y)) pool = pool.filter(a => typeof a.year === "number" && a.year >= y);
  }
  if (spec.endDate) {
    const y = parseInt(spec.endDate, 10);
    if (!Number.isNaN(y)) pool = pool.filter(a => typeof a.year === "number" && a.year <= y);
  }
  pool = pool.filter(a => lengthMatches(a, spec));
  if (spec.minScore > 0) {
    pool = pool.filter(a => typeof a.score === "number" && a.score >= spec.minScore);
  }
  const hits = a => include.reduce((n, name) =>
    n + (a.genres.some(g => g.name.toLowerCase() === name) ? 1 : 0), 0);
  pool.sort((x, y) => (hits(y) - hits(x)) || ((y.score || 0) - (x.score || 0)));
  return pool;
}
/* Try the built-in catalogue for a failed live search. Returns
   true when results were rendered (with an honest note). */
async function applyLocalFallback(spec, statusEl) {
  await ensureBulkCatalogue(); // pull in catalogue.js if not loaded yet
  let found = searchFallbackCatalogue(spec);
  let relaxed = false;
  if (!found.length) {
    // Relax like the live fallback does: drop the genre/type/era
    // targeting, keep safety, exclusions, length and score.
    found = searchFallbackCatalogue({ ...spec, genreNames: [], type: null, startDate: null, endDate: null });
    relaxed = found.length > 0;
  }
  if (!found.length) return false;
  const already = new Set(state.results.map(a => a.mal_id));
  const fresh = found.filter(a => !already.has(a.mal_id));
  fresh.forEach(a => state.seenIds.add(a.mal_id));
  state.results.push(...fresh);
  state.hasNextPage = false; // the local catalogue has no next page
  if (spec.shuffle) shuffleInPlace(state.results);
  renderCards();
  setStatus(statusEl, relaxed
    ? "AniMood's own top picks for you ⭐"
    : "AniMood's own picks for you ⭐", false);
  return true;
}

/* ================================================================
   LOCAL-FIRST SEARCH
   The built-in catalogue answers every search immediately —
   results are painted from data already on the device before
   any network request can possibly return. The live API is
   only a background enhancement: it runs in parallel under a
   hard timeout, and may swap the results in ONLY if it answers
   quickly and the user hasn't interacted since. A hung API
   therefore still shows results in well under a second.
   ================================================================ */
/* Identifies the current search interaction. Every action that
   changes what's on screen (new search, Load More, opening a
   card, reshuffle, back to the picker) bumps it; background
   work holding an older token must discard its results. */
let searchSeq = 0;
/* The token whose local results were already replaced by live
   ones — a late bulk-catalogue upgrade must not undo the swap. */
let liveSwapToken = 0;

/* Paint the built-in catalogue's answer to `spec` right now.
   Fully synchronous: uses whatever pool is available (the
   hand-written picks always; the bulk pool once catalogue.js
   has landed). Returns the number of results found. */
function renderLocalResults(spec, statusEl) {
  let found = searchFallbackCatalogue(spec);
  let relaxed = false;
  if (!found.length) {
    // Relax like the live fallback does: drop the genre/type/era
    // targeting, keep safety, exclusions, length and score.
    found = searchFallbackCatalogue({ ...spec, genreNames: [], type: null, startDate: null, endDate: null });
    relaxed = found.length > 0;
  }
  state.results = found.slice();
  state.seenIds = new Set(found.map(a => a.mal_id));
  state.hasNextPage = false; // the local catalogue has no next page
  state.renderLimit = PAGE_SIZE;
  if (spec.shuffle) shuffleInPlace(state.results);
  renderCards();
  if (found.length) {
    setStatus(statusEl, relaxed
      ? "AniMood's own top picks for you ⭐"
      : "AniMood's own picks for you ⭐", false);
  } else {
    setStatus(statusEl, "No anime matched that — try fewer filters or a different mood.", false, true);
  }
  return found.length;
}

/* One bounded live attempt for a fresh search: up to
   MAX_PAGES_PER_RUN pages through the fast getter (≤4s each,
   no queue, no retries). Resolves to null when the API yields
   nothing usable — hang, error and empty all land there. */
async function fetchLiveResults(spec) {
  const results = [];
  const seenIds = new Set();
  let page = 1;
  let hasNextPage = false;
  for (let fetched = 0; fetched < MAX_PAGES_PER_RUN; fetched++) {
    const json = await apiGetFast(buildQuery(spec, page), LIVE_TIMEOUT_MS);
    const pageData = (json.data || []).filter(a =>
      isSafe(a) && lengthMatches(a, spec) && !spec.excludeMalIds.includes(a.mal_id) &&
      !(spec.similarName && normalizeTitleText(titleOf(a)) === normalizeTitleText(spec.similarName)));
    const fresh = pageData.filter(a => !seenIds.has(a.mal_id));
    fresh.forEach(a => seenIds.add(a.mal_id));
    results.push(...fresh);
    hasNextPage = Boolean(json.pagination && json.pagination.has_next_page);
    page += 1;
    if (results.length >= 10 || !hasNextPage) break;
  }
  if (!results.length) return null;
  return { results, seenIds, nextPage: page, hasNextPage };
}

/* Background enhancement for a fresh search — fire and forget.
   (a) If the bulk catalogue hadn't landed when the local results
       were painted, repaint with the full pool when it arrives.
   (b) Try the live API in parallel; swap its results in only if
       they arrive fast and this search is still the current one.
   Neither path ever clears what's on screen or shows a spinner,
   and the local results are never replaced by a loading state. */
function enhanceSearchInBackground(spec, token, statusEl) {
  if (!bulkEntries) {
    ensureBulkCatalogue().then(() => {
      if (token !== searchSeq || liveSwapToken === token || !bulkEntries) return;
      renderLocalResults(spec, statusEl);
      updateLoadMore();
    }).catch(() => {});
  }
  fetchLiveResults(spec).then(live => {
    if (!live || token !== searchSeq) return;
    liveSwapToken = token;
    state.results = live.results;
    state.seenIds = live.seenIds;
    state.nextPage = live.nextPage;
    state.hasNextPage = live.hasNextPage;
    state.renderLimit = PAGE_SIZE;
    if (spec.shuffle) shuffleInPlace(state.results);
    renderCards();
    setStatus(statusEl, "", false);
    updateLoadMore();
  }).catch(() => { /* local results stay — a failed live attempt is silent */ });
}

async function runSearch(spec, { append = false } = {}) {
  if (append) return runAppendLive(spec);
  if (state.loading) return;
  const token = ++searchSeq;

  state.spec = spec;
  state.results = [];
  state.renderLimit = PAGE_SIZE;
  state.seenIds = new Set();
  state.nextPage = 1;
  state.hasNextPage = false;
  showResultsView(spec);
  const statusEl = document.getElementById("results-status");

  /* Local first: paint the built-in catalogue's answer now —
     fully synchronous, so no spinner ever gets to show. */
  renderLocalResults(spec, statusEl);
  updateLoadMore();

  /* Then enhance in the background (bulk pool + live API). */
  enhanceSearchInBackground(spec, token, statusEl);
}

/* Load More for live results: fetch the next page(s) through
   the same bounded getter. A hang or failure simply keeps
   what's already on screen. */
async function runAppendLive(spec) {
  if (state.loading) return;
  const token = ++searchSeq; // supersedes any pending live swap
  state.loading = true;
  setBusy(true);
  const statusEl = document.getElementById("results-status");
  try {
    const before = state.results.length;
    let pagesThisRun = 0;
    while (pagesThisRun < MAX_PAGES_PER_RUN) {
      const json = await apiGetFast(buildQuery(spec, state.nextPage), LIVE_TIMEOUT_MS);
      if (token !== searchSeq) return; // a newer interaction took over
      const pageData = (json.data || []).filter(a =>
        isSafe(a) && lengthMatches(a, spec) && !spec.excludeMalIds.includes(a.mal_id));
      const fresh = pageData.filter(a => !state.seenIds.has(a.mal_id));
      fresh.forEach(a => state.seenIds.add(a.mal_id));
      state.results.push(...fresh);
      // An explicit Load More run paints everything it fetched.
      state.renderLimit = state.results.length;
      state.hasNextPage = Boolean(json.pagination && json.pagination.has_next_page);
      state.nextPage += 1;
      pagesThisRun += 1;
      renderCards();
      if (state.results.length - before >= 10 || !state.hasNextPage) break;
    }
  } catch (err) {
    /* keep what's on screen — the button stays for another try */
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
  // Chunked painting: only the first `renderLimit` results become
  // DOM nodes — a fallback search can match thousands of entries,
  // and painting them all would freeze a phone. The Load More
  // button reveals the next chunk straight from memory.
  const list = state.results.slice(0, state.renderLimit);
  for (const anime of list) wrap.appendChild(cardElement(anime));
}

function cardElement(anime) {
  const card = el("article", "card");
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", titleOf(anime));

  const poster = el("div", "card-poster");
  const src = posterOf(anime);
  if (src) {
    const img = document.createElement("img");
    img.alt = titleOf(anime) + " poster";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    // If the poster CDN fails, swap back to the gradient poster
    // instead of showing a broken image. (Handler is attached
    // before `src` is set so a cached failure is caught too.)
    img.addEventListener("error", () => {
      img.remove();
      paintGradientPoster(poster, anime);
    });
    img.src = src;
    poster.appendChild(img);
  } else {
    // No poster available: a CSS-gradient poster with the
    // title's initial — no external image needed.
    paintGradientPoster(poster, anime);
  }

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
let modalTitleText = ""; // display title of the entry currently open in the modal (for the copy button)
function openModal(anime) {
  searchSeq++; // opening a card cancels any pending live swap
  modalTitleText = titleOf(anime);
  document.getElementById("modal-title").textContent = modalTitleText;
  document.getElementById("modal-title-jp").textContent = anime.title_japanese || "";
  const img = document.getElementById("modal-img");
  const src = posterOf(anime);
  const media = document.querySelector(".modal-media");
  if (src) {
    // Same dead-link guard as the cards: if the poster fails to
    // load, fall back to the gradient header rather than a
    // broken image. (Handler set before `src`.)
    img.onerror = () => {
      img.onerror = null;
      img.removeAttribute("src");
      img.style.display = "none";
      if (media) media.style.background = fallbackGradient(anime);
    };
    img.referrerPolicy = "no-referrer";
    img.src = src;
    img.style.display = "";
    if (media) media.style.background = "";
  } else {
    img.onerror = null;
    // No artwork available — gradient header instead.
    img.removeAttribute("src");
    img.style.display = "none";
    if (media) media.style.background = fallbackGradient(anime);
  }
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
  // The note under the button only makes sense when the button shows.
  const note = document.querySelector(".modal-note");
  if (note) note.hidden = link.hidden;

  modalBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeModal() {
  modalBackdrop.hidden = true;
  document.getElementById("modal-iframe").removeAttribute("src"); // stop playback
  document.body.style.overflow = "";
}

/* ---------- Copy-name button (detail modal) ----------
   One tap copies the open entry's display (English) title so the
   visitor can paste it into any anime site's search. Feedback is
   a transient check-mark state on the button itself (~1.5 s) —
   no permanent text is added to the page. */
const COPY_CHECK_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) { /* fall through to the legacy path */ }
  }
  // Fallback for older Android WebViews without the async clipboard API.
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch (e) {
    return false;
  }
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
  // Visible when there is another live page to fetch OR more
  // already-loaded results waiting to be painted (chunked cards).
  btn.hidden = !((state.hasNextPage || state.renderLimit < state.results.length)
    && state.results.length > 0);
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
  searchSeq++; // leaving the results cancels any pending live swap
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
      spec.sub = "Matched to what you described.";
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
      searchSeq++; // reshuffling cancels any pending live swap
      shuffleInPlace(state.results);
      renderCards();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  document.getElementById("load-more-btn").addEventListener("click", () => {
    if (state.loading) return;
    if (state.renderLimit < state.results.length) {
      // More results are already in memory (chunked rendering) —
      // reveal the next page of cards instantly, no network needed.
      searchSeq++; // browsing local results cancels any pending live swap
      state.renderLimit = Math.min(state.results.length, state.renderLimit + PAGE_SIZE);
      renderCards();
      updateLoadMore();
      return;
    }
    if (state.spec) runSearch(state.spec, { append: true });
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  const copyBtn = document.getElementById("modal-copy-btn");
  if (copyBtn) {
    const copyIcon = copyBtn.innerHTML;
    let copyTimer = null;
    copyBtn.addEventListener("click", async (e) => {
      e.stopPropagation(); // a copy tap must never reach modal/card handlers
      if (!modalTitleText) return;
      const ok = await copyTextToClipboard(modalTitleText);
      if (!ok) return;
      copyBtn.classList.add("copied");
      copyBtn.innerHTML = COPY_CHECK_SVG;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyBtn.classList.remove("copied");
        copyBtn.innerHTML = copyIcon;
      }, 1500);
    });
  }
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

/* ================================================================
   WEBSITE RATINGS — visitors rate AniMood itself (1–5 stars,
   optional name + comment). Stored server-side in Netlify Blobs
   via /api/rate + /api/ratings (see netlify/functions/api.mts).
   One rating per anonymous visitorId; re-rating replaces it.
   If the API is unreachable the section says so honestly and
   never invents numbers. All rendering is textContent-only.
   ================================================================ */
const VISITOR_KEY = "animood_visitor_id";
const RATED_KEY = "animood_my_rating";
function createUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
function getVisitorId() {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const id = createUuid();
    localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch (e) {
    // Storage unavailable (private mode): a per-session id still
    // satisfies the API.
    return createUuid();
  }
}

const ratingState = { selected: 0, submitting: false, loaded: false };
function starString(n) { return "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n); }

function renderRatingsSummary(data) {
  const box = document.getElementById("rate-summary");
  const recent = document.getElementById("rate-recent");
  if (!box) return;
  box.replaceChildren();
  recent.replaceChildren();
  if (!data || typeof data.count !== "number") {
    box.appendChild(el("p", "rate-unavailable",
      "Ratings are unavailable right now — please check back later."));
    return;
  }
  ratingState.loaded = true;
  if (data.count === 0) {
    box.appendChild(el("p", "rate-empty",
      "No ratings yet — be the first to rate AniMood! ⭐"));
  } else {
    const avg = typeof data.average === "number" ? data.average : 0;
    const line = el("p", "rate-avg");
    line.appendChild(el("span", "rate-avg-stars", starString(Math.round(avg))));
    line.appendChild(el("span", "rate-avg-num", `${avg.toFixed(1)} / 5`));
    box.appendChild(line);
    box.appendChild(el("p", "rate-count",
      `from ${data.count} ${data.count === 1 ? "visitor" : "visitors"}`));
  }
  for (const r of (Array.isArray(data.recent) ? data.recent : [])) {
    const item = el("div", "rate-comment");
    const head = el("p", "rate-comment-head");
    head.appendChild(el("span", "rate-comment-stars", starString(r.stars || 0)));
    head.appendChild(el("span", "rate-comment-name", r.name || "Anonymous fan"));
    item.appendChild(head);
    if (r.comment) item.appendChild(el("p", "rate-comment-text", r.comment));
    recent.appendChild(item);
  }
}

async function loadRatings() {
  try {
    const res = await fetch("/api/ratings", { headers: { "Accept": "application/json" } });
    if (!res.ok) throw new Error("HTTP_" + res.status);
    renderRatingsSummary(await res.json());
  } catch (e) {
    renderRatingsSummary(null);
  }
}

function paintStarPicker() {
  document.querySelectorAll(".star-btn").forEach(btn => {
    const v = Number(btn.dataset.value);
    btn.classList.toggle("on", v <= ratingState.selected);
    btn.setAttribute("aria-checked", v === ratingState.selected ? "true" : "false");
  });
  const mine = document.getElementById("rate-mine");
  if (mine) {
    mine.textContent = ratingState.selected
      ? `Your rating: ${starString(ratingState.selected)} — tap again or submit to change it anytime.`
      : "";
  }
}

function initRatings() {
  const form = document.getElementById("rate-form");
  if (!form) return;
  try {
    const prev = Number(localStorage.getItem(RATED_KEY));
    if (prev >= 1 && prev <= 5) ratingState.selected = prev;
  } catch (e) { /* storage unavailable — picker just starts empty */ }
  document.querySelectorAll(".star-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      ratingState.selected = Number(btn.dataset.value);
      paintStarPicker();
    });
  });
  paintStarPicker();
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const status = document.getElementById("rate-status");
    if (ratingState.submitting) return;
    if (!ratingState.selected) {
      setStatus(status, "Tap a star first — how many does AniMood deserve? ⭐", false, true);
      return;
    }
    ratingState.submitting = true;
    const submitBtn = document.getElementById("rate-submit");
    if (submitBtn) submitBtn.disabled = true;
    setStatus(status, "Saving your rating…", true);
    try {
      const name = document.getElementById("rate-name").value.trim().slice(0, 40);
      const comment = document.getElementById("rate-comment-input").value.trim().slice(0, 300);
      const res = await fetch("/api/rate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          stars: ratingState.selected,
          name: name || undefined,
          comment: comment || undefined,
          visitorId: getVisitorId(),
        }),
      });
      if (!res.ok) throw new Error("HTTP_" + res.status);
      await res.json().catch(() => null);
      try { localStorage.setItem(RATED_KEY, String(ratingState.selected)); } catch (err) {}
      setStatus(status, "Shukriya! Your rating is in. 💜", false);
      loadRatings();
    } catch (err) {
      setStatus(status, "Ratings are unavailable right now — your rating couldn't be saved. Please try again later.", false, true);
    } finally {
      ratingState.submitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });
  loadRatings();
}

/* ---------- Init ---------- */
renderMoodChips();
initRatings();
initControls();
initParticles();
initCursorGlow();
loadGenreMap(); // warm up the genre list in the background (queued + cached)
// Warm up the bulk offline catalogue once the page is idle, so a
// fallback search never has to wait for it. Purely opportunistic:
// if it fails, on-demand loading in applyLocalFallback retries.
if (typeof window.requestIdleCallback === "function") {
  window.requestIdleCallback(() => { ensureBulkCatalogue(); }, { timeout: 5000 });
} else {
  setTimeout(() => { ensureBulkCatalogue(); }, 3000);
}
