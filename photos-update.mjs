// Collects game photos from the teams' own photo galleries and saves them in photos.json.
// GitHub runs this every 20 minutes (.github/workflows/photos.yml). The TV page reads photos.json
// from this same site, so it never has to reach the team sites itself.
//
//   Wild:    nhl.com/wild/digital/photo-galleries   (a gallery per game, named like min-vs-tor-12-15-26)
//   Wolves:  nba.com/timberwolves/photos            (a gallery per game, Getty photos with captions)
//   Vikings: vikings.com/photos/game-action         (a "game action" gallery per game)
//
// If a site can't be reached, that team keeps what it had before.

const HEAD = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
};
const GALLERIES = 4;   // the newest galleries kept per team
const PER_GALLERY = 6; // photos kept per gallery

const uniq = a => [...new Set(a)];
// a date written M-D-YY (or M.D.YY) at the very end of a name; the teams also put scores in names, like 113-101-12-28-26
const ymd = (y, m, d) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31) ? `${String(y).length === 2 ? "20" + y : y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
const dayFromSlug = s => { const m = String(s).match(/(?:^|-)(\d{1,2})-(\d{1,2})-(\d{2})$/); return m ? ymd(m[3], m[1], m[2]) : null; };
const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const MONTH_RX = /\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER) (\d{1,2})\b/;
const decode = s => String(s || "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const titleOf = html => decode((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "").replace(/\s*\|.*$/, "").trim();
const ogImage = html => (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || html.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i) || [])[1] || "";

// the width and height of a JPEG, read from its first bytes
function jpegSize(buf){
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) return {h:buf.readUInt16BE(i + 5), w:buf.readUInt16BE(i + 7)};
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

// ------------------------------------------------------------------ Wild
// The Wild's galleries mix wide and tall photos. A tall one squeezed into a wide frame shows mostly crowd,
// so only wide photos are kept, and they're used whole (not cut down to 16:9).
// The Wild name their galleries in different ways (min-vs-tor-12-15-26, lak-vs-min-live-gallery,
// 12-26-28-wpg-vs-min, vgk-vs-min-122826), so a game gallery is found by its title ("LAK vs. MIN") instead,
// and dated by the date printed on the page. The other team's full name is added to the title so the TV page
// can match it to the game ("LAK" -> Los Angeles Kings).
const NHL = {ANA:"Anaheim Ducks", BOS:"Boston Bruins", BUF:"Buffalo Sabres", CGY:"Calgary Flames", CAR:"Carolina Hurricanes",
  CHI:"Chicago Blackhawks", COL:"Colorado Avalanche", CBJ:"Columbus Blue Jackets", DAL:"Dallas Stars", DET:"Detroit Red Wings",
  EDM:"Edmonton Oilers", FLA:"Florida Panthers", LAK:"Los Angeles Kings", MTL:"Montreal Canadiens", NSH:"Nashville Predators",
  NJD:"New Jersey Devils", NYI:"New York Islanders", NYR:"New York Rangers", OTT:"Ottawa Senators", PHI:"Philadelphia Flyers",
  PIT:"Pittsburgh Penguins", SJS:"San Jose Sharks", SEA:"Seattle Kraken", STL:"St. Louis Blues", TBL:"Tampa Bay Lightning",
  TOR:"Toronto Maple Leafs", UTA:"Utah Mammoth", VAN:"Vancouver Canucks", VGK:"Vegas Golden Knights", WSH:"Washington Capitals",
  WPG:"Winnipeg Jets"};
async function wild(get, getBuf){
  const list = await get("https://www.nhl.com/wild/digital/photo-galleries");
  const slugs = uniq([...list.matchAll(/href="\/wild\/digital\/galleries\/([a-z0-9-]+)"/g)].map(m => m[1]))
    .filter(s => /(^|-)min(-|$)/.test(s)).slice(0, GALLERIES + 4);
  const out = [];
  for (const slug of slugs) {
    if (out.length >= GALLERIES) break;
    const url = `https://www.nhl.com/wild/digital/galleries/${slug}`;
    let html;
    try { html = await get(url); } catch (e) { console.log("wild gallery", slug, e.message); continue; }
    const title = titleOf(html), t = title.match(/^([A-Z]{2,3})\s*(?:vs\.?|@|at)\s*([A-Z]{2,3})$/i);
    if (!t || ![t[1], t[2]].map(x => x.toUpperCase()).includes("MIN")) { console.log("wild: not a game gallery:", slug, title); continue; }
    const opp = (t[1].toUpperCase() === "MIN" ? t[2] : t[1]).toUpperCase();
    const v = html.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (20\d\d)\b/);
    const shown = v ? ymd(v[3], MONTHS.indexOf(v[1].toUpperCase()) + 1, v[2]) : null;
    const strict = (slug.match(/^min-(?:vs-)?[a-z]{3}-(\d{1,2})-(\d{1,2})-(\d{2})$/) || []);
    const day = strict.length ? ymd(strict[3], strict[1], strict[2]) : null;
    const cover = (ogImage(html).match(/prd\/([a-z0-9]+)(?:\.jpg)?/) || [])[1];
    const ids = uniq([cover, ...[...html.matchAll(/\/prd\/([a-z0-9]{12,})\.jpg/g)].map(m => m[1])].filter(Boolean));
    const wide = [];
    for (const id of ids.slice(0, 16)) {
      if (wide.length >= PER_GALLERY) break;
      try {
        const sz = jpegSize(await getBuf(`https://media.d3.nhle.com/image/private/t_w_720/prd/${id}.jpg`));
        if (sz && sz.w >= sz.h * 1.25) wide.push(id);
      } catch (e) { console.log("wild photo", id, e.message); }
    }
    out.push({slug, title:`${title} · ${NHL[opp] || opp}`, url, day,
      posted:shown ? `${shown}T23:59:00-06:00` : null,   // the end of the day the page shows, Minnesota time
      photos:wide.map(id => ({src:`https://media.d3.nhle.com/image/private/t_w_1280/prd/${id}.jpg`}))});
  }
  return out;
}

// ------------------------------------------------------------------ Wolves
const nextData = html => { const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : null; };
function walk(o, fn){ if (!o || typeof o !== "object") return; fn(o); for (const k in o) walk(o[k], fn); }
// keep photos of a Wolves player doing something (not warm-ups, the bench or the crowd)
const ACTION = /\b(shoots|drives|dunks|passes|dribbles|handles|rebounds|blocks|celebrates|reacts|high fives|goes up|goes to the basket|lays|layup|defends|attempts|grabs|hangs on the rim|flexes|smiles)\b/i;
const NOT = /\b(looks on|warms? up|arrives|anthem|huddle|bench|sits|timeout|walks|introduc|interview|fans?|mascot|dancers?|crowd|courtside|hug)\b/i;
const wolvesCap = c => { const s = decode(c).replace(/^[A-Z ,.]+-\s+[A-Z]+ \d{1,2}:\s*/, ""); return (s.match(/^(.*?)(?: during| on [A-Z][a-z]+ \d| at Target Center|\. NOTE)/) || [, s])[1].trim().slice(0, 140); };
async function wolves(get){
  const list = nextData(await get("https://www.nba.com/timberwolves/photos"));
  const posts = [];
  walk(list, o => { if (o.type === "gallery" && typeof o.slug === "string" && o.permalink && !posts.some(p => p.slug === o.slug)) posts.push(o); });
  // the game's date: from the title ("... | 12.28.26"), else the end of the name, else the cover photo's caption
  const dayOf = p => {
    const t = String(p.title || "").match(/(\d{1,2})\.(\d{1,2})\.(\d{2})\s*$/);
    if (t) return ymd(t[3], t[1], t[2]);
    const s = dayFromSlug(p.slug);
    if (s) return s;
    const c = String(p.featuredImage?.attributes?.caption || "").toUpperCase().match(MONTH_RX), y = String(p.date || "").slice(0, 4);
    return c && y ? ymd(y, MONTHS.indexOf(c[1]) + 1, c[2]) : null;
  };
  const out = [];
  for (const p of posts.map(p => ({...p, day:dayOf(p)})).filter(p => p.day).slice(0, GALLERIES)) {
    const shots = [];
    const add = (src, cap) => { if (src && /\/uploads\//.test(src) && !/\.png/i.test(src) && !shots.some(s => s.src === src)) shots.push({src, cap:decode(cap || "")}); };
    add(p.featuredImage?.attributes?.src, p.featuredImage?.attributes?.caption);
    try {
      walk(nextData(await get(p.permalink)), o => { if (typeof o.src === "string" && o.caption !== undefined) add(o.src, o.caption); });
    } catch (e) { console.log("wolves gallery", p.slug, e.message); }
    // the gallery page also carries photos from other stories; keep only the ones taken on this game's date
    const day = p.day;
    const onDay = c => { const m = String(c).toUpperCase().match(MONTH_RX);
      return !day || (m && MONTHS.indexOf(m[1]) + 1 === Number(day.slice(5, 7)) && Number(m[2]) === Number(day.slice(8, 10))); };
    const ours = shots.filter(s => onDay(s.cap) && /of the Minnesota Timberwolves/.test(s.cap) && !/^\s*[^#]*#\d+ of the (?!Minnesota)/.test(s.cap.replace(/^[^:]*:\s*/, "")));
    // big moments first (dunks, drives, shots, celebrations), free throws last, one photo per player
    const rank = c => /dunks|hangs on the rim|celebrates|reacts|flexes/i.test(c) ? 0 : /drives|goes up|goes to the basket|lays|layup|blocks/i.test(c) ? 1 : /free throw/i.test(c) ? 3 : 2;
    const action = ours.filter(s => ACTION.test(s.cap) && !NOT.test(s.cap)).map((s, i) => ({...s, i})).sort((a, b) => rank(a.cap) - rank(b.cap) || a.i - b.i);
    const who = s => wolvesCap(s.cap).split(" #")[0];
    const onePer = action.filter((s, i) => action.findIndex(t => who(t) === who(s)) === i);
    const pick = (onePer.length >= 2 ? onePer : action.length >= 2 ? action : ours).slice(0, PER_GALLERY);
    if (!pick.length) console.log("wolves: no usable photos in", p.slug);
    out.push({slug:p.slug, title:decode(p.title) || `Wolves ${day}`, url:p.permalink, day, posted:p.date,
      photos:pick.map(s => ({src:`${s.src.split("?")[0]}?im=FeatureCrop,width=1280,height=768`, cap:wolvesCap(s.cap)}))});
  }
  return out;
}

// ------------------------------------------------------------------ Vikings
async function vikings(get){
  // newest first: the main photos page, then the game-action page (some game galleries only show on one of them)
  let list = "";
  for (const u of ["https://www.vikings.com/photos", "https://www.vikings.com/photos/game-action"]) {
    try { list += await get(u); } catch (e) { console.log("vikings list", u, e.message); }
  }
  const slugs = uniq([...list.matchAll(/href="\/photos\/([a-z0-9-]+)"/g)].map(m => m[1])).filter(s => /game-action/.test(s) && s !== "game-action").slice(0, GALLERIES);
  const out = [];
  for (const slug of slugs) {
    const url = `https://www.vikings.com/photos/${slug}`;
    const html = await get(url);
    const posted = (html.match(/"datePublished"\s*:\s*"([^"]+)"/) || [])[1] || null;
    const cover = (ogImage(html).match(/\/vikings\/([a-z0-9]+)/) || [])[1];
    const listed = [...html.matchAll(/static\.clubs\.nfl\.com\/image\/upload\/t_new_photo_album\/(?:t_lazy\/)?(?:f_auto\/)?vikings\/([a-z0-9]+)\.jpg/g)].map(m => m[1]);
    const ids = uniq([cover, ...listed].filter(Boolean));
    out.push({slug, title:titleOf(html), url, posted,
      photos:ids.slice(0, PER_GALLERY).map(id => ({src:`https://static.clubs.nfl.com/image/upload/c_fill,g_auto,w_1280,h_768/vikings/${id}.jpg`}))});
  }
  return out;
}

export const SOURCES = {
  wild:{credit:"PHOTO · MINNESOTA WILD", run:wild},
  wolves:{credit:"PHOTO · GETTY IMAGES", run:wolves},
  vikings:{credit:"PHOTO · MINNESOTA VIKINGS", run:vikings},
};

// ------------------------------------------------------------------ run (in GitHub)
if (typeof process !== "undefined" && process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const fs = await import("node:fs");
  const get = async url => {
    const r = await fetch(url, {headers:HEAD, redirect:"follow", signal:AbortSignal.timeout(20000)});
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.text();
  };
  const getBuf = async url => {
    const r = await fetch(url, {headers:{...HEAD, accept:"image/jpeg,image/*"}, signal:AbortSignal.timeout(20000)});
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return Buffer.from(await r.arrayBuffer());
  };
  let old = {teams:{}};
  try { old = JSON.parse(fs.readFileSync("photos.json", "utf8")); } catch {}
  const teams = {};
  for (const [key, src] of Object.entries(SOURCES)) {
    try {
      const galleries = (await src.run(get, getBuf)).filter(g => g.photos.length);
      if (!galleries.length) throw new Error("no galleries found");
      teams[key] = {credit:src.credit, galleries};
      console.log(key, galleries.map(g => `${g.slug} (${g.photos.length})`).join(", "));
    } catch (e) {
      console.log(key, "kept the old list:", e.message);
      if (old.teams?.[key]) teams[key] = old.teams[key];
    }
  }
  fs.writeFileSync("photos.json", JSON.stringify({teams}, null, 1) + "\n");
}
