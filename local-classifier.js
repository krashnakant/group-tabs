// Fast, 100% offline, zero-cloud semantic keyword & feature classifier

const CATEGORY_KEYWORDS = {
  Dev: [
    "github", "gitlab", "bitbucket", "stackoverflow", "stackexchange", "console", "terminal",
    "debug", "code", "coding", "repo", "repository", "pull", "commit", "branch", "npm", "pypi",
    "docker", "kubernetes", "k8s", "aws", "cloud", "rust", "python", "javascript", "typescript",
    "react", "vue", "angular", "node", "api", "developer", "documentation", "linux", "server",
    "compiler", "sdk", "wasm", "webgpu", "database", "postgres", "sql", "redis", "graphql",
    "postman", "huggingface", "gist", "localhost", "127.0.0.1", "dev.to", "hashnode"
  ],
  Work: [
    "management", "project", "jira", "trello", "slack", "asana", "notion", "monday", "meeting",
    "zoom", "meet", "calendar", "email", "mail", "gmail", "outlook", "crm", "salesforce", "hq",
    "workspace", "office", "enterprise", "invoice", "hr", "workday", "bamboohr", "confluence",
    "linear", "clickup", "basecamp", "miro", "figma", "loom", "teams", "sheets", "excel"
  ],
  Social: [
    "twitter", "x.com", "linkedin", "reddit", "facebook", "instagram", "threads", "mastodon",
    "bluesky", "discord", "telegram", "whatsapp", "message", "chat", "forum", "community",
    "tiktok", "snapchat", "pinterest", "tumblr", "discourse"
  ],
  Media: [
    "youtube", "netflix", "spotify", "twitch", "vimeo", "music", "video", "stream", "audio",
    "podcast", "soundcloud", "movie", "tv", "anime", "play", "hulu", "disney", "primevideo",
    "bandcamp", "apple music", "deezer", "sound", "watch"
  ],
  Shopping: [
    "amazon", "ebay", "store", "shop", "cart", "checkout", "price", "buy", "order", "product",
    "deal", "discount", "etsy", "walmart", "target", "aliexpress", "bestbuy", "shopify",
    "stripe", "paypal", "purchase", "sale"
  ],
  News: [
    "news", "nytimes", "bbc", "cnn", "reuters", "bloomberg", "techcrunch", "theverge", "article",
    "press", "journal", "post", "daily", "herald", "report", "wsj", "guardian", "medium",
    "substack", "feed", "magazine", "ycombinator", "hacker news"
  ],
  Docs: [
    "wiki", "docs", "documentation", "guide", "manual", "paper", "spec", "rfc", "book", "learn",
    "tutorial", "cheatsheet", "handbook", "reference", "drive", "pdf", "wikipedia", "arxiv",
    "mdn", "w3schools", "coursera", "udemy", "edx"
  ],
  Finance: [
    "bank", "chase", "wells", "crypto", "binance", "coinbase", "invest", "stock", "portfolio",
    "trade", "finance", "tax", "fidelity", "robinhood", "vanguard", "schwab", "credit", "card"
  ],
  Travel: [
    "flights", "hotel", "airbnb", "booking", "trip", "maps", "travel", "expedia", "airline",
    "vacation", "kayak", "flight", "hostel", "uber", "lyft"
  ],
};

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

export function classifyLocalTab(tab, knownCategories) {
  let hostname = "";
  let pathname = "";
  try {
    const u = new URL(tab.url);
    hostname = u.hostname.replace(/^www\./, "").toLowerCase();
    pathname = u.pathname.toLowerCase();
  } catch {}

  const titleTokens = tokenize(tab.title);
  const hostTokens = tokenize(hostname);
  const pathTokens = tokenize(pathname);
  const allTokens = new Set([...titleTokens, ...hostTokens, ...pathTokens]);

  const scores = {};
  for (const cat of knownCategories) {
    scores[cat] = 0;
  }

  for (const cat of knownCategories) {
    const keywords = CATEGORY_KEYWORDS[cat] ?? tokenize(cat);
    for (const kw of keywords) {
      if (hostname.includes(kw)) scores[cat] += 5.0;
      if (allTokens.has(kw)) scores[cat] += 2.0;
      else {
        for (const token of allTokens) {
          if (token.includes(kw) || kw.includes(token)) {
            scores[cat] += 0.8;
          }
        }
      }
    }
  }

  let bestCat = knownCategories[0] || "Other";
  let maxScore = -1;
  for (const [cat, score] of Object.entries(scores)) {
    if (score > maxScore) {
      maxScore = score;
      bestCat = cat;
    }
  }

  // If score is negligible, fallback to "Other" or last category
  if (maxScore <= 0.5) {
    if (knownCategories.includes("Other")) return "Other";
    return knownCategories[knownCategories.length - 1] || "Other";
  }

  return bestCat;
}

export function classifyLocalTabs(tabs, categories) {
  const known = [...categories];
  const out = {};
  for (const tab of tabs) {
    const category = classifyLocalTab(tab, known);
    (out[category] ??= []).push(tab.id);
  }
  return out;
}
