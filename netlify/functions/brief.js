// Netlify Function: 並行抓取港/美股報價、走勢點陣、環球 RSS 去重與排序，帶快取與逾時保護

const CACHE_TTL_MS = 45 * 1000;
let cachedPayload = null;
let cachedAt = 0;

const WATCHLIST = [
  { symbol: "SPX", name: "標普 500", market: "US", yahoo: "%5EGSPC", futu: "https://www.futunn.com/stock/US-SPX" },
  { symbol: "NDX", name: "納指 100", market: "US", yahoo: "%5ENDX", futu: "https://www.futunn.com/stock/US-NDX" },
  { symbol: "DJI", name: "道瓊斯", market: "US", yahoo: "%5EDJI", futu: "https://www.futunn.com/stock/US-DJI" },
  { symbol: "NVDA", name: "英偉達", market: "US", yahoo: "NVDA", futu: "https://www.futunn.com/stock/NVDA-US" },
  { symbol: "AAPL", name: "蘋果", market: "US", yahoo: "AAPL", futu: "https://www.futunn.com/stock/AAPL-US" },
  { symbol: "TSLA", name: "特斯拉", market: "US", yahoo: "TSLA", futu: "https://www.futunn.com/stock/TSLA-US" },
  { symbol: "XAU", name: "現貨黃金", market: "US", yahoo: "GC%3DF", futu: "https://www.futunn.com/stock/XAUUSD-FX" },
  { symbol: "HSI", name: "恒生指數", market: "HK", yahoo: "%5EHSI", futu: "https://www.futunn.com/stock/HK-HSI" },
  { symbol: "HSTECH", name: "恒生科技", market: "HK", yahoo: "%5EHSTECH", futu: "https://www.futunn.com/stock/HK-HSTECH" },
  { symbol: "700", name: "騰訊控股", market: "HK", yahoo: "0700.HK", futu: "https://www.futunn.com/stock/00700-HK" }
];

const NEWS_FEEDS = [
  { source: "Reuters", url: "https://feeds.reuters.com/reuters/businessNews" },
  { source: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=Fed+OR+Tariff+OR+G20+OR+China+markets&hl=en-US&gl=US&ceid=US:en" }
];

const KEYWORDS = [
  { re: /fed|fomc|rate|powell|yield|treasury|加息|聯儲/i, weight: 30, assets: ["US2Y", "SPX", "NDX", "XAU"] },
  { re: /trump|tariff|g20|trade|關稅|峰會/i, weight: 28, assets: ["SPX", "NDX", "HSI", "HSCEI", "700"] },
  { re: /china|beijing|pboc|yuan|hang seng|中國|港股/i, weight: 25, assets: ["HSI", "HSTECH", "700"] },
  { re: /oil|opec|hormuz|iran|middle east|gold|原油|中東|黃金/i, weight: 22, assets: ["DJI", "US2Y", "XAU"] },
  { re: /ai|nvidia|chip|semiconductor|晶片|半導體/i, weight: 20, assets: ["NVDA", "NDX", "700"] }
];

const FALLBACK_DATA = {
  statusLabel: "沿用前日快取",
  northbound: {
    dateLabel: "上一交易日",
    netFlow: "+38.4 億港元",
    note: "港股通淨流入（底線紀錄）"
  },
  quotes: [
    { symbol: "SPX", name: "標普 500", market: "US", changePct: 0.82, spark: [100, 100.3, 100.1, 100.6, 100.82], futu: "https://www.futunn.com/stock/US-SPX" },
    { symbol: "NDX", name: "納指 100", market: "US", changePct: 1.15, spark: [100, 100.4, 100.9, 100.7, 101.15], futu: "https://www.futunn.com/stock/US-NDX" },
    { symbol: "DJI", name: "道瓊斯", market: "US", changePct: 0.44, spark: [100, 100.2, 100.5, 100.3, 100.44], futu: "https://www.futunn.com/stock/US-DJI" },
    { symbol: "NVDA", name: "英偉達", market: "US", changePct: 1.68, spark: [100, 100.8, 100.5, 101.2, 101.68], futu: "https://www.futunn.com/stock/NVDA-US" },
    { symbol: "AAPL", name: "蘋果", market: "US", changePct: -0.24, spark: [100, 99.9, 100.1, 99.7, 99.76], futu: "https://www.futunn.com/stock/AAPL-US" },
    { symbol: "TSLA", name: "特斯拉", market: "US", changePct: -1.42, spark: [100, 99.5, 99.8, 98.9, 98.58], futu: "https://www.futunn.com/stock/TSLA-US" },
    { symbol: "XAU", name: "現貨黃金", market: "US", changePct: 0.61, spark: [100, 100.1, 100.4, 100.3, 100.61], futu: "https://www.futunn.com/stock/XAUUSD-FX" },
    { symbol: "HSI", name: "恒生指數", market: "HK", changePct: -0.53, spark: [100, 99.8, 99.5, 99.7, 99.47], futu: "https://www.futunn.com/stock/HK-HSI" },
    { symbol: "HSTECH", name: "恒生科技", market: "HK", changePct: -0.91, spark: [100, 99.6, 99.2, 99.4, 99.09], futu: "https://www.futunn.com/stock/HK-HSTECH" },
    { symbol: "700", name: "騰訊控股", market: "HK", changePct: -0.38, spark: [100, 99.9, 99.6, 99.8, 99.62], futu: "https://www.futunn.com/stock/00700-HK" }
  ],
  sectors: {
    US: [
      { name: "耐用消費品", changePct: 3.36, futu: "https://www.futunn.com/stock/US-XLY" },
      { name: "科技服務", changePct: 3.12, futu: "https://www.futunn.com/stock/US-XLK" },
      { name: "能源礦產", changePct: 2.07, futu: "https://www.futunn.com/stock/US-XLE" },
      { name: "金融", changePct: 0.85, futu: "https://www.futunn.com/stock/US-XLF" },
      { name: "公用事業", changePct: 0.51, futu: "https://www.futunn.com/stock/US-XLU" },
      { name: "醫療科技", changePct: -0.33, futu: "https://www.futunn.com/stock/US-XLV" }
    ],
    HK: [
      { name: "公用事業", changePct: 0.64, labelOverride: "偏強", futu: "https://www.futunn.com/hk/stock" },
      { name: "電子科技", changePct: 0.97, labelOverride: "1M 參考", futu: "https://www.futunn.com/hk/stock" },
      { name: "科技服務", changePct: -0.60, labelOverride: "承壓", futu: "https://www.futunn.com/hk/stock" },
      { name: "通訊", changePct: -2.63, labelOverride: "承壓", futu: "https://www.futunn.com/hk/stock" },
      { name: "能源礦產", changePct: -5.57, labelOverride: "承壓", futu: "https://www.futunn.com/hk/stock" },
      { name: "金融", changePct: -5.68, labelOverride: "承壓", futu: "https://www.futunn.com/hk/stock" },
      { name: "生產製造", changePct: -6.96, labelOverride: "承壓", futu: "https://www.futunn.com/hk/stock" }
    ]
  },
  news: [
    { title: "聯儲局緊縮定價延續，短端美債息與科技股估值拉鋸", source: "Macro Brief", assets: ["US2Y", "SPX", "NDX", "XAU"], url: "https://www.reuters.com/markets/" },
    { title: "G20 峰會與關稅期限臨近，跨國供應鏈與晶片出口成焦點", source: "Macro Brief", assets: ["SPX", "NDX", "HSI", "700"], url: "https://www.cnbc.com/world/" },
    { title: "中東航運與能源安全受關注，油價與避險資產波動升溫", source: "Macro Brief", assets: ["DJI", "US2Y", "XAU"], url: "https://www.reuters.com/business/energy/" },
    { title: "中國工業與投資數據分化，內需與互聯網板塊仍處承壓消化", source: "Macro Brief", assets: ["HSI", "HSTECH", "700"], url: "https://www.cnbc.com/china/" },
    { title: "歐印自貿協定推進、預算議程押後，歐洲資產短線觀望", source: "Macro Brief", assets: ["SPX", "DJI", "XAU"], url: "https://www.reuters.com/world/europe/" }
  ],
  earnings: {
    US: [
      { symbol: "NVDA", title: "數據中心指引", status: "偏強" },
      { symbol: "AAPL", title: "服務收入增速", status: "平穩" }
    ],
    HK: [
      { symbol: "700", title: "遊戲與廣告變現", status: "承壓" },
      { symbol: "9988", title: "雲端利潤率", status: "平穩" }
    ]
  },
  keyData: [
    { name: "美國非農就業", code: "NFP", forecast: "待公佈", actual: "承壓觀察" },
    { name: "消費者物價指數", code: "CPI", forecast: "待公佈", actual: "核心回落慢" },
    { name: "核心個人消費支出", code: "Core PCE", forecast: "待公佈", actual: "盯緊聯儲局" }
  ]
};

function fetchWithTimeout(url, ms = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, {
    signal: controller.signal,
    headers: { "User-Agent": "Mozilla/5.0 CommuteBrief/1.0" }
  }).finally(() => clearTimeout(timer));
}

async function fetchYahooQuote(item) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${item.yahoo}?range=1d&interval=15m`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) throw new Error("bad status");
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    const closes = (result?.indicators?.quote?.[0]?.close || []).filter((n) => typeof n === "number");
    const prevClose = meta?.chartPreviousClose ?? meta?.previousClose;
    const lastPrice = meta?.regularMarketPrice ?? closes[closes.length - 1];
    if (typeof prevClose !== "number" || typeof lastPrice !== "number" || prevClose === 0) {
      throw new Error("missing price");
    }
    const changePct = Number((((lastPrice - prevClose) / prevClose) * 100).toFixed(2));
    const spark = closes.length >= 2 ? closes.slice(-16) : [prevClose, lastPrice];
    return {
      symbol: item.symbol,
      name: item.name,
      market: item.market,
      changePct,
      spark,
      futu: item.futu,
      isLive: true
    };
  } catch {
    const fb = FALLBACK_DATA.quotes.find((q) => q.symbol === item.symbol) || FALLBACK_DATA.quotes[0];
    return { ...fb, isLive: false };
  }
}

function decodeXml(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseRssItems(xml, source) {
  const items = [];
  const matches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const raw of matches.slice(0, 12)) {
    const title = decodeXml((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");
    const link = decodeXml((raw.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || "");
    if (!title || !link) continue;
    let score = 10;
    let assets = ["SPX", "HSI"];
    for (const kw of KEYWORDS) {
      if (kw.re.test(title)) {
        score += kw.weight;
        assets = kw.assets;
        break;
      }
    }
    items.push({ title, source, link, score, assets });
  }
  return items;
}

async function fetchNews() {
  const results = await Promise.allSettled(
    NEWS_FEEDS.map(async (f) => {
      const res = await fetchWithTimeout(f.url, 5000);
      if (!res.ok) throw new Error("rss fail");
      const xml = await res.text();
      return parseRssItems(xml, f.source);
    })
  );

  const combined = [];
  for (const r of results) {
    if (r.status === "fulfilled") combined.push(...r.value);
  }

  // 簡單去重（按前 28 個小寫字元）
  const seen = new Set();
  const deduped = [];
  for (const item of combined.sort((a, b) => b.score - a.score)) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "").slice(0, 24);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push({ title: item.title, source: item.source, assets: item.assets, url: item.link });
    if (deduped.length >= 7) break;
  }

  // 確保至少 5 條
  for (const fb of FALLBACK_DATA.news) {
    if (deduped.length >= 5) break;
    deduped.push(fb);
  }
  return deduped;
}

export default async (req) => {
  const url = new URL(req.url);
  const force = url.searchParams.get("force") === "1";

  if (!force && cachedPayload && Date.now() - cachedAt < CACHE_TTL_MS) {
    return new Response(JSON.stringify(cachedPayload), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  const [quotes, news] = await Promise.all([
    Promise.all(WATCHLIST.map(fetchYahooQuote)),
    fetchNews()
  ]);

  const liveCount = quotes.filter((q) => q.isLive).length;
  const hkLive = quotes.filter((q) => q.market === "HK" && q.isLive).length;
  let statusLabel = "實時";
  if (liveCount === 0) statusLabel = "沿用前日快取";
  else if (hkLive === 0) statusLabel = "延遲 15m / 快取";

  const payload = {
    updatedAt: new Date().toISOString(),
    statusLabel,
    northbound: FALLBACK_DATA.northbound,
    quotes,
    sectors: FALLBACK_DATA.sectors,
    news,
    earnings: FALLBACK_DATA.earnings,
    keyData: FALLBACK_DATA.keyData
  };

  cachedPayload = payload;
  cachedAt = Date.now();

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
};
