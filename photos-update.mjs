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
const dayFromSlug = s => { const m = String(s).match(/(\d{1,2})-(\d{1,2})-(\d{2})(?:-|$)/); return m ? `20${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null; };
const decode = s => String(s || "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const titleOf = html => decode((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "").replace(/\s*\|.*$/, "").trim();
const ogImage = html => (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || html.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i) || [])[1] || "";

// ------------------------------------------------------------------ Wild
async function wild(get){
  const list = await get("https://www.nhl.com/wild/digital/photo-galleries");
  const slugs = uniq([...list.matchAll(/href="\/wild\/digital\/galleries\/([a-z0-9-]+)"/g)].map(m => m[1]))
    .filter(s => /^min-(vs-)?[a-z]{3}-\d{1,2}-\d{1,2}-\d{2}$/.test(s)).slice(0, GALLERIES);
  const out = [];
  for (const slug of slugs) {
    const url = `https://www.nhl.com/wild/digital/galleries/${slug}`;
    const html = await get(url);
    const cover = (ogImage(html).match(/prd\/([a-z0-9]+)(?:\.jpg)?/) || [])[1];
    const ids = uniq([cover, ...[...html.matchAll(/\/prd\/([a-z0-9]{12,})\.jpg/g)].map(m => m[1])].filter(Boolean));
    out.push({slug, title:titleOf(html), url, day:dayFromSlug(slug),
      photos:ids.slice(0, PER_GALLERY).map(id => ({src:`https://media.d3.nhle.com/image/private/t_ratio16_9-size50/f_auto/prd/${id}.jpg`}))});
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
  const out = [];
  for (const p of posts.filter(p => /\d{1,2}-\d{1,2}-\d{2}$/.test(p.slug)).slice(0, GALLERIES)) {
    const shots = [];
    const add = (src, cap) => { if (src && /\/uploads\//.test(src) && !/\.png/i.test(src) && !shots.some(s => s.src === src)) shots.push({src, cap:decode(cap || "")}); };
    add(p.featuredImage?.attributes?.src, p.featuredImage?.attributes?.caption);
    try {
      walk(nextData(await get(p.permalink)), o => { if (typeof o.src === "string" && o.caption !== undefined) add(o.src, o.caption); });
    } catch (e) { console.log("wolves gallery", p.slug, e.message); }
    const ours = shots.filter(s => /of the Minnesota Timberwolves/.test(s.cap) && !/^\s*[^#]*#\d+ of the (?!Minnesota)/.test(s.cap.replace(/^[^:]*:\s*/, "")));
    // big moments first (dunks, drives, shots, celebrations), free throws last, one photo per player
    const rank = c => /dunks|hangs on the rim|celebrates|reacts|flexes/i.test(c) ? 0 : /drives|goes up|goes to the basket|lays|layup|blocks/i.test(c) ? 1 : /free throw/i.test(c) ? 3 : 2;
    const action = ours.filter(s => ACTION.test(s.cap) && !NOT.test(s.cap)).map((s, i) => ({...s, i})).sort((a, b) => rank(a.cap) - rank(b.cap) || a.i - b.i);
    const who = s => wolvesCap(s.cap).split(" #")[0];
    const onePer = action.filter((s, i) => action.findIndex(t => who(t) === who(s)) === i);
    const pick = (onePer.length >= 2 ? onePer : action.length >= 2 ? action : ours.length ? ours : shots).slice(0, PER_GALLERY);
    out.push({slug:p.slug, title:decode(p.title), url:p.permalink, day:dayFromSlug(p.slug), posted:p.date,
      photos:pick.map(s => ({src:`${s.src.split("?")[0]}?im=Resize=(1280)`, cap:wolvesCap(s.cap)}))});
  }
  return out;
}

// ------------------------------------------------------------------ Vikings
async function vikings(get){
  const list = await get("https://www.vikings.com/photos/game-action");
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
      photos:ids.slice(0, PER_GALLERY).map(id => ({src:`https://static.clubs.nfl.com/image/upload/t_new_photo_album/vikings/${id}.jpg`}))});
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
  let old = {teams:{}};
  try { old = JSON.parse(fs.readFileSync("photos.json", "utf8")); } catch {}
  const teams = {};
  for (const [key, src] of Object.entries(SOURCES)) {
    try {
      const galleries = (await src.run(get)).filter(g => g.photos.length);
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
