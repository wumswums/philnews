// Philnews daily generator.
// Calls Claude with a web-search tool, asks for structured JSON covering every
// section, then renders the full index.html from a single template.
//
// Usage:
//   ANTHROPIC_API_KEY=sk-... node scripts/generate.js
//
// Writes ./index.html in the repo root. On any failure, leaves the existing
// file untouched and exits non-zero.

import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "index.html");

const MODEL = process.env.PHILNEWS_MODEL || "claude-sonnet-4-6";

const SCHEMA_HINT = `
Return ONLY a single JSON object, no prose, no markdown. Schema:

{
  "date_human": "Wednesday, 15 April 2026",
  "tldr": [ { "text": "one sentence", "href": "#weather|#austria|#markets|#ai|#events|#trends|#good|#resto" }, ... 6-8 items ],
  "weather": {
    "vienna":   { "temp": "18°", "desc": "...", "rain": "Rain 10% · high 19° / low 9°" },
    "vorchdorf":{ "temp": "14°", "desc": "...", "rain": "..." },
    "pull": "one-line travel-oriented takeaway"
  },
  "austria": [ { "title":"german headline", "source":"Outlet · Ressort", "body":"2-3 sentence German summary" }, x5 ],
  "austria_pull": "one German line: 'Really need to see: ...'",
  "markets": {
    "tickers": [
      { "sym":"BTC/USD","px":"$72,340","change":"+2.1%","up":true,"href":"https://..." },
      { "sym":"AAPL","px":"$238.12","change":"+1.3%","up":true,"href":"https://finance.yahoo.com/quote/AAPL" },
      { "sym":"MSFT","px":"...","change":"-0.4%","up":false,"href":"https://finance.yahoo.com/quote/MSFT" }
    ],
    "news": [ { "title":"...","source":"Reuters","body":"2-3 sentences" }, x5 ],
    "bulls": [ { "sym":"NVDA","note":"short thesis","href":"https://finance.yahoo.com/quote/NVDA" }, x5 ],
    "bears": [ { "sym":"TSLA","note":"short thesis","href":"https://finance.yahoo.com/quote/TSLA" }, x5 ],
    "pull": "one line"
  },
  "ai": {
    "news": [ { "title":"...","source":"...","body":"..." }, x5 ],
    "pull": "one line"
  },
  "events": [
    { "month":"Apr","day":"18","dow":"Sat","cat":"Sport|Music|Concert|Art|Theater|Talk","title":"...","meta":"Venue · 17:00","href":"https://..." },
    ...7 items covering next 7 days starting today
  ],
  "events_pull": "one line",
  "good": [ { "title":"...","source":"...","body":"2-3 sentences, heartwarming" }, x5 ],
  "good_pull": "one line",
  "trends": {
    "intl": [ { "q":"Masters 2026" }, x10 ],
    "us":   [ { "q":"Tax day" },      x10 ],
    "de":   [ { "q":"Bundesliga" },   x10 ],
    "at":   [ { "q":"Rapid Sturm" },  x10 ]
  },
  "buzz": {
    "reddit": [ { "title":"...","meta":"r/technology · 38k","href":"https://www.reddit.com/..." }, x5 ],
    "x":      [ { "title":"...","meta":"Sports · 210k posts","href":"https://x.com/search?q=..." }, x5 ]
  },
  "buzz_pull": "one line",
  "restaurant": {
    "name":"Pramerl & the Wolf","url":"https://www.pramerl.at/","meta":"9., Pramergasse 21 · ...","note":"2-3 sentences, product-first natural-wine spirit, NO mention of 'Bruder'","pull":"one line","emoji":"🍷"
  }
}

Requirements:
- Austria headlines MUST be in German.
- Dates in events are the next 7 weekdays/weekends starting today in Vienna.
- All URLs must be plausible real links. Prefer official venue pages.
- No em dashes anywhere in the copy. Use commas or periods.
- Keep every "body" short, 2-3 sentences max.
- Do NOT mention "Bruder" in the restaurant card.
`;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function escAttr(s) { return esc(s); }

function renderTldr(items) {
  return items.map(it => `<li><a href="${escAttr(it.href)}">${esc(it.text)}</a></li>`).join("\n          ");
}
function renderFeed(items) {
  return items.map((it, i) => `
        <div class="feed-item">
          <div class="feed-head" onclick="togglePhil(this)">
            <div class="feed-num">${String(i+1).padStart(2,"0")}</div>
            <div style="flex:1"><div class="feed-title">${esc(it.title)}</div><div class="feed-src">${esc(it.source)}</div></div>
            <div class="feed-toggle">Read</div>
          </div>
          <div class="feed-reader">${esc(it.body)}</div>
        </div>`).join("");
}
function renderTickers(t) {
  return t.map(x => `<a class="ticker" href="${escAttr(x.href)}" target="_blank" rel="noopener"><div class="ticker-sym">${esc(x.sym)}</div><div class="ticker-px">${esc(x.px)}</div><div class="ticker-ch ${x.up?"up":"dn"}">${esc(x.change)}</div></a>`).join("\n        ");
}
function renderWatch(items, cls) {
  return items.map(it => `<li class="${cls}"><a href="${escAttr(it.href)}" target="_blank" rel="noopener"><span class="wsym">${esc(it.sym)}</span><span class="wnote">${esc(it.note)}</span></a></li>`).join("\n                ");
}
function renderEvents(items) {
  return items.map(ev => `
        <a class="event" href="${escAttr(ev.href)}" target="_blank" rel="noopener">
          <div class="cal"><div class="cal-m">${esc(ev.month)}</div><div class="cal-d">${esc(ev.day)}</div><div class="cal-dow">${esc(ev.dow)}</div></div>
          <div class="ev-body"><div class="ev-title"><span class="ev-cat">${esc(ev.cat)}</span>${esc(ev.title)}</div><div class="ev-meta">${esc(ev.meta)}</div></div>
        </a>`).join("");
}
function renderGood(items) {
  return items.map(it => `
      <div class="good-item">
        <div class="good-title">${esc(it.title)}</div>
        <div class="good-src">${esc(it.source)}</div>
        <div class="good-body">${esc(it.body)}</div>
      </div>`).join("");
}
function renderTrendPane(key, region, items) {
  const active = region === "intl" ? " active" : "";
  const geo = { intl:"", us:"US", de:"DE", at:"AT" }[region];
  return `<ul class="trends${active}" data-pane="${region}">
${items.map((it,i)=>`        <li><span class="rank">${String(i+1).padStart(2,"0")}</span><a href="https://trends.google.com/trends/explore?${geo?`geo=${geo}&`:""}q=${encodeURIComponent(it.q)}" target="_blank" rel="noopener">${esc(it.q)}</a></li>`).join("\n")}
      </ul>`;
}
function renderBuzz(items, kind) {
  return items.map(it => `<li><a href="${escAttr(it.href)}" target="_blank" rel="noopener">${esc(it.title)}</a><span class="buzz-meta">${esc(it.meta)}</span></li>`).join("\n            ");
}

function renderHtml(d) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Philnews</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
  :root{--ink:#1f1f1f;--ink-2:#4a4a4a;--muted:#8a8a8a;--line:#ececec;--bg:#fff;--surface:#fff;--surface-2:#fafafa;--accent:#ff5a36;--accent-soft:#fff1ec;--success:#0a8a5c;--success-soft:#e8f6ef;--danger:#c43b3b;--danger-soft:#fdeaea;--good:#1b7f4a;--good-soft:#eaf6ef;--radius:12px;--radius-sm:8px;--shadow-sm:0 1px 2px rgba(0,0,0,0.04)}
  *{box-sizing:border-box} html,body{margin:0;padding:0}
  body{background:var(--surface-2);color:var(--ink);font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.55;-webkit-font-smoothing:antialiased}
  a{color:inherit}
  .topbar{background:var(--bg);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:10}
  .topbar-inner{max-width:1200px;margin:0 auto;padding:0 28px;height:60px;display:flex;align-items:center;gap:32px}
  .brand{font-weight:800;font-size:20px;letter-spacing:-0.02em;display:flex;align-items:center;gap:8px}
  .brand-dot{width:10px;height:10px;border-radius:50%;background:var(--accent)}
  .nav{display:flex;gap:4px;flex:1}
  .nav a{color:var(--ink-2);text-decoration:none;font-weight:500;font-size:14px;padding:8px 12px;border-radius:8px}
  .nav a:hover{background:var(--surface-2);color:var(--ink)}
  .date{color:var(--muted);font-size:13px}
  .wrap{max-width:1200px;margin:0 auto;padding:28px}
  .hero{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:24px;gap:24px;flex-wrap:wrap}
  h1{font-size:30px;font-weight:800;letter-spacing:-0.02em;margin:0 0 6px}
  .sub{color:var(--muted);font-size:14px}
  .grid{display:grid;grid-template-columns:repeat(12,1fr);gap:20px}
  .col-12{grid-column:span 12}.col-8{grid-column:span 8}.col-6{grid-column:span 6}.col-4{grid-column:span 4}
  @media (max-width:900px){.col-8,.col-6,.col-4{grid-column:span 12}}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px;box-shadow:var(--shadow-sm)}
  .card h2{font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);margin:0 0 14px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:10px}
  .card h2 .h-actions a{font-size:11px;color:var(--accent);text-decoration:none;font-weight:600;letter-spacing:0}
  .tldr-card{background:linear-gradient(180deg,var(--accent-soft) 0%,#fff 60%);border-color:#ffd8c8}
  .tldr-title{font-size:13px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:0.08em;margin-bottom:10px}
  .tldr ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,1fr);gap:8px 20px}
  .tldr li a{display:block;padding:6px 0;border-bottom:1px dashed var(--line);font-size:13px;color:var(--ink);text-decoration:none}
  .tldr li a:hover{color:var(--accent)}
  .weather{display:grid;grid-template-columns:1fr 1fr;gap:16px}
  .wx{padding:14px;border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--surface-2)}
  .wx-city{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:0.06em;font-weight:600}
  .wx-temp{font-size:32px;font-weight:800;margin:4px 0}
  .wx-desc{font-size:13px;color:var(--ink-2)}
  .wx-rain{margin-top:6px;font-size:12px;color:var(--accent);font-weight:600}
  .wx-links{margin-top:14px;display:flex;gap:12px;flex-wrap:wrap;font-size:12px}
  .wx-links a{color:var(--accent);text-decoration:none;font-weight:600}
  .feed{display:flex;flex-direction:column}
  .feed-item{border-bottom:1px solid var(--line);padding:10px 0}
  .feed-item:last-child{border-bottom:none}
  .feed-head{cursor:pointer;display:flex;gap:10px;align-items:flex-start}
  .feed-num{font-size:11px;font-weight:700;color:var(--muted);min-width:18px;padding-top:2px}
  .feed-title{font-size:14px;font-weight:600;line-height:1.35;flex:1}
  .feed-src{font-size:11px;color:var(--muted);margin-top:2px}
  .feed-toggle{color:var(--accent);font-size:11px;font-weight:700;letter-spacing:0.04em;user-select:none}
  .feed-reader{display:none;margin-top:10px;padding:12px 14px;background:var(--surface-2);border-radius:var(--radius-sm);font-size:13px;color:var(--ink-2);line-height:1.6}
  .feed-item.open .feed-reader{display:block}
  .feed-item.open .feed-toggle::after{content:' ▾'}
  .feed-toggle::after{content:' ▸'}
  .tickers{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px}
  .ticker{padding:12px;border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--surface-2);text-decoration:none;color:inherit;display:block;transition:border-color .15s}
  .ticker:hover{border-color:var(--accent)}
  .ticker-sym{font-size:11px;color:var(--muted);font-weight:700;letter-spacing:0.06em}
  .ticker-px{font-size:18px;font-weight:800;margin-top:2px}
  .ticker-ch{font-size:12px;font-weight:600}
  .ticker-ch.up{color:var(--success)}.ticker-ch.dn{color:var(--danger)}
  .watch{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .watch h3{font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:var(--muted);margin:0 0 8px;font-weight:700}
  .watch h3.bull{color:var(--success)}.watch h3.bear{color:var(--danger)}
  .watch ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}
  .watch li{padding:8px 10px;border-radius:6px;font-size:12px}
  .watch li.bull{background:var(--success-soft)}.watch li.bear{background:var(--danger-soft)}
  .watch li a{color:inherit;text-decoration:none;display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%}
  .watch .wsym{font-weight:800}
  .watch .wnote{color:var(--ink-2);font-size:11px;text-align:right;flex:1}
  .events{display:flex;flex-direction:column;gap:10px}
  .event{display:flex;gap:14px;align-items:stretch;padding:10px;border:1px solid var(--line);border-radius:var(--radius-sm);text-decoration:none;color:inherit;transition:border-color .15s}
  .event:hover{border-color:var(--accent)}
  .cal{min-width:58px;width:58px;text-align:center;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.05);display:flex;flex-direction:column}
  .cal-m{background:var(--accent);color:#fff;font-size:10px;font-weight:800;letter-spacing:0.1em;padding:3px 0;text-transform:uppercase;border-bottom:1px solid rgba(0,0,0,0.08)}
  .cal-d{font-size:22px;font-weight:800;line-height:1.1;padding:4px 0 0;color:var(--ink)}
  .cal-dow{font-size:9px;color:var(--muted);text-transform:uppercase;letter-spacing:0.1em;padding:0 0 5px;font-weight:700}
  .ev-body{flex:1}
  .ev-title{font-weight:700;font-size:14px;line-height:1.3}
  .ev-meta{font-size:12px;color:var(--muted);margin-top:2px}
  .ev-cat{display:inline-block;font-size:10px;background:var(--accent-soft);color:var(--accent);padding:2px 6px;border-radius:4px;font-weight:700;letter-spacing:0.04em;margin-right:6px;text-transform:uppercase}
  .tabs{display:flex;gap:4px;margin-bottom:12px;border-bottom:1px solid var(--line)}
  .tab{padding:6px 10px;cursor:pointer;font-size:12px;font-weight:600;color:var(--muted);border-bottom:2px solid transparent;margin-bottom:-1px}
  .tab.active{color:var(--accent);border-color:var(--accent)}
  .trends{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;display:none}
  .trends.active{display:grid}
  .trends li{font-size:13px;padding:4px 0;border-bottom:1px dashed var(--line);display:flex;gap:8px;align-items:baseline}
  .trends li a{color:var(--ink);text-decoration:none;flex:1}
  .trends li a:hover{color:var(--accent)}
  .trends .rank{color:var(--muted);font-weight:700;font-size:11px;min-width:18px}
  .buzz{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .buzz h3{font-size:11px;text-transform:uppercase;letter-spacing:0.06em;margin:0 0 10px;font-weight:700;display:flex;align-items:center;gap:8px}
  .buzz-ic{width:18px;height:18px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800}
  .buzz-ic.rd{background:#ff4500}.buzz-ic.x{background:#000}
  .buzz ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:7px}
  .buzz li{font-size:12.5px;line-height:1.35;padding:6px 0;border-bottom:1px dashed var(--line)}
  .buzz li a{color:var(--ink);text-decoration:none}
  .buzz li a:hover{color:var(--accent)}
  .buzz-meta{display:block;color:var(--muted);font-size:11px;margin-top:2px}
  .good-card{background:linear-gradient(180deg,var(--good-soft) 0%,#fff 70%);border-color:#c7e6d4}
  .good-card h2{color:var(--good)}
  .good-item{padding:10px 0;border-bottom:1px dashed #cfe6d7}
  .good-item:last-child{border-bottom:none}
  .good-title{font-weight:700;font-size:14px;line-height:1.3}
  .good-src{font-size:11px;color:var(--muted);margin-top:2px}
  .good-body{font-size:13px;color:var(--ink-2);margin-top:4px}
  .resto{display:flex;gap:16px;align-items:flex-start}
  .resto-emoji{font-size:40px;line-height:1}
  .resto-name{font-size:18px;font-weight:800}
  .resto-meta{font-size:12px;color:var(--muted);margin:2px 0 8px}
  .resto-note{font-size:13px;color:var(--ink-2)}
  .pullq{margin-top:14px;padding:10px 12px;background:var(--accent-soft);border-left:3px solid var(--accent);border-radius:4px;font-size:12.5px;color:var(--ink-2);font-style:italic}
  .footer{text-align:center;color:var(--muted);font-size:12px;padding:28px 0}
  @media (prefers-color-scheme: dark){
    :root{
      --ink:#e8e8e8;--ink-2:#a8a8a8;--muted:#707070;--line:#2a2a2a;
      --bg:#111;--surface:#181818;--surface-2:#0e0e0e;
      --accent-soft:#2a1812;
      --success-soft:#12261c;
      --danger-soft:#2a1616;
      --warn-soft:#2a2010;
      --good-soft:#12261c;
      --shadow-sm:0 1px 2px rgba(0,0,0,0.3);
    }
    .tldr-card{background:linear-gradient(180deg,var(--accent-soft) 0%,var(--surface) 60%);border-color:#3a2218}
    .good-card{background:linear-gradient(180deg,var(--good-soft) 0%,var(--surface) 70%);border-color:#1e3a2a}
    .good-item{border-bottom-color:#1e3a2a}
    .cal{background:var(--surface);box-shadow:0 1px 2px rgba(0,0,0,0.3)}
    .cal-m{border-bottom-color:rgba(255,255,255,0.08)}
    .buzz-ic.x{background:#fff;color:#000}
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand"><span class="brand-dot"></span>Philnews</div>
    <nav class="nav">
      <a href="#tldr">TL;DR</a>
      <a href="#weather">Weather</a>
      <a href="#austria">Austria</a>
      <a href="#markets">Markets</a>
      <a href="#ai">AI &amp; Tech</a>
      <a href="#events">Events</a>
      <a href="#trends">Trends</a>
      <a href="#good">Good news</a>
      <a href="#resto">Restaurant</a>
    </nav>
    <div class="date" id="today">${esc(d.date_human || "")}</div>
  </div>
</header>
<main class="wrap">
  <section class="hero">
    <div>
      <h1>Good morning, Philipp.</h1>
      <div class="sub">Your 7 AM digest. Weekdays only. Made for reading.</div>
    </div>
  </section>
  <section class="grid">

    <div class="col-12 card tldr-card" id="tldr">
      <div class="tldr-title">TL;DR &mdash; what you actually need today</div>
      <div class="tldr"><ul>
          ${renderTldr(d.tldr || [])}
      </ul></div>
    </div>

    <div class="col-6 card" id="weather">
      <h2>Weather</h2>
      <div class="weather">
        <div class="wx"><div class="wx-city">Vienna</div><div class="wx-temp">${esc(d.weather?.vienna?.temp)}</div><div class="wx-desc">${esc(d.weather?.vienna?.desc)}</div><div class="wx-rain">${esc(d.weather?.vienna?.rain)}</div></div>
        <div class="wx"><div class="wx-city">Vorchdorf</div><div class="wx-temp">${esc(d.weather?.vorchdorf?.temp)}</div><div class="wx-desc">${esc(d.weather?.vorchdorf?.desc)}</div><div class="wx-rain">${esc(d.weather?.vorchdorf?.rain)}</div></div>
      </div>
      <div class="wx-links">
        <a href="https://www.ventusky.com/?p=48.2;16.37;9&l=temperature-2m" target="_blank" rel="noopener">Ventusky radar &rarr;</a>
        <a href="https://www.meteoblue.com/en/weather/week/vienna_austria_2761369" target="_blank" rel="noopener">Vienna 7-day &rarr;</a>
        <a href="https://www.meteoblue.com/en/weather/week/vorchdorf_austria_2762372" target="_blank" rel="noopener">Vorchdorf 7-day &rarr;</a>
        <a href="https://www.zamg.ac.at/cms/de/wetter" target="_blank" rel="noopener">GeoSphere Austria &rarr;</a>
      </div>
      <div class="pullq">${esc(d.weather?.pull)}</div>
    </div>

    <div class="col-6 card" id="austria">
      <h2>Österreich &mdash; Top 5</h2>
      <div class="feed">${renderFeed(d.austria || [])}</div>
      <div class="pullq">${esc(d.austria_pull)}</div>
    </div>

    <div class="col-12 card" id="markets">
      <h2>Markets &middot; Stocks &amp; crypto</h2>
      <div class="tickers">${renderTickers(d.markets?.tickers || [])}</div>
      <div class="grid" style="gap:16px">
        <div class="col-6"><div class="feed">${renderFeed(d.markets?.news || [])}</div></div>
        <div class="col-6"><div class="watch">
          <div><h3 class="bull">Bullish watchlist</h3><ul>${renderWatch(d.markets?.bulls || [], "bull")}</ul></div>
          <div><h3 class="bear">Bearish watch-outs</h3><ul>${renderWatch(d.markets?.bears || [], "bear")}</ul></div>
        </div></div>
      </div>
      <div class="pullq">${esc(d.markets?.pull)}</div>
    </div>

    <div class="col-12 card" id="ai">
      <h2>AI &amp; Tech digest</h2>
      <div class="feed">${renderFeed(d.ai?.news || [])}</div>
      <div class="pullq">${esc(d.ai?.pull)}</div>
    </div>

    <div class="col-6 card" id="events">
      <h2>Vienna events &middot; next 7 days</h2>
      <div class="events">${renderEvents(d.events || [])}</div>
      <div class="pullq">${esc(d.events_pull)}</div>
    </div>

    <div class="col-6 card good-card" id="good">
      <h2>Good news</h2>
      ${renderGood(d.good || [])}
      <div class="pullq">${esc(d.good_pull)}</div>
    </div>

    <div class="col-6 card" id="trends">
      <h2>Google Trends &mdash; Top 10 <span class="h-actions"><a href="https://trends.google.com/trends/" target="_blank" rel="noopener">trends.google &rarr;</a></span></h2>
      <div class="tabs">
        <div class="tab active" data-tab="intl" onclick="philTab(this)">International</div>
        <div class="tab" data-tab="us" onclick="philTab(this)">US</div>
        <div class="tab" data-tab="de" onclick="philTab(this)">Germany</div>
        <div class="tab" data-tab="at" onclick="philTab(this)">Austria</div>
      </div>
      ${renderTrendPane("intl","intl", d.trends?.intl || [])}
      ${renderTrendPane("us","us", d.trends?.us || [])}
      ${renderTrendPane("de","de", d.trends?.de || [])}
      ${renderTrendPane("at","at", d.trends?.at || [])}
    </div>

    <div class="col-6 card" id="buzz">
      <h2>Social buzz &middot; Reddit &amp; X</h2>
      <div class="buzz">
        <div><h3><span class="buzz-ic rd">r</span>Reddit r/popular</h3><ul>${renderBuzz(d.buzz?.reddit || [])}</ul></div>
        <div><h3><span class="buzz-ic x">X</span>X trending</h3><ul>${renderBuzz(d.buzz?.x || [])}</ul></div>
      </div>
      <div class="pullq">${esc(d.buzz_pull)}</div>
    </div>

    <div class="col-12 card" id="resto">
      <h2>Restaurant pick &middot; product-first, natural wine</h2>
      <div class="resto">
        <div class="resto-emoji">${esc(d.restaurant?.emoji || "🍷")}</div>
        <div style="flex:1">
          <div class="resto-name"><a href="${escAttr(d.restaurant?.url)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">${esc(d.restaurant?.name)}</a></div>
          <div class="resto-meta">${esc(d.restaurant?.meta)}</div>
          <div class="resto-note">${esc(d.restaurant?.note)}</div>
        </div>
      </div>
      <div class="pullq">${esc(d.restaurant?.pull)}</div>
    </div>

  </section>
  <div class="footer">Philnews &middot; delivered weekdays 7:00 AM &middot; built for Philipp</div>
</main>
<script>
  function togglePhil(el){ el.parentElement.classList.toggle('open'); }
  function philTab(el){
    var card = el.closest('.card');
    card.querySelectorAll('.tab').forEach(function(t){ t.classList.remove('active'); });
    el.classList.add('active');
    var key = el.getAttribute('data-tab');
    card.querySelectorAll('.trends').forEach(function(p){ p.classList.toggle('active', p.getAttribute('data-pane')===key); });
  }
  document.addEventListener('DOMContentLoaded', function(){
    document.querySelectorAll('.feed-item').forEach(function(item){
      var title = item.querySelector('.feed-title');
      var src = item.querySelector('.feed-src');
      var reader = item.querySelector('.feed-reader');
      if(!title || !reader) return;
      var q = encodeURIComponent(title.textContent + (src ? ' ' + src.textContent.split('·')[0] : ''));
      var link = document.createElement('div');
      link.style.marginTop = '10px';
      link.innerHTML = '<a href="https://www.google.com/search?q=' + q + '" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:none;font-size:12px">Open source &#8599;</a>';
      reader.appendChild(link);
    });
  });
</script>
</body>
</html>
`;
}

async function callClaude() {
  const client = new Anthropic();
  const today = new Date().toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Vienna"
  });

  const system = `You are the Philnews content generator. You produce a weekday morning digest for Philipp in Vienna. Output MUST be a single valid JSON object matching the requested schema exactly. No prose, no markdown fences, no commentary. Use web search liberally to ground every item in real, current sources. Today in Vienna is ${today}.`;

  const user = `Generate today's Philnews content as JSON. ${SCHEMA_HINT}

Use web_search to look up:
- Current weather for Vienna and Vorchdorf (Upper Austria).
- Top 5 Austria news headlines today (German).
- Top market movers, BTC price, AAPL and MSFT quotes.
- AI and tech news from the last 24 hours.
- Vienna events over the next 7 days starting ${today}.
- Google Trends for International, US, DE, AT.
- Reddit r/popular and X trending topics.
- A restaurant pick in Vienna in the product-first natural-wine style (not 'Bruder').
- 5 heartwarming good-news stories.

Remember: return ONLY the JSON object.`;

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    system,
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 20 }],
    messages: [{ role: "user", content: user }]
  });

  // Concatenate any text blocks from the final assistant turn.
  const text = resp.content
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("\n")
    .trim();

  // Strip possible code fences.
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

  let data;
  try {
    data = JSON.parse(cleaned);
  } catch (e) {
    throw new Error("Claude response was not valid JSON. First 500 chars:\n" + cleaned.slice(0, 500));
  }
  if (!data.date_human) data.date_human = today;
  return data;
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY missing. Set it and rerun.");
    process.exit(1);
  }
  console.log("Calling Claude...");
  const data = await callClaude();
  console.log("Rendering HTML...");
  const html = renderHtml(data);

  // Sanity checks before overwriting.
  if (!html.startsWith("<!doctype html>")) throw new Error("Rendered HTML missing doctype.");
  if (html.length < 8000) throw new Error("Rendered HTML suspiciously short: " + html.length);

  await fs.writeFile(OUT, html, "utf8");
  console.log("Wrote " + OUT + " (" + html.length + " bytes)");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
