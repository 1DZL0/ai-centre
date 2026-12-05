// All feed text is inserted with textContent, never innerHTML, so nothing from a feed can run as code.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (tag, attrs = {}, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; };
const safe = url => /^https?:/.test(url) ? url : '#';
const ext = (text, url, cls) => { const a = el('a', cls, text); a.href = safe(url); a.target = '_blank'; a.rel = 'noopener'; return a; };  // a link out
// A plain click on a headline opens its preview; Cmd, Ctrl, Shift and middle clicks still open the page itself.
// `ctx` is the list the headline was shown in, so the preview can step through it.
const link = (item, cls, ctx) => {
  const a = el('a', cls, item.title); a.href = safe(item.url); a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-haspopup', 'dialog');
  a.onclick = e => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); openPreview(item, ctx); };
  return a;
};
const DAY = 86400, N = 14, GAP = 12 * 3600;
let data, byId = {}, cats = [], cat = 'All', q = '', qWords = [], shown = 200, allTopics = [], live = [];
// Which of the last 14 rolling days were collected throughout: collecting had started before the day did, and no
// two runs in or around it are more than 12 hours apart. Feeds list only their latest posts, so a longer gap
// loses some. The other days are drawn faint, and nothing is compared against them. Set in begin().
let okDay = Array(N).fill(false), gaps = [], runs = [];

const color = c => { const n = cats.indexOf(c); return n < 0 ? 'var(--ink)' : `var(--s${n < 6 ? n + 1 : 0})`; };
const dot = c => { const d = el('span', 'dot'); d.style.setProperty('--c', color(c)); return d; };
const inArea = i => cat === 'All' || i.category === cat;
// Search, the same on every tab. Text is compared as plain words: capitals, accents, hyphens and other punctuation
// do not count, so "tool use" finds "Tool-Use". Every word typed must be there, in any order. A word of up to four
// letters must be a whole word, give or take a final s ("METR" does not find "geometry"); a longer one may be the
// start of a word ("interpret" finds "interpretability").
const norm = s => ' ' + (String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').match(/[\p{L}\p{N}]+(?:\.\d+)*/gu) || []).join(' ') + ' ';
const wordsIn = s => norm(s).trim().split(' ').filter(Boolean);
const hasWords = (hay, words) => words.every(w => w.length > 4 ? hay.includes(' ' + w) : hay.includes(` ${w} `) || hay.includes(` ${w}s `));
let hayOf = new WeakMap();  // the searchable text of an item, a paper, a name: worked out once
const hay = (o, text) => { let h = hayOf.get(o); if (h === undefined) hayOf.set(o, h = norm(text(o))); return h; };
const itemText = i => `${i.title} ${i.source} ${i.summary || ''} ${i.by || ''} ${i.authors || ''} ${(i.orgs || []).join(' ')} ${i.arxiv || ''}`;
const found = (o, text, words = qWords) => !words.length || hasWords(hay(o, text), words);
const hit = i => found(i, itemText);
const match = i => inArea(i) && hit(i);
const setQ = text => { q = String(text || '').trim().toLowerCase(); qWords = wordsIn(q); };
const bucket = i => Math.floor((data.generated - i.date) / DAY);  // 0 is the last 24 hours
// Dates and times follow one rule: the date itself is always shown or one hover away, in the reader's own time
// zone unless a page says otherwise, and the age ("3h") is a help beside it. Daily pages are UTC days, so they use UTC.
const ago = ts => { const s = Math.max(0, Date.now() / 1000 - ts); return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < DAY ? `${Math.round(s / 3600)}h` : `${Math.round(s / DAY)}d`; };
const fmt = (ts, o, zone) => new Date(ts * 1000).toLocaleString(undefined, zone ? { ...o, timeZone: zone } : o);
const hhmm = (ts, zone) => fmt(ts, { hour: '2-digit', minute: '2-digit', hour12: false }, zone);
const dayS = (ts, zone) => fmt(ts, { day: 'numeric', month: 'short', ...(new Date(ts * 1000).getUTCFullYear() !== new Date().getUTCFullYear() && { year: 'numeric' }) }, zone);  // "30 Nov"
const whenS = (ts, zone) => `${dayS(ts, zone)} ${hhmm(ts, zone)}`;
const fullS = (ts, zone) => fmt(ts, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' }, zone);
const aged = ts => `${whenS(ts)}, ${ago(ts)} ago`;
const ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
const zoneS = () => (fmt(Date.now() / 1000, { hour: '2-digit', timeZoneName: 'short' }).match(/(?:GMT|UTC)[+-][\d:]+|[A-Z]{2,5}$/) || [''])[0];  // "GMT+2"
// A time as an element: the text given, and the full date, zone and age on hover and for assistive tools.
const timeEl = (ts, text, cls) => { const t = el('time', cls, text); t.dateTime = new Date(ts * 1000).toISOString(); t.title = `${fullS(ts)} (${ago(ts)} ago)`; return t; };
const startOfDay = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysAgo = ts => Math.round((startOfDay(Date.now()) - startOfDay(ts * 1000)) / 864e5);
// A day heading. The year is printed when it is not this year.
const dayName = n => { const d = new Date(Date.now() - n * 864e5); return (n === 0 ? 'Today, ' : n === 1 ? 'Yesterday, ' : '')
  + d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };
// When an item belongs to a day, as the collector and the daily archive file it: a paper by `listed` (the day
// Hugging Face listed it, the time it was first seen on alphaXiv, or arXiv's announcement for a paper from arXiv's
// own feed), the rest by date. The wire, the tiles, the per-day chart and the Daily tab all go by this.
const placed = i => (i.kind === 'paper' && i.listed) || i.date;
// A source that states only the day, or only the month, of a post: the collector sets such a date to 12:00 UTC
// (the first of the month for a month), so no time of day is shown for it.
const loose = i => i.dated === 'day' || i.dated === 'month';
const looseDay = i => i.dated === 'month' ? fmt(i.date, { month: 'short', year: 'numeric' }, 'UTC') : dayS(i.date, 'UTC');
const looseWhy = i => i.dated === 'month' ? 'The source gives only the month: the day is not known' : 'The source gives the day, not the time';
// An item's date in words, for a line of text: with the time of day only when the source gives one.
const agedOf = i => loose(i) ? `${looseDay(i)}, ${ago(i.date)} ago` : aged(i.date);
const utcDay = ts => new Date(ts * 1000).toISOString().slice(0, 10);
// A voted paper an archived day still holds that the collector has since dropped (its main category turned out not to be an
// AI one): inside the days the data holds, yet no longer in it. Left out of the lists of most voted papers.
const dropped = i => i.kind === 'paper' && votedSource(i) && !byId[i.id] && placed(i) > data.generated - (N - 1) * DAY;
const search = term => { $('q').value = term; setQ(term); update(); followSearch(); };
const idx = (list, i) => list.findIndex(o => o.id === i.id);  // by id: several lists hold copies of the same item

// Change against a baseline, the way a price screen shows it. null: nothing before to compare with.
// undefined: not enough history yet to say.
function change(c) {
  if (c === undefined) { const s = el('span', 'chg', 'n/a'); s.title = noChange(); return s; }
  if (c === null) return el('span', 'chg up', 'new');
  const pct = Math.round(Math.abs(c) * 100), dir = pct === 0 ? '' : c > 0 ? 'up' : 'down';
  return el('span', 'chg ' + dir, (dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : '') + (pct > 999 ? '999+' : pct) + '%');
}

// What the change figures compare, worked out once in begin(): the last three rolling days against the average
// of the complete days before them. No figure when one of the three has a gap in collecting, or when fewer than
// two complete days are there to compare with.
let baseDays = 0, recentOk = false;
const noChange = () => !recentOk ? 'No change figure: collecting stopped for more than 12 hours inside the last 3 days, so they cannot be compared.'
  : `No change figure: only ${baseDays} complete ${baseDays === 1 ? 'day' : 'days'} before the last 3 to compare with. It takes 2.`;
const canChange = () => recentOk && baseDays >= 2;

// Fourteen daily bars, oldest on the left. With `recent`, the newest bars are inked and the rest greyed.
// Days that were not collected throughout are faint.
function spark(series, fill, recent = 0) {
  const s = svg('svg', { class: 'spark', viewBox: '0 0 83 22', preserveAspectRatio: 'none', 'aria-hidden': 'true' }), max = Math.max(1, ...series);
  series.forEach((v, b) => { const h = v ? Math.max(1.5, v / max * 21) : .75;
    s.append(svg('rect', { x: (N - 1 - b) * 6, y: 22 - h, width: 5, height: h, fill: recent ? (b < recent ? 'var(--ink)' : '#c3c8d0') : fill, opacity: okDay[b] ? 1 : .35 })); });
  return s;
}

// One shared tooltip. `fill` builds its contents.
function tip(node, fill) {
  const t = $('tip');
  node.addEventListener('pointermove', e => {
    if (t.hidden) { t.replaceChildren(); fill(t); t.hidden = false; }
    const r = t.getBoundingClientRect();
    t.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 8) + 'px';
    t.style.top = (e.clientY + 16 + r.height > innerHeight ? e.clientY - r.height - 12 : e.clientY + 16) + 'px';
  });
  node.addEventListener('pointerleave', () => { t.hidden = true; });
}

// Topics: words and word pairs in article headlines, counted by day and by source. `window` is how many of the
// latest days count as now. Papers and posts count only with `kinds`, for an area that is mostly made of them.
const STOP = new Set(('about after again against all also amid among and any are back been before being behind best between big both but can could day days ' +
  'does down during each every first for from get gets had has have help here how inside into its just last latest like make makes may might more most much need ' +
  'never new next not now off one only other our out over part per plan plans put puts report reports same say says said should show shows some still such take ' +
  'takes than that the their them then there these they this those three through time today too top two under until use used using very via want wants was way ' +
  'week were what when where which while who why will with would year years you your ai artificial intelligence model models llm llms language learning machine ' +
  'data system systems research paper study based tech technology company companies world people work works building build built guide introducing announcing ' +
  'update updates future open free real human humans thing things better good great long high low many early full look looks going made making start end ' +
  'his her him she they them himself ceo return returns question questions fast faster price prices set sets come comes goes got let lets right wrong ' +
  'reportedly employees staff talks million billion national global below above fall falls rise rises release releases released launch launches launched ' +
  'access control center centre lab labs code video deal deals bid win wins lose loses hit hits face faces move moves call calls push pushes test tests ' +
  'tool tools feature features user users team teams firm firms group market markets industry business service services product products project projects ' +
  'support power key major small little old home life live local public private state states official officials month months amid despite around across ' +
  'near according u.s case cases change changes rally own even really every big bigger biggest more less least number numbers lot lots yet ever once ' +
  'talk buy buys boom struggle struggles remains remain already block blocks worries worry accused cap caps turn turns keep keeps give gives try tries ' +
  // Posts count in the Social area: the stems an apostrophe leaves ("don't") and everyday chatter.
  'don doesn didn isn aren wasn weren won couldn shouldn wouldn haven folks seems seem pretty actually thread post posts point points ' +
  'because without know knows knew think thinks thought see sees seen find finds found getting trying tried wrote write writes writing ' +
  'understand available times recent recently ask asks asked working running fact version something anything everything nothing ' +
  'thing lot maybe probably sure kind sort able why whether though although else yes thanks today tonight read reading article articles ' +
  'another anyone someone everyone extremely tell tells told share shares shared man men woman women harder easier focus online ' +
  'findings internal gains challenge output putting beyond enough towards toward looking links ' +
  'jan feb mar apr jun jul aug sep sept oct nov dec').split(' '));
const keep = w => w.length > 2 && !STOP.has(w) && !/^\d[\d.-]*$/.test(w);
const wordsOf = title => title.toLowerCase().replace(/[’']s\b/g, '').match(/[a-z0-9]+(?:[-.][a-z0-9]+)*/g) || [];
// Posts run long and chatty, so a word in a post counts only when headlines or paper titles use it too.
// That keeps names and AI terms and drops the rest, web addresses included. Set from data.json in begin().
let vocab = new Set();
function topics(items, minSources, window = 3, ref = data.generated, kinds = false) {
  const one = new Map(), two = new Map();
  const note = (map, term, i, b) => {
    let t = map.get(term);
    if (!t) map.set(term, t = { term, days: Array(N).fill(0), src: new Set(), items: [], n: 0, recent: 0, prior: 0 });
    t.days[b]++; t.n++;
    if (b < window) { t.recent++; t.src.add(i.source); t.items.push(i); } else if (compare && okDay[b]) t.prior++;
  };
  // A change figure only for the last 3 days of the live data: other windows and archived days have none.
  const compare = window === 3 && ref === data.generated && canChange();
  for (const i of items) {
    const b = Math.floor((ref - i.date) / DAY); if (b < 0 || b >= N || (i.kind && !kinds)) continue;
    const words = wordsOf(i.title), seen = new Set(), ok = i.kind === 'post' ? w => keep(w) && vocab.has(w) : keep;
    words.forEach((w, k) => {
      const next = words[k + 1], pair = w + ' ' + next;
      if (!ok(w)) return;
      if (!seen.has(w)) { seen.add(w); note(one, w, i, b); }
      if (next && ok(next) && !seen.has(pair)) { seen.add(pair); note(two, pair, i, b); }
    });
  }
  // A pair that nearly always appears together ("jensen huang") is one topic, not two.
  const count = new Map([...one].map(([w, t]) => [w, t.n]));
  for (const [pair, t] of two) {
    const [a, b] = pair.split(' ');
    if (t.n >= 3 && t.n >= .6 * Math.max(count.get(a), count.get(b))) { one.delete(a); one.delete(b); one.set(pair, t); }
  }
  // A plural and its singular ("agents", "agent") are one topic: keep the commoner form.
  for (const [w, t] of [...one]) {
    const other = one.get(w + 's');
    if (!other || w.includes(' ') || !one.has(w)) continue;
    const [stay, gone] = t.n >= other.n ? [t, other] : [other, t];
    stay.days = stay.days.map((v, k) => v + gone.days[k]); gone.src.forEach(x => stay.src.add(x));
    stay.items = [...new Set([...stay.items, ...gone.items])].sort((a, b) => b.date - a.date);
    stay.n += gone.n; stay.recent += gone.recent; stay.prior += gone.prior; one.delete(gone.term);
  }
  return [...one.values()].filter(t => t.src.size >= minSources)
    .map(t => ({ ...t, change: !compare ? undefined : t.prior ? (t.recent / 3) / (t.prior / baseDays) - 1 : null }))
    .sort((a, b) => b.src.size - a.src.size || b.recent - a.recent);
}

function renderTape() {
  const run = $('run'), list = allTopics.slice(0, 26);
  for (const copy of [0, 1]) for (const [k, t] of list.entries()) {  // two copies, so the loop has no seam
    const b = el('button', 'tick');
    b.tabIndex = copy || k ? -1 : 0;  // one Tab stop for the whole tape: the arrow keys move along it
    if (copy) b.setAttribute('aria-hidden', 'true');
    b.append(el('span', 'sym', t.term), el('span', '', t.src.size));
    if (t.change !== undefined) b.append(change(t.change));
    b.title = `${t.term}: ${t.src.size} sources in the last 3 days. Pick to search for it.`; b.setAttribute('aria-label', b.title);
    b.onclick = () => search(t.term); run.append(b);
  }
  run.style.setProperty('--dur', list.length * 4.5 + 's');
}

function renderTiles() {
  const box = $('tiles'); box.replaceChildren();
  for (const c of ['All', ...cats]) {
    const series = Array(N).fill(0);
    // Counted as the wire places them: a paper by when it was listed, each paper once.
    for (const i of live) if (c === 'All' || i.category === c) { const b = Math.floor((data.generated - placed(i)) / DAY); if (b >= 0 && b < N) series[b]++; }
    // The last 24 hours against the average of the complete days before, when there are at least two.
    const full = series.slice(1).filter((v, k) => okDay[k + 1]), span = okDay[0] ? full.length : 0, base = span < 2 ? 0 : full.reduce((a, b) => a + b, 0) / span;
    const t = el('button', 'tile' + (c === cat ? ' on' : '')), name = el('span', 'name'), row = el('span', 'row');
    if (c !== 'All') name.append(dot(c));
    name.append(c === 'All' ? 'All areas' : c);
    row.append(el('b', '', series[0]));
    if (span >= 2) row.append(change(base ? series[0] / base - 1 : series[0] ? null : 0));
    row.append(spark(series, color(c)));
    t.append(name, row); t.setAttribute('aria-pressed', c === cat); t.dataset.key = 'tile:' + c;
    t.title = `${series[0]} items in the last 24 hours` + (span >= 2 ? `, against ${base.toFixed(1)} a day over the ${span} complete days before`
      : !okDay[0] ? '. No change figure: collecting stopped for more than 12 hours inside the last 24 hours, so they cannot be compared' : `. No change figure: only ${full.length} complete ${full.length === 1 ? 'day' : 'days'} before to compare with, and it takes 2`)
      + '. A paper counts once, when it was listed, as on the wire. The chart of items per day counts both copies of a paper that two sites list. Click to filter.';
    t.onclick = () => { cat = c === cat ? 'All' : c; update(); };
    box.append(t);
  }
}

function renderBriefing() {
  const b = data.briefing, box = $('briefing');
  if (!b) return;
  box.append(el('p', 'headline', b.headline));
  for (const t of b.themes || []) {
    box.append(el('h3', '', t.title), el('p', '', t.summary));
    const ul = el('ul');
    const list = t.posts.map(id => byId[id]).filter(Boolean);
    for (const i of list) { const li = el('li'); li.append(link(i, '', list), `, ${i.source}`); ul.append(li); }
    if (ul.children.length) box.append(ul);
  }
}

// One headline. `mode` says how its time reads: 'time' is the time of day, under a day heading (the wire); 'utc'
// is the time of day in UTC, on a Daily page, whose days are UTC days; 'utcd' is the date and the time in UTC;
// otherwise the date with the time under it, in the reader's zone. `why` is a note under the row: why it is in a
// feed of what you follow. `when` is a time to show in place of the item's own date. Under a day heading a paper
// stands at the time it was listed, and its row says when it was published if that was another day. A post whose
// source gives only the day (or the month) shows no time of day.
function wireRow(i, ctx, mode, why, when) {
  const slim = mode === 'time' || mode === 'utc', zone = /^utc/.test(mode) ? 'UTC' : undefined, row = el('div', 'w' + (slim ? '' : ' wd')), body = el('div'), src = el('div', 'src'), at = when || (slim ? placed(i) : i.date);
  const dayIn = ts => zone ? utcDay(ts) : startOfDay(ts * 1000), vague = loose(i) && at === i.date;
  src.append(dot(i.category), i.source);
  if (i.kind) src.append(el('span', 'kind', i.kind));
  if (i.release) src.append(releaseTag());
  if (i.also) src.append(el('span', 'also', ` and ${i.also.join(', ')}`));
  if (i.dated === 'seen') { const f = el('span', 'also', 'date found, not published'); f.title = 'The source gives no date. This is the collector\'s estimate: no later than when it first saw the post, and no newer than the dated post listed above it'; src.append(f); }
  if (vague && slim) { const f = el('span', 'also', i.dated === 'month' ? 'month given, not the day' : 'day given, not the time'); f.title = looseWhy(i); src.append(f); }
  if (at !== i.date && dayIn(at) !== dayIn(i.date)) src.append(el('span', 'also', `published ${dayS(i.date, zone)}`));
  body.append(link(i, 'clamp', ctx), src);
  if (why) body.append(el('div', 'why', why));
  const t = timeEl(at, slim ? (vague ? '' : hhmm(at, zone)) : '', 'when');
  if (vague) t.title = `${looseDay(i)} (${ago(at)} ago). ${looseWhy(i)}.`;
  if (!slim) t.append(el('span', '', vague ? looseDay(i) : dayS(at, zone)), el('span', '', vague ? '' : hhmm(at, zone)));
  row.append(t, body);
  return row;
}
// The collector marks a lab's own post as a release when its title has a release word. A guess, and worded as one.
function releaseTag() {
  const t = el('span', 'kind', 'likely release');
  t.title = 'A guess from the title: this is the lab\'s own post and its headline has a word such as "introducing", "launches" or "now available". Not every such post is a release, and a release worded differently has no mark.';
  return t;
}

function renderWire(items) {
  const feed = $('feed'); feed.replaceChildren(); let day = null;
  for (const i of items.slice(0, shown)) {
    const d = daysAgo(placed(i));
    if (d !== day) feed.append(el('div', 'dayh', dayName(day = d)));
    feed.append(wireRow(i, items, 'time'));
  }
  if (items.length > shown) {
    const more = el('button', 'btn morebtn', `Show ${Math.min(200, items.length - shown)} more`);
    more.onclick = () => { const at = shown; shown += 200; renderWire(items); focusRow(feed, at); }; feed.append(more);
  }
  if (!items.length) feed.append(el('p', 'empty', q ? `Nothing in the last 14 days matches “${q}”. The bar under the header shows what the other tabs hold.` : 'Nothing here. Clear the filter to see everything.'));
  $('wire-n').textContent = `${items.length.toLocaleString()} items in 14 days, newest first`;
  $('wire-n').title = `Everything held from the last 14 days, each paper once. Times are in your time zone${ZONE ? ` (${ZONE})` : ''}. A paper stands at the time it was listed (by Hugging Face, by arXiv's feed, or first seen on alphaXiv), and its row says when it was published if that was another day. A post whose source gives only the day shows no time and is placed at 12:00 UTC.`;
}

function renderStories() {
  const box = $('stories'); box.replaceChildren(); let n = 0;
  const visible = (data.stories || []).map(s => [s, s.ids.map(id => byId[id]).filter(Boolean)]).filter(([, items]) => items.some(match));
  const leads = visible.map(([, items]) => items[0]);
  for (const [s, items] of visible) {
    const lead = items[0], row = el('article', 'story' + (n ? '' : ' lead')), body = el('div'), cov = el('div', 'cov'), dots = el('span', 'dots');
    const sources = storySources(items), count = storyCount(s, items);
    sources.forEach(s => dots.append(dot(s.category)));
    cov.append(dots, el('b', '', plural(count, 'source')),
      sources.slice(0, 3).map(s => s.name).join(', ') + (sources.length > 3 ? ` and ${sources.length - 3} more` : ''), timeEl(s.date, aged(s.date), 'when num'));
    body.append(link(lead, 't', leads));
    if (!n && lead.summary) body.append(el('div', 'sum clamp', lead.summary));
    body.append(cov);
    const rest = el('details'); rest.append(el('summary', '', `All ${items.length} headlines`));
    for (const i of items.slice(1)) { const p = el('div', 'more'); p.append(link(i, '', items), el('span', 'by', ` ${i.source}`)); rest.append(p); }
    body.append(rest);
    row.append(el('span', 'rank', ++n), body); box.append(row);
  }
  if (!n) box.append(el('p', 'empty', q ? `No top story of the last 4 days matches “${q}”.` : 'No story here is covered by two or more sources.'));
}

function renderMovers() {
  const box = $('movers'); box.replaceChildren();
  // With a search typed, the topics that match it or whose headlines do.
  const list = (cat === 'All' ? allTopics : topics(live.filter(inArea), 2, 3, data.generated, true)).filter(t => !qWords.length || hasWords(norm(t.term), qWords) || t.items.some(hit));
  for (const t of list.slice(0, 40)) {
    const r = el('button', 'mover' + (q === t.term ? ' on' : ''));
    r.dataset.key = 'topic:' + t.term; r.setAttribute('aria-pressed', q === t.term);
    r.append(el('span', 'sym', t.term), spark(t.days, '', 3), el('span', 'n', t.src.size), change(t.change));
    r.title = `${t.recent} headlines from ${t.src.size} sources in the last 3 days. Click to search.`;
    r.onclick = () => search(q === t.term ? '' : t.term);
    box.append(r);
  }
  if (!list.length) box.append(el('p', 'empty', q ? `No topic of the last 3 days matches “${q}”.` : 'Too few headlines here to find topics.'));
}

// ---------- Papers: one record per paper ----------
// alphaXiv and Hugging Face list many of the same papers. Copies are merged by arXiv id (by title when there is
// none) and each site's vote count stays with the time it was read and the page it came from. `pub` is the
// publication date. `listed` is when the paper first entered a trending list and `listedBy` the site that date is
// from: only a copy from one of the two vote sites gives one. A paper from arXiv's own feed also carries `listed`
// in the data (its announcement), which is no trending date and is not taken as one. Data from before the two
// dates were kept apart has one date: it is taken as the listing date, and the publication date comes from the
// week's arXiv list. `scape` is the day Paperscape listed a paper that is known only from its map.
const AX = /^\d{4}\.\d{4,5}$/;
const arxivOf = i => AX.test(i.arxiv || '') ? i.arxiv : ((i.url || '').match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/) || [])[1];
const voteSite = s => s.replace('Hugging Face Papers', 'Hugging Face');
const votedSource = i => /alphaxiv|hugging face/i.test(i.source);
// LaTeX in a title ("RoboEvo$^2$") reads as noise: keep the text, drop the markup.
const tidy = t => String(t || '').replace(/\$([^$]*)\$/g, (m, x) => x.replace(/\\[a-zA-Z]+\s?/g, '').replace(/[\^_{}]/g, '')).replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1');
let week = null, weekBy = new Map();  // site/papers.json once it is loaded, and its papers by arXiv id
let papers = [], paperOf = new Map(), hot = new Map(), onMap = new Map(), topTotal = 1;
const known = ax => weekBy.get(ax) || onMap.get(ax) || {};
function mergePapers(list) {
  const merged = new Map();
  for (const i of list) {
    const ax = arxivOf(i), key = ax || norm(i.title), k = known(ax);
    let p = merged.get(key);
    if (!p) merged.set(key, p = { ...i, arxiv: ax, votes: [], total: 0, pub: null, listed: null, copies: [] });
    p.copies.push(i);
    if (i.score != null && votedSource(i)) { p.votes.push({ where: voteSite(i.source), n: i.score, at: i.score_at, url: i.url }); p.total += i.score; }
    const voted = votedSource(i), listed = voted ? i.listed || i.date : null;
    const pub = i.scape ? null : !voted || i.listed ? i.date : (weekBy.get(ax) || {}).date || null;
    if (listed && !(p.listed && p.listed <= listed)) { p.listed = listed; p.listedBy = voteSite(i.source); }
    if (pub && !(p.pub && p.pub <= pub)) p.pub = pub;
    if (i.scape) p.scape = i.date;
    p.summary ||= i.summary; p.by ||= i.by; p.authors ||= i.authors || k.authors; p.field ||= i.field || k.field; p.cats ||= i.cats || k.cats;
    if (i.orgs && !(p.orgs && p.orgs.length >= i.orgs.length)) p.orgs = i.orgs;
    if (i.affil && p.affil !== i.affil) p.affil = [...new Set([...(p.affil || []), ...i.affil])];
  }
  for (const p of merged.values()) { p.title = tidy(p.title); p.date = p.pub || p.listed || p.date; p.votes.sort((a, b) => b.n - a.n); }
  return [...merged.values()];
}
// Everything about papers that is worked out from the data once: in begin(), and again when papers.json arrives.
function indexPapers() {
  papers = mergePapers(data.items.filter(i => i.kind === 'paper'));
  paperOf = new Map(papers.flatMap(p => p.copies.map(c => [c.id, p])));
  hot = new Map(papers.filter(p => p.arxiv && p.listed).map(p => [p.arxiv, p]));
  topTotal = Math.max(1, ...papers.map(p => p.total));
  // The second copy of a paper is left out of the wire and the counts, so one paper is not two items. Newest first
  // by where each item is placed: a paper by when it was listed, so everything here falls inside the 14 days held.
  live = data.items.filter(i => i.kind !== 'paper' || !paperOf.has(i.id) || paperOf.get(i.id).copies[0] === i).sort((a, b) => placed(b) - placed(a));
}
const mostVoted = (a, b) => b.total - a.total || (b.listed || 0) - (a.listed || 0);
// The papers of the two trending lists (alphaXiv, Hugging Face) whose listing date falls in the last `days` days.
// A paper known only from arXiv's own feed was never on either list and is not among them.
const trendPapers = (days = 14) => papers.filter(p => p.listed && p.listed > data.generated - days * DAY);
// alphaXiv states no listing date, so an alphaXiv listing date is the time of the collection run that first saw the
// paper on its list. When that run is the first on record, or the first after a stop of more than 12 hours, the
// paper may have been on the list for days already: the date is then an upper bound ("on or before").
function sighting(t) {
  if (!runs.length || t <= runs[0]) return { bound: true, why: 'that was the first collection run on record, so the paper may have been on the list before collecting began' };
  let k = runs.length - 1; while (k > 0 && runs[k] > t) k--;
  const stop = runs[k] - runs[k - 1];
  return stop > GAP ? { bound: true, why: `collecting had stopped for ${span(stop)} before that run, so the paper may have been listed at any time in that stop` } : { bound: false };
}
// The listing date of a merged paper in words: "trending since 30 Nov" when Hugging Face gives the day it listed
// the paper, "first seen on alphaXiv 30 Nov" or "first seen on alphaXiv on or before 30 Nov" otherwise.
function listedText(p) {
  if (!p.listed) return ['', ''];
  if (p.listedBy !== 'alphaXiv') return [`trending since ${dayS(p.listed)}`, `Hugging Face put it on its daily list ${fullS(p.listed)}.`];
  const s = sighting(p.listed);
  return [`first seen on alphaXiv ${s.bound ? 'on or before ' : ''}${dayS(p.listed)}`,
    `This site first saw it on alphaXiv's trending list ${fullS(p.listed)}, the time of a collection run. alphaXiv states no listing date` + (s.bound ? `, and ${s.why}.` : '.')];
}
const rankedPapers = () => trendPapers().filter(p => found(p, paperText)).sort(mostVoted);
const paperText = p => `${p.title} ${p.summary || ''} ${p.authors || ''} ${(p.orgs || []).join(' ')} ${p.by || ''} ${(p.affil || []).join(' ')} ${p.arxiv || ''} ${p.field || ''}`;
// A vote count: the number, the site, how old the reading is, and a link to the page it was read from.
function voteEl(v) {
  const a = ext('', v.url, 'vote'); a.append(el('b', '', v.n), ` on ${v.where}`);
  if (v.at) a.append(el('span', 'age', `${ago(v.at)} ago`));
  a.title = `${plural(v.n, 'vote')} on ${v.where}` + (v.at ? ` when last read, ${whenS(v.at)} (${ago(v.at)} ago)` : '. When this count was read is not recorded') + '. Open the page to check it.';
  return a;
}
function votesRow(p) {
  const box = el('div', 'votes');
  if (p.votes.length > 1) { const t = el('span', 'vote sum'); t.append(el('b', '', p.total), ' votes in all'); box.append(t); }
  for (const v of p.votes) box.append(voteEl(v));
  return box;
}
// "Published 25 Nov, trending since 30 Nov": each part only when it is known. A paper known only from Paperscape's
// map has no publication date here: it shows the day Paperscape listed it, which is a day and no time.
function paperDates(p) {
  const [listed, how] = listedText(p), scape = !p.pub && p.scape ? `Listed on Paperscape ${dayS(p.scape, 'UTC')}` : '';
  const text = [p.pub ? `Published ${dayS(p.pub)}` : scape, listed].filter(Boolean).join(', '), s = el('span', 'pdates', text && text[0].toUpperCase() + text.slice(1));
  s.title = [p.pub ? `Published ${fullS(p.pub)}.` : scape ? `The publication date is not held here. Paperscape listed the paper on ${dayS(p.scape, 'UTC')}, which can be a day or more after arXiv published it.` : 'The publication date is not known.', how].join(' ').trim();
  return s;
}
const orgList = p => p.orgs && p.orgs.length ? p.orgs : p.by ? [p.by] : [];
// The organisations on a paper: the first three and how many more, or all of them where the list is about one of them.
function orgsEl(p, all) {
  const o = orgList(p); if (!o.length) return '';
  const s = el('div', 'by', all || o.length <= 4 ? o.join(', ') : `${o.slice(0, 3).join(', ')} and ${o.length - 3} more`); s.title = o.join(', ');
  return s;
}

function paperRow(p, brief, ctx, allOrgs) {
  const row = el('div', 'item'), by = el('div', 'by');
  if (p.field) by.append(fieldDot(p.field), ` ${p.field}. `);
  by.append(paperDates(p));
  row.append(link(p, 't', ctx));
  if (p.authors) row.append(el('div', 'by', p.authors));
  row.append(orgsEl(p, allOrgs), by);
  if (p.summary && !brief) row.append(el('div', 's clamp', p.summary));
  if (p.votes.length) row.append(votesRow(p));
  return row;
}

function renderPapers() {
  const box = $('papers'), list = rankedPapers().slice(0, 40); box.replaceChildren();
  for (const p of list) box.append(paperRow(p, false, list));
  if (!list.length) box.append(el('p', 'empty', q ? `No trending paper matches “${q}”.` : 'No papers yet.'));
}

const likedPosts = () => data.items.filter(i => i.kind === 'post' && hit(i) && bucket(i) < 4).sort((a, b) => (b.score || 0) - (a.score || 0));
function postRow(i, ctx) {
  const row = el('div', 'item'), who = el('div', 'who');
  who.append(el('b', '', i.source.replace(' (Bluesky)', '')), timeEl(i.date, whenS(i.date), 'when'), el('span', 'likes', `${i.score || 0} likes`));
  row.append(who, link(i, 'post clamp', ctx));
  return row;
}

function renderSocial() {
  const box = $('social'), list = likedPosts().slice(0, 30); box.replaceChildren();
  for (const i of list) box.append(postRow(i, list));
  if (!list.length) box.append(el('p', 'empty', q ? `No post of the last 4 days matches “${q}”.` : 'No posts in the last 4 days.'));
}

// Items per UTC day, the same days as the Daily tab, so the two can be checked against each other: a paper counts
// on the day it entered a trending list, as the archive files it. The count stands on each bar. A day with a gap
// in collecting is faint.
function renderDays(items, g = $('days')) {
  g.replaceChildren();
  const L = 26, T = 13, B = 18, W = 400, H = 128, ph = H - T - B, step = (W - L) / N, bw = 15, day0 = Math.floor(data.generated / DAY);
  const counts = Array.from({ length: N }, () => Object.fromEntries(cats.map(c => [c, 0])));
  for (const i of items) { const n = day0 - Math.floor(placed(i) / DAY); if (n >= 0 && n < N && i.category in counts[n]) counts[n][i.category]++; }
  const totals = counts.map(d => Object.values(d).reduce((a, b) => a + b, 0));
  const top = Math.max(...totals), unit = top > 200 ? 100 : top > 80 ? 50 : top > 40 ? 20 : top > 16 ? 10 : top > 8 ? 5 : 2, max = Math.max(unit, Math.ceil(top / unit) * unit);
  const y = v => T + ph - v / max * ph;
  for (let v = 0; v <= max; v += unit) {
    g.append(svg('line', { class: 'gridline', x1: L, x2: W, y1: y(v), y2: y(v) }));
    g.append(svg('text', { x: L - 5, y: y(v) + 3.5, 'text-anchor': 'end' }, v));
  }
  for (let n = N - 1; n >= 0; n--) {
    const x0 = L + (N - 1 - n) * step, x = x0 + (step - bw) / 2, col = svg('g', { class: 'col' }), ts = (day0 - n) * DAY + DAY / 2, flags = { day: utcDay(ts), ...dayFlags.get(utcDay(ts)) }, note = dayNote(flags), faint = note === 'incomplete' || !!flags.gap_hours;
    col.append(svg('rect', { class: 'hit', x: x0, y: T, width: step, height: ph }));
    let acc = 0; const used = cats.filter(c => counts[n][c]);
    used.forEach((c, k) => {
      const y1 = y(acc + counts[n][c]), h = Math.max(1, y(acc) - y1 - 1.5), r = k === used.length - 1 ? Math.min(3, h) : 0;
      acc += counts[n][c];
      // Square at the baseline, rounded only on the top of the stack.
      col.append(svg('path', { fill: color(c), opacity: faint ? .35 : 1, d: `M${x} ${y1 + h}V${y1 + r}Q${x} ${y1} ${x + r} ${y1}H${x + bw - r}Q${x + bw} ${y1} ${x + bw} ${y1 + r}V${y1 + h}Z` }));
    });
    if (totals[n]) col.append(svg('text', { class: 'val', x: x + bw / 2, y: y(totals[n]) - 3, 'text-anchor': 'middle' }, totals[n]));
    // Every other day is named, and the newest always: each bar is one UTC day, named by its own date.
    if (n % 2 === 0) col.append(svg('text', { x: x + bw / 2, y: H - 5, 'text-anchor': 'middle' }, fmt(ts, { day: 'numeric', ...(n >= N - 2 && { month: 'short' }) }, 'UTC')));
    tip(col, t => {
      const head = el('div', 'row t', fmt(ts, { weekday: 'short', day: 'numeric', month: 'short' }, 'UTC') + ' (UTC day)');
      head.append(el('b', '', totals[n])); t.append(head);
      if (note) t.append(el('div', '', note === 'in progress' ? 'Still in progress' + (flags.gap_hours ? `, and collecting stopped for ${Math.round(flags.gap_hours)} hours in or around it` : '') : 'Incomplete: collecting had not started or stopped for more than 12 hours'));
      for (const c of used) { const r = el('div', 'row'); r.append(dot(c), c, el('b', '', counts[n][c])); t.append(r); }
    });
    g.append(col);
  }
}

function renderHeat(items) {
  const box = $('heat'); box.replaceChildren();
  const rows = new Map(), day0 = Math.floor(data.generated / DAY);
  for (const i of items) { const b = day0 - Math.floor(placed(i) / DAY); if (b < 0 || b >= N) continue;
    const r = rows.get(i.source) || { name: i.source, c: i.category, days: Array(N).fill(0), n: 0 }; r.days[b]++; r.n++; rows.set(i.source, r); }
  const list = [...rows.values()].sort((a, b) => b.n - a.n).slice(0, 9), max = Math.max(1, ...list.flatMap(r => r.days));
  for (const r of list) {
    const row = el('div', 'heat'), name = el('div', 'name'), cells = el('div', 'cells');
    name.append(dot(r.c), ' ' + r.name); name.title = `${r.name} (${r.c})`;
    for (let b = N - 1; b >= 0; b--) {
      const cell = el('i'); if (r.days[b]) cell.style.background = `rgba(42, 120, 214, ${(.18 + .82 * r.days[b] / max).toFixed(2)})`;
      tip(cell, t => t.append(el('div', 't', r.name), el('div', '', `${plural(r.days[b], 'item')} on ${dayS((day0 - b) * DAY + DAY / 2, 'UTC')} (UTC day)`)));
      cells.append(cell);
    }
    row.append(name, cells, el('div', 'v', r.n)); box.append(row);
  }
  if (!list.length) box.append(el('p', 'empty', 'Nothing to show.'));
}

// The header button says how many sources there are and how many are failing. It opens the Sources tab.
function renderSourceButton() {
  const bad = data.sources.filter(s => s.error).length;
  $('srcbtn').textContent = `${data.sources.length} sources` + (bad ? `, ${bad} failing` : '');
  for (const n of document.querySelectorAll('.src-n')) n.textContent = data.sources.length;
}

// ---------- Map tab: the same data as one interactive picture ----------
const FIELDS = ['Vision', 'Machine learning', 'Language', 'AI and agents', 'Robotics', 'Other'];
const fieldColor = f => `var(--s${FIELDS.indexOf(f) + 1})`;
const short = (s, n) => s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s;
const sub = text => el('h3', 'sub', text);
// Each lens keeps its own time window: news opens on 3 days, papers on a week, like the Papers tab.
const WIN = { news: 3, papers: 7 }, wins = { ...WIN };
let view = null, lens = 'news', win = 3, field = 'All', picked = null, mapCat = null, home = null;
let zoomer, sim, mapNodes = [], mapPts = [], restyle = () => {}, rescale = () => {}, tapAt = () => false, drawn = '';
function setLens(l) { lens = l; win = wins[l]; press('lens', $('lens').querySelector(`[data-lens="${l}"]`)); press('window', $('window').querySelector(`[data-days="${win}"]`)); }
// The line under the map: what the picture is, and with a search typed, how much of it matches.
let mapBase = '';
function mapNote(n, total, noun) {
  const box = $('maphint'); box.replaceChildren();
  if (n != null) box.append(el('b', '', n ? `${n} of ${total} ${noun}s on this map ${n === 1 ? 'matches' : 'match'} “${q}”: the rest are faded. `
    : `No ${noun} on this map matches “${q}”. The bar under the header counts what every tab holds. `));
  box.append(mapBase);
}
const stacked = () => matchMedia('(max-width: 980px)').matches;  // the panel sits under the map, not beside it
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function drawMap() {
  if (!window.d3) { $('maphint').textContent = 'The map could not load. The Screen tab shows the same news.'; renderDetail(); return; }
  const { width: W, height: H } = $('map').getBoundingClientRect();
  if (!W || !H) return;
  const root = d3.select('#mapzoom'), board = d3.select('#map'), was = picked;
  root.selectAll('*').remove(); if (sim) sim.stop(); $('tip').hidden = true;
  picked = null; mapCat = cat; restyle = rescale = () => {}; tapAt = () => false; drawn = `${W}x${H}`;
  if (!FIELDS.includes(field)) field = 'All';  // "no field known" is a filter of the Papers tab only
  zoomer = d3.zoom().scaleExtent([.25, 60]).on('zoom', e => { root.attr('transform', e.transform); rescale(e.transform.k); });
  board.call(zoomer).on('dblclick.zoom', null).on('click', e => { if (e.target === $('map') && !tapAt(e)) pick(null); });
  renderLegend();  // first: how far down the controls reach depends on it
  home = (lens === 'news' ? drawNews : drawPapers)(root, W, H, fitter(W, H));
  board.call(zoomer.transform, home);
  // A redraw (a resize, another window or area) keeps what was picked, if it is still on the map.
  if (was && (was.type === 'topic' ? lens === 'news' && mapNodes.some(n => n.term === was.term) : lens === 'papers' && mapPts.some(p => p.id === was.id))) picked = was;
  restyle(); renderDetail(); writeState();
}

// The view that fits [x0, y0, x1, y1] into the part of the board the controls above and the hint below leave clear.
const fitter = (W, H) => ([x0, y0, x1, y1]) => {
  const box = $('map').getBoundingClientRect(), hint = $('maphint').getBoundingClientRect();
  const top = Math.max(0, ...[...$('mapbar').children].map(c => c.getBoundingClientRect().bottom - box.top)) + 10;
  const foot = (hint.height && hint.top < box.bottom ? box.bottom - hint.top : 0) + 10, h = Math.max(60, H - top - foot);
  const k = Math.min(W / (x1 - x0), h / (y1 - y0)) * .92;
  return d3.zoomIdentity.translate(W / 2, top + h / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
};

// News lens: a network of the topics in the headlines.
function drawNews(root, W, H, fit) {
  const pool = live.filter(i => inArea(i) && (cat !== 'All' || !i.kind));
  // Ask for more sources per topic over longer windows, so the map keeps to what many outlets are writing about.
  // A phone-sized board gets fewer topics, so the picture needs less shrinking to fit.
  const nodes = mapNodes = topics(pool, cat !== 'All' || win === 1 ? 2 : win === 3 ? 4 : 5, win, data.generated, cat !== 'All').slice(0, W < 640 ? 20 : 44);
  mapBase = nodes.length
    ? `A bubble is a topic in the headlines of the last ${win === 1 ? '24 hours' : win + ' days'}. Its size is how many sources mention it and its ring shows which areas its headlines come from. Lines join topics that share headlines. `
      + (matchMedia('(pointer: coarse)').matches ? 'Drag to move, pinch to zoom, tap a bubble.' : 'Drag, scroll to zoom, click a bubble.')
    : `Too few headlines ${cat === 'All' ? '' : `in ${cat} `}to draw a map${win < 14 ? '. Try a longer window' : cat === 'All' ? '' : '. Try another area'}.`;
  mapNote();
  if (!nodes.length) return fit([-1, -1, 1, 1]);
  // Two topics are linked when the same headlines mention both.
  const of = new Map(), pairs = new Map();
  for (const n of nodes) for (const i of n.items) of.set(i.id, [...(of.get(i.id) || []), n.term]);
  for (const terms of of.values()) for (let a = 0; a < terms.length; a++) for (let b = a + 1; b < terms.length; b++) {
    const key = terms[a] + '|' + terms[b]; pairs.set(key, (pairs.get(key) || 0) + 1);
  }
  const links = [...pairs].filter(([, w]) => w >= 2).sort((a, b) => b[1] - a[1]).slice(0, 110)
    .map(([key, w]) => ({ source: key.split('|')[0], target: key.split('|')[1], w }));
  const rad = d3.scaleSqrt().domain([0, d3.max(nodes, n => n.src.size)]).range([0, Math.min(W, H) * .11]);
  const byTerm = new Map(nodes.map(n => [n.term, n]));
  // The name goes inside the bubble, one word per line, if it can be read there at `min` (layout units).
  // Otherwise it goes underneath.
  const label = (n, min) => {
    n.lines = n.term.toUpperCase().split(' ');
    const room = n.r - n.ring - 2, longest = Math.max(...n.lines.map(l => l.length));
    n.fs = Math.min(22, room * 1.85 / (longest * .64), room * 1.5 / n.lines.length);
    n.inside = n.fs >= Math.max(8.5, min); n.sub = Math.max(9.5, min, n.fs * .68); n.count = n.inside && n.r > 36 && n.sub * 5.6 < room * 1.8;
    if (!n.inside) { n.fs = Math.max(10.5, min * 1.1); n.lines = [n.term.toUpperCase()]; }
  };
  for (const n of nodes) {
    const mix = {}; for (const i of n.items) mix[i.category] = (mix[i.category] || 0) + 1;
    n.mix = cats.filter(c => mix[c]).map(c => [c, mix[c]]); n.near = new Map();
    n.r = Math.max(13, rad(n.src.size)); n.ring = Math.max(3.5, n.r * .17);
    label(n, 0);
  }
  for (const l of links) { byTerm.get(l.source).near.set(l.target, l.w); byTerm.get(l.target).near.set(l.source, l.w); }
  const half = n => n.inside ? n.r : Math.max(n.r, n.term.length * n.fs * .33);  // half the width a bubble and its name need
  sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(n => n.term).distance(l => l.source.r + l.target.r + 22).strength(l => Math.min(.9, .12 + l.w / 14)))
    .force('charge', d3.forceManyBody().strength(n => -30 - n.r * 12))
    .force('collide', d3.forceCollide(n => half(n) + (n.inside ? 9 : 13)).iterations(3))
    .force('x', d3.forceX(0).strength(.06)).force('y', d3.forceY(0).strength(.06 * W / H)).stop();
  for (let k = 0; k < 320; k++) sim.tick();
  const extent = () => [d3.min(nodes, n => n.x - half(n)), d3.min(nodes, n => n.y - n.r),
    d3.max(nodes, n => n.x + half(n)), d3.max(nodes, n => n.y + n.r + (n.inside ? 4 : 6 + n.fs * 1.2))];
  // Fitted to a small board the picture shrinks. Names that would end up under 9px on screen move under their
  // bubble at a readable size, and the layout makes room for them.
  let fitted = fit(extent());
  if (fitted.k < 1) {
    const min = 9 / fitted.k; nodes.forEach(n => label(n, min));
    sim.force('collide').radius(n => half(n) + (n.inside ? 9 : 13)); sim.alpha(.5);
    for (let k = 0; k < 200; k++) sim.tick();
    fitted = fit(extent());
  }

  const edge = root.append('g').selectAll('line').data(links).join('line').attr('class', 'edge').attr('stroke-width', l => Math.min(7, .6 + Math.sqrt(l.w)));
  // The bubbles are one Tab stop, like a long list: the arrow keys move between them, biggest first.
  const node = root.append('g').attr('data-rove', '').selectAll('g').data(nodes).join('g').attr('class', 'node').attr('tabindex', (n, k) => k ? -1 : 0)
    .attr('role', 'button').attr('aria-label', n => `${n.term}, ${n.src.size} sources`).attr('data-key', n => 'node:' + n.term);
  node.append('circle').attr('class', 'halo').attr('r', n => n.r + 4);
  node.append('circle').attr('class', 'disc').attr('r', n => n.r);
  const arc = d3.arc(), pie = d3.pie().sort(null).value(d => d[1]);
  node.selectAll('path').data(n => pie(n.mix).map(a => ({ n, a }))).join('path')
    .attr('d', d => arc({ innerRadius: d.n.r - d.n.ring, outerRadius: d.n.r, startAngle: d.a.startAngle, endAngle: d.a.endAngle, padAngle: d.n.mix.length > 1 ? .05 : 0 }))
    .attr('fill', d => color(d.a.data[0]));
  node.each(function (n) {
    const g = d3.select(this), rows = n.lines.length + (n.count ? .8 : 0), top = n.inside ? -(rows - 1) * n.fs * .56 : n.r + 13;
    n.lines.forEach((line, k) => g.append('text').attr('font-size', n.fs).attr('y', top + k * n.fs * 1.12).attr('dy', '.35em').text(line));
    if (n.count) g.append('text').attr('class', 'sub').attr('font-size', n.sub).attr('y', top + n.lines.length * n.fs * 1.12).attr('dy', '.35em').text(`${n.src.size} sources`);
  });
  const place = () => {
    edge.attr('x1', l => l.source.x).attr('y1', l => l.source.y).attr('x2', l => l.target.x).attr('y2', l => l.target.y);
    node.attr('transform', n => `translate(${n.x},${n.y})`);
  };
  place(); sim.on('tick', place);
  if (!calm()) {  // the bubbles open out from the middle
    node.attr('transform', n => `translate(${n.x * .15},${n.y * .15}) scale(.15)`).transition().duration(750).ease(d3.easeCubicOut)
      .attr('transform', n => `translate(${n.x},${n.y}) scale(1)`);
    edge.attr('opacity', 0).transition().delay(550).duration(400).attr('opacity', 1).on('end', function () { this.removeAttribute('opacity'); });
  }
  let over = null;
  node.call(d3.drag().on('start', (e, n) => { sim.alphaTarget(.12).restart(); n.fx = n.x; n.fy = n.y; })
      .on('drag', (e, n) => { n.fx = e.x; n.fy = e.y; }).on('end', (e, n) => { sim.alphaTarget(0); n.fx = n.fy = null; }))
    .on('click', (e, n) => { e.stopPropagation(); pick({ type: 'topic', term: n.term }); })
    // From the keyboard, focus follows into the panel: its first control would be dozens of Tab presses away.
    .on('keydown', (e, n) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); wantFocus = 'detail-title'; pick({ type: 'topic', term: n.term }); } })
    .on('pointerenter', (e, n) => { over = n; restyle(); }).on('pointerleave', () => { over = null; restyle(); })
    .each(function (n) { tip(this, t => {
      const head = el('div', 'row t', n.term.toUpperCase()); head.append(el('b', '', n.src.size));
      t.append(head, el('div', '', `${n.src.size} sources, ${n.recent} headlines`), el('div', '', short(n.items[0].title, 90)));
    }); });
  // With a search typed, a topic stays lit when its name or one of its headlines matches.
  const lit = n => hasWords(norm(n.term), qWords) || n.items.some(hit);
  restyle = () => {
    const focus = over || byTerm.get(picked && picked.term);
    node.classed('on', n => !!picked && n.term === picked.term).attr('aria-pressed', n => !!picked && n.term === picked.term)
      .classed('dim', n => (!!focus && n !== focus && !focus.near.has(n.term)) || (!!q && !lit(n)));
    edge.classed('dim', l => focus ? l.source !== focus && l.target !== focus : !!q);
    mapNote(q ? nodes.filter(lit).length : null, nodes.length, 'topic');
  };
  return fitted;
}

// Papers lens: new AI papers at their positions on Paperscape's map of arXiv. The window counts back from the
// newest paper Paperscape has placed, which can be days behind arXiv, and the line under the map gives the dates.
const mapText = p => { const w = weekBy.get(p.arxiv), h = hot.get(p.arxiv); return `${p.title} ${p.authors} ${(w && w.authors) || ''} ${(w && w.summary) || (h && h.summary) || ''} ${p.arxiv} ${p.field}`; };
const nearPapers = (p, n = 8) => mapPts.filter(o => o !== p).map(o => [(o.x - p.x) ** 2 + (o.y - p.y) ** 2, o]).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, o]) => o);
function drawPapers(root, W, H, fit) {
  const pm = data.papermap;
  if (!pm || !pm.papers || !pm.papers.length) { mapPts = []; mapBase = 'The paper map is not available right now. The Papers tab lists the papers.'; mapNote(); return fit([-1, -1, 1, 1]); }
  const newest = Math.max(...pm.papers.map(p => p.date));
  const pts = mapPts = pm.papers.filter(p => p.date > newest - win * DAY && (field === 'All' || p.field === field)).map(p => ({ ...p, src: p, title: tidy(p.title), hot: hot.get(p.arxiv) }));
  const oldest = Math.min(newest, ...pts.map(p => p.date));
  mapBase = `${pts.length.toLocaleString()} new AI papers${field === 'All' ? '' : ` in ${field}`} that Paperscape has placed, listed there from ${dayS(oldest, 'UTC')} to ${dayS(newest, 'UTC')}: the newest ${win === 1 ? 'day' : win + ' days'} on its map, which can run behind arXiv. `
    + 'Each dot is a paper, placed near the work it cites. Ringed dots are on the trending list of alphaXiv or Hugging Face. '
    + (matchMedia('(pointer: coarse)').matches ? 'Pinch to zoom, tap a dot.' : 'Scroll to zoom, click a dot.') + ' The panel lists every paper too.';
  mapNote();
  // Frame the main body of the map: a few AI papers sit far off among other sciences.
  const xs = pm.papers.map(p => p.x).sort(d3.ascending), ys = pm.papers.map(p => p.y).sort(d3.ascending);
  const x0 = d3.quantile(xs, .02), x1 = d3.quantile(xs, .98), y0 = d3.quantile(ys, .02), y1 = d3.quantile(ys, .98);
  const s = Math.min(W / (x1 - x0), H / (y1 - y0));
  for (const p of pts) { p.px = (p.x - x0) * s; p.py = (p.y - y0) * s; p.r0 = p.hot ? 5 + 6 * Math.sqrt(Math.min(1, p.hot.total / topTotal)) : 2.7; }
  pts.sort((a, b) => !!a.hot - !!b.hot);  // trending dots on top
  // Region names, biggest cluster first: a name that would print over another waits until you zoom in.
  const regs = (pm.labels || []).slice().sort((a, b) => (b.n || 0) - (a.n || 0));
  const region = root.append('g').selectAll('text').data(regs).join('text').attr('class', 'region')
    .attr('x', l => (l.x - x0) * s).attr('y', l => (l.y - y0) * s).text(l => l.text);
  const ties = root.append('g');  // lines from the picked paper to its nearest neighbours, under the dots
  const dot = root.append('g').selectAll('circle').data(pts).join('circle').attr('class', p => 'pdot' + (p.hot ? ' hot' : ''))
    .attr('cx', p => p.px).attr('cy', p => p.py).attr('fill', p => fieldColor(p.field));
  const ring = root.append('circle').attr('class', 'pring').attr('display', 'none');
  const name = root.append('g').selectAll('text').data(pts.filter(p => p.hot).sort((a, b) => b.hot.total - a.hot.total).slice(0, 30)).join('text')
    .attr('class', 'plabel').text(p => p.label = short(p.title, 42));
  dot.on('click', (e, p) => { e.stopPropagation(); pick({ type: 'paper', id: p.id }); })
    .each(function (p) { tip(this, t => {
      t.append(el('div', 't', p.title), el('div', '', `${p.field}. ${p.authors}`));
      if (p.hot && p.hot.votes.length) t.append(el('div', '', p.hot.votes.map(v => `${v.n} on ${v.where}`).join(', ')));
    }); });
  let kNow = 1, sel = null;
  const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const mark = () => { if (sel) ring.attr('cx', sel.px).attr('cy', sel.py).attr('r', sel.r0 / Math.sqrt(kNow) + 7 / kNow); };
  // Dots and names keep a readable size on screen however far in you zoom.
  rescale = k => {
    kNow = k;
    dot.attr('r', p => p.r0 / Math.sqrt(k));
    name.attr('font-size', 11.5 / k).attr('stroke-width', 3 / k).attr('x', p => p.px + p.r0 / Math.sqrt(k) + 4 / k).attr('y', p => p.py + 4 / k);
    region.attr('font-size', 12.5 / k).attr('stroke-width', 4 / k);
    // A name shows only where it fits: region names first, then papers from the most voted down. More appear as you zoom in.
    const taken = [];
    region.attr('display', l => {
      const w = l.text.length * 8.8 + 8, x = (l.x - x0) * s * k, y = (l.y - y0) * s * k, box = [x - w / 2, y - 14, x + w / 2, y + 6];
      if (taken.some(t => overlap(box, t))) return 'none';
      taken.push(box); return null;
    });
    name.attr('display', p => {
      const x = p.px * k + p.r0 * Math.sqrt(k) + 4, y = p.py * k, box = [x, y - 9, x + p.label.length * 6.2 + 6, y + 7];
      if (taken.some(t => overlap(box, t))) return 'none';
      taken.push(box); return null;
    });
    mark();
  };
  // With a search typed, the dots whose title, authors or abstract match stay lit.
  const lit = p => found(p.src, mapText);
  restyle = () => {
    sel = (picked && pts.find(p => p.id === picked.id)) || null;
    dot.classed('on', p => p === sel).classed('dim', p => !!q && !lit(p));
    ring.attr('display', sel ? null : 'none'); mark();
    ties.selectAll('line').data(sel ? nearPapers(sel) : []).join('line').attr('class', 'ptie').attr('x1', sel && sel.px).attr('y1', sel && sel.py).attr('x2', o => o.px).attr('y2', o => o.py);
    mapNote(q ? pts.filter(lit).length : null, pts.length, 'paper');
  };
  // Dots are a few pixels across: a tap or click on empty map picks the nearest one within 16px on screen.
  const near = pts.length && d3.Delaunay.from(pts, p => p.px, p => p.py);
  tapAt = e => {
    if (!near) return false;
    const t = d3.zoomTransform($('map')), [x, y] = t.invert(d3.pointer(e, $('map'))), p = pts[near.find(x, y)];
    if (!p || Math.hypot(p.px - x, p.py - y) * t.k > 16) return false;
    pick({ type: 'paper', id: p.id }); return true;
  };
  return fit([0, 0, (x1 - x0) * s, (y1 - y0) * s]);
}

function renderLegend() {
  const box = $('legend'), news = lens === 'news', current = news ? cat : field; box.replaceChildren();
  for (const name of news ? cats : FIELDS) {
    const chip = el('button', 'chip' + (current === name ? ' on' : '')), d = el('span', 'dot');
    d.style.setProperty('--c', news ? color(name) : fieldColor(name)); chip.append(d, name);
    chip.setAttribute('aria-pressed', current === name); chip.dataset.key = (news ? 'area:' : 'field:') + name;
    chip.onclick = () => { if (news) { cat = current === name ? 'All' : name; update(); } else { field = current === name ? 'All' : name; drawMap(); } };
    box.append(chip);
  }
}

// Picking a topic or a paper is a step in the browser's history, so Back returns to the one before. `how` is
// 'pop' when Back or Forward asked for it: then nothing is added and the page does not move.
const samePick = (a, b) => !a === !b && (!a || (a.type === b.type && a.term === b.term && a.id === b.id));
function pick(p, how) {
  if (p && how !== 'pop' && !samePick(p, picked)) step('pick');
  picked = p; $('tip').hidden = true; restyle(); renderDetail(); writeState();
  const at = p && p.type === 'paper' && mapPts.find(x => x.id === p.id);
  if (at) goTo(at);  // bring the picked paper to the middle
  // On a phone the panel is under the map: bring it into view, or the tap seems to do nothing.
  if (p && how !== 'pop' && stacked()) $('detail').scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
}
// The panel's Back: the step before, when this pick added one, so a paper reached from another returns to it.
function unpick() {
  const was = picked;
  if (history.state && history.state.k === 'pick' && history.state.n) history.back(); else pick(null);
  if (stacked()) $('view-map').scrollIntoView({ block: 'start' });
  const node = was && was.type === 'topic' && document.querySelector(`[data-key="${CSS.escape('node:' + was.term)}"]`);
  if (node) node.focus({ preventScroll: true });
}
const goTo = p => d3.select('#map').transition().duration(calm() ? 0 : 450).call(zoomer.translateTo, p.px, p.py);

function renderDetail() {
  const box = $('detail-body'); box.replaceChildren(); box.scrollTop = 0;
  $('detail-close').hidden = $('detail-copy').hidden = !picked; $('detail-copy').textContent = 'Copy link';
  if (!picked) {
    $('detail-title').textContent = lens === 'news' ? (q ? `Search: “${q}”` : 'Right now') : 'Trending on the paper map';
    if (lens === 'news') overviewNews(box); else overviewPapers(box);
  } else if (picked.type === 'topic') topicCard(box, mapNodes.find(n => n.term === picked.term));
  else paperCard(box, mapPts.find(p => p.id === picked.id));
  land();
}

function overviewNews(box) {
  let n = 0;
  // A search typed on the map: what it found is listed here, since the bubbles can only fade.
  if (q) {
    const hits = live.filter(match);
    box.append(sub(`${hits.length.toLocaleString()} ${hits.length === 1 ? 'item matches' : 'items match'} in the last 14 days`));
    hits.slice(0, 25).forEach(i => box.append(wireRow(i, hits)));
    if (hits.length > 25) { const b = el('button', 'btn morebtn', `All ${hits.length.toLocaleString()} on the Screen tab`); b.onclick = () => { step(); show('screen'); }; box.append(b); }
    if (!hits.length) box.append(el('p', 'empty', 'No headline, paper or post matches. The bar under the header counts what the other tabs hold.'));
  }
  if (follows.length && !q) {
    box.append(sub('Your watchlist'));
    for (const f of follows) {
      const list = itemsFor(f), nw = fresh(list), b = el('button', 'item'), c = f.kind === 'conf' && confFollowed(f.name);
      b.append(el('div', 't', f.kind === 'topic' ? f.name.toUpperCase() : f.name),
        el('div', 'by', f.kind === 'conf' ? c.text : (nw.length ? `${nw.length} new since your last visit. ` : '') + followLine(f, list)));
      b.onclick = () => f.kind === 'conf' ? openConf(c.st && c.st.e.id) : f.kind === 'topic' ? openTopic(f.name) : f.kind === 'source' ? openSource(f.name) : openEntity(f.name); box.append(b);
    }
  }
  const visible = (data.stories || []).map(s => [s, s.ids.map(id => byId[id]).filter(Boolean)]).filter(([, items]) => items.some(match)).slice(0, 6);
  const leads = visible.map(([, items]) => items[0]);
  if (visible.length || !q) {
    const h = sub('Top stories of the last 4 days'), wk = el('button', 'lnk', 'This week'); wk.title = 'The top stories of the last 7 days, on the Daily tab';
    wk.onclick = () => openSpan('week'); h.append(' ', wk); box.append(h);
  }
  for (const [s, items] of visible) {
    const row = el('div', 'item'), by = el('div', 'by', `${plural(storyCount(s, items), 'source')}, `); n++;
    by.append(timeEl(s.date, aged(s.date))); row.append(link(items[0], 't', leads), by); box.append(row);
  }
  if (!n && !q) box.append(el('p', 'empty', 'No story here is covered by two or more sources.'));
  const top = rankedPapers().slice(0, 5), posts = likedPosts().slice(0, 3);
  if (top.length) { box.append(sub('Trending papers, most voted')); top.forEach(p => box.append(paperRow(p, true, top))); }
  if (posts.length) { box.append(sub('Most liked posts')); posts.forEach(i => box.append(postRow(i, posts))); }
}

function topicCard(box, n) {
  if (!n) return;
  $('detail-title').textContent = n.term.toUpperCase();
  const stats = el('div', 'stats'), figure = (value, label) => { const d = el('div'); d.append(el('b', '', value), el('span', '', label)); return d; };
  stats.append(figure(n.src.size, 'sources'), figure(n.recent, win === 1 ? 'headlines in 24 hours' : `headlines in ${win} days`));
  if (win === 3 && n.change !== undefined) { const d = el('div'); d.append(change(n.change), el('span', '', ` against the ${baseDays} complete days before`)); stats.append(d); }
  stats.append(followButton('topic', n.term));
  const bars = el('div', 'bigspark'), mix = el('div', 'mix'); bars.append(spark(n.days, '', win));
  for (const [c, v] of n.mix) { const part = el('span'); part.style.flex = v; part.style.setProperty('--c', color(c)); part.title = `${c}: ${v}`; mix.append(part); }
  box.append(stats, bars, el('div', 'cap', 'Headlines per day over 14 days, counted back from the last collection. The window is inked and days with a gap in collecting are faint.'), mix, el('div', 'cap', n.mix.map(([c, v]) => `${c} ${v}`).join(', ')));
  if (n.near.size) {
    const chips = el('div', 'chips'); box.append(sub('Linked topics'), chips);
    for (const [term] of [...n.near].sort((a, b) => b[1] - a[1])) { const c = el('button', 'chip', term.toUpperCase()); c.onclick = () => pick({ type: 'topic', term }); chips.append(c); }
  }
  box.append(sub('Headlines')); n.items.slice(0, 40).forEach(i => box.append(wireRow(i, n.items)));
  const words = wordsIn(n.term), top = trendPapers().filter(p => hasWords(norm(p.title), words)).sort(mostVoted).slice(0, 5);
  const posts = data.items.filter(i => i.kind === 'post' && hasWords(hay(i, itemText), words)).slice(0, 3);
  if (top.length) { box.append(sub('Trending papers with it in the title')); top.forEach(p => box.append(paperRow(p, true, top))); }
  if (posts.length) { box.append(sub('Posts')); posts.forEach(i => box.append(postRow(i, posts))); }
}

function overviewPapers(box) {
  const list = mapPts.filter(p => p.hot).sort((a, b) => mostVoted(a.hot, b.hot)).slice(0, 30);
  if (q) box.append(el('p', 'hint pad', `Dots that match “${q}” stay lit. The Papers tab lists every match.`));
  for (const p of list) box.append(paperButton(p, plural(p.hot.total, 'vote')));
  if (!list.length) box.append(el('p', 'empty', mapPts.length ? 'None of the papers in this window is on a trending list of alphaXiv or Hugging Face. Pick any dot to read about it.' : 'No papers to show here.'));
  // Every dot as a list too, newest first: the way in for a keyboard or a screen reader.
  if (!mapPts.length) return;
  box.append(sub(`Every paper on the map (${mapPts.length})`));
  const all = el('button', 'btn morebtn', `List all ${mapPts.length} papers`);
  all.onclick = () => { const rows = mapPts.slice().sort((a, b) => b.date - a.date).map(p => paperButton(p)); all.replaceWith(...rows); rows[0].focus(); };
  box.append(all);
}

function paperButton(p, note) {
  const b = el('button', 'item'), by = el('div', 'by');
  by.append(dot(''), ` ${p.field}` + (note ? `, ${note}` : '')); by.firstChild.style.setProperty('--c', fieldColor(p.field));
  b.append(el('div', 't', p.title), by);
  b.onclick = () => pick({ type: 'paper', id: p.id });
  return b;
}

function paperCard(box, p) {
  if (!p) return;
  $('detail-title').textContent = p.field;
  const card = el('div', 'item'), links = el('div', 'links'), id = encodeURIComponent(p.arxiv), w = weekBy.get(p.arxiv), h = p.hot, text = (h && h.summary) || (w && w.summary);
  // The publication date is arXiv's, from a trending copy or the week's list. The map's own date is the day
  // Paperscape listed the paper, and is shown as that when nothing else is known.
  const dates = paperDates({ pub: (h && h.pub) || (w && w.date) || null, listed: h && h.listed, listedBy: h && h.listedBy, scape: p.date });
  card.append(el('div', 't big', p.title), el('div', 'by', (w && w.authors) || p.authors), dates); dates.classList.add('by');
  if (h && h.votes.length) card.append(votesRow(h));
  if (text) card.append(el('div', 's', text));
  if (AX.test(p.arxiv)) links.append(ext('Read on arXiv', `https://arxiv.org/abs/${id}`), ext('PDF', `https://arxiv.org/pdf/${id}`), ext('Discuss on alphaXiv', `https://www.alphaxiv.org/abs/${id}`), ext('Find on Paperscape', `https://paperscape.org/?s=${id}`));
  card.append(links); box.append(card, sub('Nearest papers on the map'));
  nearPapers(p).forEach(o => box.append(paperButton(o)));
}

// ---------- Preview card ----------
let pv = null, pvFrom = null;  // pv: { item, ctx, back: [{ item, ctx }] }. pvFrom: what had focus before it opened.
const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
// Copy a link and say so on the button for a moment. `what` names the link for a screen reader.
function copyLink(b, url, what) {
  const label = b.dataset.label || (b.dataset.label = b.textContent), done = text => { b.textContent = text; clearTimeout(b.timer); b.timer = setTimeout(() => { b.textContent = label; }, 2500); };
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => { done('Copied'); announce(`${what} copied.`); }, () => done('Could not copy'));
}
const here = hash => location.origin + location.pathname + location.search + hash;  // this page, at another view
function copyButton(label, url, what, cls = 'btn') {
  const b = el('button', cls, label); b.title = `Copy ${what[0].toLowerCase() + what.slice(1)}`;
  b.onclick = e => { e.stopPropagation(); copyLink(b, typeof url === 'function' ? url() : url, what); }; return b;
}

// Opening a preview adds a step to the browser's history, so Back closes it. Not when a link or Back itself
// asked for it (`add` false).
function openPreview(item, ctx, add = true) {
  const opening = !$('preview').open;
  pv = { item, ctx: ctx && idx(ctx, item) >= 0 ? ctx : [item], back: [] };
  renderPreview();
  if (opening) { pvFrom = document.activeElement; $('preview').showModal(); $('pv-open').focus(); if (add) step('pv'); }
  writeState();
}
// Closed by the page itself, on the way to another view: the close handler then has nothing to undo.
function closePreview() { pv = null; pvFrom = null; if ($('preview').open) $('preview').close(); }
// Following a related item inside the preview remembers where you came from.
function followPreview(item, ctx) { pv = { item, ctx, back: [...pv.back, { item: pv.item, ctx: pv.ctx }] }; renderPreview(); writeState(); }
function stepPreview(d) {
  const k = idx(pv.ctx, pv.item) + d;
  if (k >= 0 && k < pv.ctx.length) { pv.item = pv.ctx[k]; renderPreview(); writeState(); }
}
// The story an item belongs to. On the Daily tab, the day's own grouping, which reaches past data.json.
let dayStory = new Map();
function storyOf(i) {
  if (view === 'daily' && dayStory.has(i.id)) return dayStory.get(i.id);
  const s = (data.stories || []).find(s => s.ids.includes(i.id));
  return s ? s.ids.map(id => byId[id]).filter(Boolean) : [];
}

function renderPreview() {
  const i = pv.item, box = $('pv-body'), post = i.kind === 'post', paper = i.kind === 'paper';
  // A paper is shown as its merged record: every site's votes, both dates, its authors and field.
  const m = paper ? paperOf.get(i.id) || (i.copies ? i : mergePapers([i])[0]) : null, sum = m ? m.summary : i.summary;
  box.replaceChildren(); box.scrollTop = 0;
  $('pv-back').hidden = !pv.back.length;
  const src = $('pv-src'); src.replaceChildren(dot(i.category), ' ' + [i.source.replace(' (Bluesky)', ''), i.category].filter(Boolean).join(', '));
  const k = idx(pv.ctx, i);
  $('pv-nav').hidden = pv.ctx.length < 2;
  $('pv-pos').textContent = `${k + 1} of ${pv.ctx.length}`;
  $('pv-prev').disabled = k <= 0; $('pv-next').disabled = k >= pv.ctx.length - 1;
  $('pv-open').href = safe(i.url); $('pv-host').textContent = host(i.url);
  for (const b of [$('pv-copy'), $('pv-copy-view')]) { clearTimeout(b.timer); if (b.dataset.label) b.textContent = b.dataset.label; }

  const title = el('h2', '', post ? i.source.replace(' (Bluesky)', '') : m ? m.title : i.title); title.id = 'pv-title'; title.tabIndex = -1;
  box.append(title);
  if (m) {
    const meta = el('p', 'pv-meta'), orgs = orgList(m);
    if (m.authors) box.append(el('p', 'pv-meta who', m.authors));
    if (orgs.length) box.append(el('p', 'pv-meta', orgs.join(', ')));  // every organisation on the paper
    if (m.field) meta.append(fieldDot(m.field), ` ${m.field}${m.cats && m.cats.length ? ` (${m.cats.join(', ')})` : ''}. `);
    meta.append(paperDates(m)); box.append(meta);
    if (m.votes.length) box.append(votesRow(m));
  } else box.append(el('p', 'pv-meta', [post ? `${i.score || 0} likes` : i.by,
    // The source gave no date, or only a day: say what the date shown is.
    i.dated === 'seen' ? `Dated ${fullS(i.date)} (${ago(i.date)} ago) by the collector: the source gives no date, so this is an estimate, no later than when the post was first seen and no newer than the dated post listed above it, not when it was published`
      : i.dated === 'day' ? `${fmt(i.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, 'UTC')} (${ago(i.date)} ago): the source gives the day, not the time`
      : i.dated === 'month' ? `${fmt(i.date, { month: 'long', year: 'numeric' }, 'UTC')}: the source gives only the month, so the day is not known` : `${fullS(i.date)} (${ago(i.date)} ago)`].filter(Boolean).join('. ') + '.'));
  if (i.release) { const p = el('p', 'pv-meta'); p.append(releaseTag(), ' A guess from the words of the title, not a checked fact.'); box.append(p); }
  if (post) box.append(el('p', 'pv-text', i.title));
  else if (sum) box.append(el('p', 'pv-text', sum));
  else box.append(el('p', 'pv-none', paper ? 'No summary is held for this paper. Open it to read the abstract.'
    : 'This source sends no summary with its headlines. Open it to read the full piece.'));
  if (i.fromList && sum && sum.length >= 398) box.append(el('p', 'pv-none', 'The abstract is cut at 400 characters here. arXiv has all of it.'));
  // arXiv and PDF only for a real arXiv number: a paper hosted elsewhere has none.
  const ax = paper && arxivOf(i);
  if (ax) {
    const links = el('div', 'links'), id = encodeURIComponent(ax);
    for (const [text, url] of [['arXiv', `https://arxiv.org/abs/${id}`], ['PDF', `https://arxiv.org/pdf/${id}`],
      ['alphaXiv', `https://www.alphaxiv.org/abs/${id}`], ['Paperscape', `https://paperscape.org/?s=${id}`]]) links.append(ext(text, url));
    if (onMap.has(ax)) { const b = el('button', '', 'Show on map'); b.onclick = () => showOnMap(ax); links.append(b); }
    box.append(links);
  }
  if (i.also && i.also.length) box.append(el('p', 'pv-meta', `Also listed by ${i.also.join(', ')}.`));
  // A report its source put up in pieces within minutes is one item here: its other sections are named.
  const parts = (i.parts || []).filter(p => p && p.title && /^https?:/.test(p.url || ''));
  if (parts.length) {
    box.append(el('h3', '', `Published in parts: ${plural(parts.length, 'other section')}`));
    const ul = el('ul', 'pv-parts'); for (const p of parts) { const li = el('li'); li.append(ext(p.title, p.url)); ul.append(li); } box.append(ul);
    box.append(el('p', 'pv-none', 'The source put these up within minutes of this item, so they are shown as one item and counted once. At most 12 sections are named.'));
  }
  // Who published it and, for a paper, where its authors work: each a way to that name's page.
  if (i.org) { box.append(el('h3', '', 'Published by')); box.append(nameChips([i.org])); }
  const affil = (m && m.affil) || i.affil;
  if (affil && affil.length) { box.append(el('h3', '', 'Organisations with a page here')); box.append(nameChips(affil)); }

  const rows = (heading, list) => {
    if (!list.length) return;
    box.append(el('h3', '', heading));
    for (const o of list) {
      const b = el('button', 'pv-row'), s = el('div', 'src');
      s.append(dot(o.category), ` ${o.source}, ${agedOf(o)}`);
      b.append(el('div', 't', o.kind === 'post' ? short(o.title, 140) : o.title), s);
      b.onclick = () => followPreview(o, list); box.append(b);
    }
  };
  const same = storyOf(i).filter(o => o.id !== i.id), own = new Set([i.source, ...(i.also || [])]);
  const others = storySources(same).filter(s => !own.has(s.name)).length;
  rows(others ? `Same story from ${others} other ${others === 1 ? 'source' : 'sources'}` : 'Same story', same);
  const terms = post ? [] : allTopics.filter(t => hasWords(norm(i.title), wordsIn(t.term))).slice(0, 6);
  if (terms.length) {
    const chips = el('div', 'chips'); box.append(el('h3', '', 'Topics'), chips);
    for (const t of terms) { const c = el('button', 'chip', t.term.toUpperCase()); c.title = `${t.src.size} sources in the last 3 days. Show on the map.`; c.onclick = () => openTopic(t.term); chips.append(c); }
  }
  if (i.ents && i.ents.length) {
    const chips = el('div', 'chips'); box.append(el('h3', '', 'Mentions'), chips);
    for (const name of i.ents) { const c = el('button', 'chip', name); c.title = `Open the ${name} page`; c.onclick = () => openEntity(name); chips.append(c); }
  }
  rows(`More from ${i.source.replace(' (Bluesky)', '')}`, data.items.filter(o => o.source === i.source && o.id !== i.id && idx(same, o) < 0).slice(0, 3));
  // Redrawing can remove, hide or disable what had focus (a related row, Back, Next at the end): keep focus in
  // the dialog, on the new title, so the arrow keys still work and a screen reader reads the new item.
  const a = document.activeElement, dlg = $('preview');
  if (dlg.open && (!dlg.contains(a) || a.disabled || a.closest('[hidden]'))) title.focus();
}

// From a preview's topic chip to that topic on the map, or to a search when the map does not show it.
function openTopic(term) {
  closePreview();
  wantFocus = 'detail-title'; step();
  if (view !== 'map' || lens !== 'news') { setLens('news'); show('map'); }
  if (mapNodes.some(n => n.term === term)) pick({ type: 'topic', term }); else { search(term); land(); }
}

$('pv-prev').onclick = () => stepPreview(-1);
$('pv-next').onclick = () => stepPreview(1);
$('pv-back').onclick = () => { const b = pv.back.pop(); pv.item = b.item; pv.ctx = b.ctx; renderPreview(); writeState(); };
// Two links, each named: the publisher's page, and this view of AI Centre with the preview open.
$('pv-copy').onclick = () => copyLink($('pv-copy'), pv.item.url, 'Source link');
$('pv-copy-view').onclick = () => copyLink($('pv-copy-view'), location.href, 'Link to this view');
$('detail-copy').onclick = () => copyLink($('detail-copy'), location.href, 'Link to this view');
$('preview').addEventListener('click', e => { if (e.target === $('preview')) $('preview').close(); });  // a click on the backdrop
$('preview').addEventListener('close', () => {
  const was = pv, from = pvFrom; pv = null; pvFrom = null;
  if (!was) return;  // the page closed it itself
  // Opening it added a step to the history: closing goes back over that step, so Back does not open it again.
  if (history.state && history.state.k === 'pv' && history.state.n) history.back(); else writeState();
  if (from && from.isConnected && from.getClientRects().length) from.focus();
});

// ---------- Shared by the Daily and Watchlist tabs ----------
let catOf = {};  // source name to its area
// Every source behind a story, counting those whose copy of an article was merged into another source's item.
function storySources(items) {
  const out = new Map();
  for (const i of items) for (const name of [i.source, ...(i.also || [])]) if (!out.has(name)) out.set(name, catOf[name] || i.category);
  return [...out].map(([name, category]) => ({ name, category }));
}
// How many sources a story has: the collector's count, in which two feeds of one publisher are one source, or
// for older data the feeds that carry it.
const storyCount = (s, items) => (s && s.sources) || storySources(items).length;
// Mentions per day over 14 days, the last 24 hours and the last 3 days, and the change against the complete days before.
function statsFor(list) {
  const s = { items: list, days: Array(N).fill(0), src: new Set(), n24: 0, n3: 0, prior: 0 };
  for (const i of list) {
    const b = bucket(i); if (b < 0 || b >= N) continue;
    s.days[b]++; if (b < 1) s.n24++;
    if (b < 3) { s.n3++; s.src.add(i.source); } else if (okDay[b]) s.prior++;
  }
  s.change = !canChange() ? undefined : s.prior ? (s.n3 / 3) / (s.prior / baseDays) - 1 : s.n3 ? null : 0;
  return s;
}
const figure = (value, label) => { const d = el('div'); d.append(el('b', '', value), el('span', '', label)); return d; };
const section = (box, text) => box.append(el('h3', 'sec', text));
// A list that opens `size` rows at first and 40 more at a time. The rows and the preview's list share the same
// copies, so stepping works. One Tab stop: the arrow keys move along it.
function moreList(box, items, row, size, label = 'List') {
  rove(box, label);
  const fill = n => { box.replaceChildren(); items.slice(0, n).forEach((i, k) => box.append(row(i, items, k)));
    if (items.length > n) { const m = el('button', 'btn morebtn', `Show ${Math.min(40, items.length - n)} more`); m.onclick = () => { fill(n + 40); const a = box.querySelectorAll('a')[n]; if (a) a.focus(); }; box.append(m); } };
  fill(size);
}

// ---------- Watchlist: companies, models, people and topics, ranked like a stock screener ----------
// What you follow lives in this browser only. "New" means collected since you last opened the Watchlist.
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: the watchlist lasts this visit */ } },
};
const TYPES = [['lab', 'Labs'], ['company', 'Companies'], ['institute', 'Institutes'], ['model', 'Models'], ['benchmark', 'Benchmarks'], ['person', 'People'], ['policy', 'Policy']];
const typeName = t => ({ lab: 'AI lab', company: 'Company', institute: 'Institute', model: 'Model', benchmark: 'Benchmark', person: 'Person', policy: 'Policy' })[t] || 'Topic';
let ents = [], entStat = new Map(), wEntity = null, wType = 'all', wSort = 'n3', wFeed = 'all', wShown = 30;
// Per name: what it published itself (`org`) and the papers listed under it (`affil`), each paper once.
let pubBy = new Map(), affBy = new Map();
let follows = store.get('follows', []), seenAt = store.get('lastSeen', 0), badgeOff = false;
const entText = e => `${e.name} ${(e.aliases || []).join(' ')} ${typeName(e.type)}`;

// ---------- Interests: what the reader cares about, said once ----------
// One picture of the reader, read through interests(): topics, authors, fields, venues and names. The names, the
// topics and the conference series are the follows the Watchlist has always kept (key `follows`), so nothing saved
// earlier is lost and there is no second list. The authors and the paper fields live in one versioned object (key
// `interests`). All of it stays in this browser, or in a link the reader copies.
const LISTS = ['topics', 'authors', 'fields', 'venues', 'names'], FKIND = { topics: 'topic', venues: 'conf', names: 'entity' };
const LIST_NAME = { topics: 'Topics', authors: 'Authors', fields: 'Fields', venues: 'Venues', names: 'Names' };
const EXAMPLES = ['agents', 'world models', 'interpretability', 'safety'];
const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();
// A list of short texts with no commas (a link separates values with commas), no repeats and no empty ones.
const tidyList = (list, max = 40) => [...new Set((Array.isArray(list) ? list : []).map(s => String(s).replace(/[,\s]+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, max);
const readPrefs = d => { const p = store.get('interests', d) || {}; return { v: 1, authors: tidyList(p.authors), fields: tidyList(p.fields).filter(f => FIELDS.includes(f)) }; };
let prefs = readPrefs(null), incoming = null, yShown = { papers: 6, news: 6 };
const followed = kind => follows.filter(f => f.kind === kind).map(f => f.name);
const interests = () => ({ topics: followed('topic'), authors: prefs.authors, fields: prefs.fields, venues: followed('conf'), names: followed('entity') });
const hasInterests = (me = interests()) => LISTS.some(k => me[k].length);
function setInterest(kind, value, on) {
  if (FKIND[kind]) { if (isFollowed(FKIND[kind], value) !== on) toggleFollow(FKIND[kind], value); return; }
  prefs = readPrefs(prefs);  // another tab may have changed them
  prefs[kind] = prefs[kind].filter(x => !sameText(x, value)); if (on) prefs[kind].push(value);
  store.set('interests', prefs);
  if (!store.get('lastSeen', 0)) store.set('lastSeen', data.generated);  // so the next visit can say what is new
}
// What matches, and why. A topic is looked for in the title and the summary, every word of it, by the rules of the
// search box. An author is looked for in one name of the authors text at a time. A field is the paper's field.
// A name matches a headline that mentions it, a post it published, or a paper alphaXiv lists under it.
const tsHay = new WeakMap(), whoHay = new WeakMap();
const tsOf = o => { let h = tsHay.get(o); if (h === undefined) tsHay.set(o, h = norm(`${o.title} ${o.summary || ''}`)); return h; };
const whoOf = p => { let h = whoHay.get(p); if (h === undefined) whoHay.set(p, h = String(p.authors || '').split(/,|\sand\s/).map(norm)); return h; };
function matcher(me = interests()) {
  const words = list => list.map(t => [t, wordsIn(t)]).filter(x => x[1].length), topics = words(me.topics), authors = words(me.authors), fields = new Set(me.fields), names = me.names;
  const topicWhy = o => topics.filter(([, w]) => hasWords(tsOf(o), w)).map(([t]) => `Topic: ${t}`);
  return {
    paper: (p, affil) => [...topicWhy(p), ...authors.filter(([, w]) => whoOf(p).some(a => hasWords(a, w))).map(([a]) => `Author: ${a}`),
      ...names.filter(n => (affil || []).includes(n)).map(n => `Listed under ${n}`), ...(fields.has(p.field) ? [`Field: ${p.field}`] : [])],
    item: i => [...topicWhy(i), ...names.flatMap(n => i.org === n ? [`Published by ${n}`] : (i.ents || []).includes(n) ? [`Mentions ${n}`] : [])],
  };
}
// The reasons for a paper wherever it is listed: its record on the trending lists and its record in the week's list
// from arXiv can hold different summaries and authors, so both are looked at and a paper gets the same answer everywhere.
function paperWhy(m, p) {
  const t = p.copies ? p : hot.get(p.arxiv), w = p.copies ? weekBy.get(p.arxiv) : p;
  return [...new Set([...(t ? m.paper(t, t.affil) : []), ...(w ? m.paper(w) : [])])];
}
// A small mark on a row that matches, with the reason for a pointer and for a screen reader.
function forYouMark(why) { const s = el('span', 'fy', 'for you'); s.title = why.join('. ') + '.'; s.append(el('span', 'vh', `: ${why.join(', ')}. `)); return s; }
// The interests as the query of a link: topics=agents,world%20models&authors=...&fields=...&venues=...&names=...
const linkQuery = (me = interests()) => LISTS.filter(k => me[k].length).map(k => `${k}=${me[k].map(encodeURIComponent).join(',')}`).join('&');
const wallUrl = () => new URL('wall.html?' + linkQuery(), location.origin + location.pathname).href;
const siteUrl = () => location.origin + location.pathname + '#watch?' + linkQuery();
const venueTitles = () => [...new Set([...confEvents(), ...((data.conferences && data.conferences.series) || [])].map(e => String(e.title)))].sort((a, b) => a.localeCompare(b));
// The interests a link carries, spelled the way this site spells its fields, names and venues. None: null.
function linkInterests(p) {
  const canon = { topics: v => v.toLowerCase(), authors: v => v, fields: v => FIELDS.find(f => sameText(f, v)) || '',
    venues: v => (venueTitles().find(t => sameText(t, v)) || v), names: v => ((data.entities || []).find(e => sameText(e.name, v)) || { name: v }).name };
  const out = {}; let n = 0;
  for (const k of LISTS) { out[k] = p.has(k) ? tidyList(tidyList(p.get(k).split(',')).map(canon[k])) : []; n += out[k].length; }
  return n ? out : null;
}
// Taking the interests of a link happens only on the reader's say-so. `replace` drops the reader's own first.
function takeIncoming(replace) {
  const inc = incoming; incoming = null; if (!inc) return;
  if (replace) { follows = store.get('follows', follows).filter(f => f.kind === 'source'); store.set('follows', follows); prefs = { v: 1, authors: [], fields: [] }; store.set('interests', prefs); }
  for (const k of LISTS) for (const v of inc[k]) if (!interests()[k].some(x => sameText(x, v))) setInterest(k, v, true);
  renderBadge(); announce('Interests saved in this browser.'); wantFocus = 'you-h'; renderWatch();
}
// Everything that matches, by kind. Papers: the trending ones and the week's new ones on arXiv, each paper once,
// newest day first and inside a day what matched a topic, an author or a name before what only matched a field.
function forYou() {
  const me = interests(), m = matcher(me), papersOut = [], seen = new Set(), strong = why => why.some(w => !w.startsWith('Field:'));
  for (const p of papers) { seen.add(p.arxiv || norm(p.title)); const why = paperWhy(m, p); if (why.length) papersOut.push({ p, hot: true, why, at: feedAt(p), strong: strong(why) }); }
  for (const p of week ? week.papers : []) { if (seen.has(p.arxiv)) continue; const why = m.paper(p); if (why.length) papersOut.push({ p, why, at: p.date, strong: strong(why) }); }
  papersOut.sort((a, b) => startOfDay(b.at * 1000) - startOfDay(a.at * 1000) || b.strong - a.strong || b.at - a.at);
  const top = papersOut.slice(0, 200).map(e => ({ i: e.hot ? e.p : listedItem(e.p), why: e.why, at: e.at }));
  const news = live.filter(i => i.kind !== 'paper').map(i => ({ i, why: m.item(i), at: i.date })).filter(e => e.why.length).sort((a, b) => b.at - a.at);
  const venues = me.venues.map(name => ({ name, ...confFollowed(name) })).sort((a, b) => ((a.st && a.st.next) ? a.st.next.at : 9e12) - ((b.st && b.st.next) ? b.st.next.at : 9e12));
  return { papers: top, nPapers: papersOut.length, news, venues };
}
function importCard(page) {
  const me = interests(), has = hasInterests(me), box = el('div', 'import'), head = el('b', '', 'This link carries interests.'), list = el('ul'), row = el('div', 'import-b');
  const n = LISTS.reduce((a, k) => a + incoming[k].filter(v => !me[k].some(x => sameText(x, v))).length, 0);
  box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Interests in this link'); head.id = 'import-h'; head.tabIndex = -1;
  for (const k of LISTS) if (incoming[k].length) { const li = el('li'); li.append(el('span', 'kindl', LIST_NAME[k] + ' '), incoming[k].join(', ')); list.append(li); }
  const say = !has ? 'You have none set in this browser. Nothing is saved until you choose.' : n ? `${n} of them ${n === 1 ? 'is' : 'are'} not among yours. Nothing changes until you choose.` : 'You already have all of them.';
  const btn = (text, key, run, solid) => { const b = el('button', 'btn' + (solid ? ' solid' : ''), text); b.dataset.key = 'import:' + key; b.onclick = run; row.append(b); };
  if (n && has) { btn('Add to mine', 'add', () => takeIncoming(false), true); btn('Replace mine', 'replace', () => takeIncoming(true)); }
  else if (n) btn('Use these', 'add', () => takeIncoming(false), true);
  btn(n ? 'No thanks' : 'Close', 'no', () => { incoming = null; wantFocus = 'you-h'; renderWatch(); });
  box.append(head, list, el('p', '', say), row); page.append(box);
}
// For you: the top of the Watchlist. With nothing set it invites; with interests it lists what matches, by kind.
function youSection(page) {
  const me = interests(), h = el('h3', 'sec', 'For you'); h.id = 'you-h'; h.tabIndex = -1; page.append(h);
  if (incoming) importCard(page);
  if (!hasInterests(me)) {
    const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Example topics');
    for (const t of EXAMPLES) { const c = el('button', 'chip', `+ ${t}`); c.setAttribute('aria-label', `Add the topic ${t}`); c.dataset.key = 'you-try:' + t; c.onclick = () => { setInterest('topics', t, true); wantFocus = 'you-h'; renderWatch(); }; chips.append(c); }
    page.append(el('p', 'hint', 'Say once what you care about and this page puts it first: new papers on your topics, by your authors or in your fields, news about your topics and the names you follow, and the next deadlines of your venues. Start with one click, or type your own under My interests.'), chips);
    return;
  }
  const wantPapers = me.topics.length || me.authors.length || me.fields.length || me.names.length, wantNews = me.topics.length || me.names.length;
  if (me.topics.length || me.authors.length || me.fields.length) needWeek(() => { if (view === 'watch' && !wEntity) renderWatch(); });
  const y = forYou(), nNew = y.papers.filter(e => isFresh(e.i)).length + y.news.filter(e => isFresh(e.i)).length, note = el('p', 'hint you-note');
  if (seenAt) { const b = el('span', 'new', `${nNew} new`); b.id = 'you-new'; note.append(b, ` since your last visit (${whenS(seenAt)}). `); }
  note.append('Newest first, and each row says why it is here. Papers are the week\'s new papers on arXiv and the trending lists, each paper once. News and posts are from the 14 days held.'
    + (wantPapers && !week && !weekFailed ? ' The week\'s new papers are still loading.' : ''));
  page.append(note);
  const group = (box, title, key, list, total, none) => {
    box.append(el('h4', 'subsec', total > list.length ? `${title} (the ${list.length} newest of ${total.toLocaleString()})` : `${title} (${total.toLocaleString()})`));
    if (!list.length) { box.append(el('p', 'empty', none)); return; }
    const rows = rove(el('div', 'feedlist you-' + key), title), ctx = list.map(e => e.i); box.append(rows);
    for (const e of list.slice(0, yShown[key])) {
      const row = wireRow(e.i, ctx, 'date', e.why.join('. ') + '.', e.at);
      if (isFresh(e.i)) row.querySelector('.src').append(el('span', 'new', 'new'));
      rows.append(row);
    }
    if (list.length > yShown[key]) { const m = el('button', 'btn morebtn', `Show ${Math.min(20, list.length - yShown[key])} more`); m.dataset.key = 'you-more:' + key;
      m.onclick = () => { const at = yShown[key]; yShown[key] += 20; renderWatch(); const a = $('watch-page').querySelectorAll(`.you-${key} .w a`)[at]; if (a) a.focus(); }; rows.append(m); }
  };
  const left = el('div'), right = el('div');
  if (wantPapers) group(left, 'New papers', 'papers', y.papers, y.nPapers, week || weekFailed ? 'No new paper matches your interests right now.' : 'Loading the week\'s new papers.');
  if (wantNews) group(right, 'News and lab posts', 'news', y.news, y.news.length, 'No headline or post matches your topics or names in the last two weeks.');
  if (y.venues.length) {
    right.append(el('h4', 'subsec', `Next deadlines of your venues (${y.venues.length})`));
    const rows = rove(el('div', 'ydl'), 'Next deadlines of your venues'); right.append(rows);
    for (const v of y.venues) {
      const r = el('div', 'yd'), name = el('button', 'lnk', v.st ? confName(v.st.e) : v.name), next = v.st && v.st.next; name.dataset.key = 'you-venue:' + v.name;
      name.onclick = () => openConf(v.st && v.st.e.id);
      if (next) { const t = el('time', 'kindl wrap', localTime(next.at)); t.dateTime = new Date(next.at * 1000).toISOString(); r.append(cd(next.at), name, el('span', 'kindl wrap', dlLabel(next)), t); }
      else r.append(el('span', 'cd none', 'no date'), name, el('span', 'kindl wrap', v.text));
      rows.append(r);
    }
  }
  const cols = el('div', left.children.length && right.children.length ? 'cols2 you' : 'you'); cols.append(left, right); page.append(cols);
}
// The editor: topics and authors are typed, fields are chips, venues and names are picked from what the data holds.
function interestEditor(page) {
  const me = interests(), h = el('h3', 'sec', 'My interests'), box = el('div', 'mine'); h.id = 'mine-h'; h.tabIndex = -1;
  const again = to => { renderWatch(); if (to) setTimeout(() => { const t = $(to); if (t) t.focus(); }); };
  page.append(h, el('p', 'hint', 'What you set here decides what For you lists, what is marked on the Papers tab and what the wallpaper puts first. A topic is looked for in titles and summaries, and every word of it must be there. An author is looked for in a paper\'s authors, of which the lists name only the first few. Everything is kept in this browser only.'), box);
  const line = k => {
    const r = el('div', 'mine-row'), body = el('div', 'mine-b'), chips = rove(el('div', 'chips'), `Your ${LIST_NAME[k].toLowerCase()}`), l = el('span', 'mine-l', LIST_NAME[k]);
    for (const v of k === 'fields' ? [] : me[k]) {
      const c = el('button', 'chip on', `${v} ×`); c.setAttribute('aria-label', `Remove ${v} from your ${LIST_NAME[k].toLowerCase()}`); c.dataset.key = `mine-x:${k}:${v}`;
      c.onclick = () => { setInterest(k, v, false); again(); }; chips.append(c);
    }
    chips.hidden = k !== 'fields' && !me[k].length; body.append(chips); r.append(l, body); box.append(r); return [body, chips];
  };
  const typed = (k, hint, lower) => {
    const [body] = line(k), ctl = el('span', 'pick'), inp = el('input'), b = el('button', 'btn', 'Add');
    inp.type = 'text'; inp.id = 'mine-' + k; inp.placeholder = hint; inp.maxLength = 80; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', `Add to your ${LIST_NAME[k].toLowerCase()}: ${hint}`);
    const add = () => { const vals = tidyList(inp.value.split(',')); if (!vals.length) { inp.focus(); return; } for (const v of vals) setInterest(k, lower ? v.toLowerCase() : v, true); again(inp.id); };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }; b.onclick = add; b.dataset.key = 'mine-add:' + k; b.setAttribute('aria-label', `Add to your ${LIST_NAME[k].toLowerCase()}`);
    ctl.append(inp, b); body.append(ctl);
  };
  const picked = (k, first, fill) => {
    const [body] = line(k), ctl = el('span', 'pick'), sel = el('select'); sel.id = 'mine-' + k; sel.dataset.key = 'mine-' + k; sel.setAttribute('aria-label', first);
    sel.append(new Option(first, '')); fill(sel);
    sel.onchange = () => { if (sel.value) { setInterest(k, sel.value, true); again(sel.id); } }; ctl.append(sel); body.append(ctl);
  };
  typed('topics', 'a word or a phrase, such as world models', true);
  typed('authors', 'a name, such as Yann LeCun', false);
  const [, fchips] = line('fields');
  for (const f of FIELDS) {
    const on = me.fields.includes(f), c = el('button', 'chip' + (on ? ' on' : '')); c.append(fieldDot(f), f); c.setAttribute('aria-pressed', on); c.dataset.key = 'mine-field:' + f;
    c.onclick = () => { setInterest('fields', f, !on); again(); }; fchips.append(c);
  }
  picked('venues', 'Add a conference series', sel => { for (const t of venueTitles()) if (!me.venues.includes(t)) sel.append(new Option(t, t)); });
  picked('names', 'Add a lab, a company, a person or another name', sel => {
    for (const [t, label] of TYPES) { const g = el('optgroup'); g.label = label; for (const e of ents.filter(x => x.type === t && !me.names.includes(x.name)).sort((a, b) => a.name.localeCompare(b.name))) g.append(new Option(e.name, e.name)); if (g.children.length) sel.append(g); }
  });
  if (hasInterests(me)) {
    const links = el('div', 'mine-links');
    const wall = copyButton('Copy my wallpaper link', wallUrl, 'Wallpaper link with your interests'), site = copyButton('Copy a link with my interests', siteUrl, 'Link to this site with your interests');
    wall.dataset.key = 'mine-wall'; site.dataset.key = 'mine-site';
    links.append(wall, site); box.append(links, el('p', 'hint', 'The wallpaper runs in an app with its own storage, so its link carries your interests in the address: set it as the page the app shows. Add &theme=dark or &theme=light for another look. The second link opens this site on another device or for a colleague and asks before it adds anything.'));
  }
}

// One definition for every number about a name, used on its card, its row and its page:
// a mention is someone else naming it (a headline, a post or a paper summary), never its own posts or a paper
// listed under it; "published" is what it put out itself; "papers" are the trending papers for which alphaXiv names it as an
// organisation (Hugging Face gives no organisations).
function computeEntities() {
  ents = data.entities || []; pubBy = new Map(); affBy = new Map();
  const by = new Map(ents.map(e => [e.name, []])), add = (map, name, i) => { if (!map.has(name)) map.set(name, []); map.get(name).push(i); };
  for (const i of live) {
    if (i.org) add(pubBy, i.org, i);
    const under = (paperOf.get(i.id) || i).affil || [];
    for (const name of i.ents || []) if (by.has(name) && i.org !== name && !under.includes(name)) by.get(name).push(i);
  }
  for (const p of papers) for (const name of p.affil || []) add(affBy, name, p);
  for (const list of pubBy.values()) list.sort((a, b) => b.date - a.date);
  for (const list of affBy.values()) list.sort(mostVoted);
  entStat = new Map([...by].map(([name, list]) => [name, statsFor(list)]));
}
const isEntity = name => entStat.has(name);
const pubOf = name => pubBy.get(name) || [], papersOf = name => affBy.get(name) || [], votesOf = name => papersOf(name).reduce((a, p) => a + p.total, 0);
// Names as chips. One with a page opens it; any other name is plain text.
function nameChips(names) {
  const chips = el('div', 'chips');
  for (const name of names) {
    if (!isEntity(name)) { chips.append(el('span', 'chip plain', name)); continue; }
    const c = el('button', 'chip', name); c.title = `Open the ${name} page`; c.onclick = () => openEntity(name); chips.append(c);
  }
  return chips;
}
const isFollowed = (kind, name) => follows.some(f => f.kind === kind && f.name === name);
const feedAt = i => (i.copies && i.listed) || i.date;  // a trending paper stands at its listing date
function itemsFor(f) {
  if (f.kind === 'conf') return [];  // a conference has deadlines, not headlines: its card says when one is near
  if (f.kind === 'source') return live.filter(i => i.source === f.name || (i.also || []).includes(f.name));
  // A followed name: what mentions it, what it published and the papers listed under it, each item once.
  if (f.kind === 'entity') return [...new Map([...(entStat.has(f.name) ? entStat.get(f.name).items : []), ...pubOf(f.name), ...papersOf(f.name)]
    .map(i => [i.id, i])).values()].sort((a, b) => feedAt(b) - feedAt(a));
  // A followed topic: its words in a title, by the rules of the search. Paper titles count too.
  const words = wordsIn(f.name);
  return live.filter(i => hasWords(norm(i.title), words));
}
// What a card or the map panel says about something followed, in the same words everywhere.
function followLine(f, list) {
  if (f.kind === 'entity') { const s = entStat.get(f.name); return s ? `${plural(s.n24, 'mention')} by others in 24 hours, ${pubOf(f.name).length} published and ${plural(papersOf(f.name).length, 'paper')} in 14 days` : 'Not in the list of names right now.'; }
  return f.kind === 'source' ? `${plural(list.length, 'item')} in 14 days` : `${plural(list.filter(i => bucket(i) < 1).length, 'title')} in 24 hours, ${list.length} in 14 days`;
}
// `seen` is when the crawler first collected an item: a post dated earlier but found after your visit is new too.
const isFresh = i => !!seenAt && (i.seen ?? i.date) > seenAt;
const fresh = list => list.filter(isFresh);
function toggleFollow(kind, name) {
  follows = store.get('follows', follows);  // another tab may have changed the list since this one read it
  follows = isFollowed(kind, name) ? follows.filter(f => !(f.kind === kind && f.name === name)) : [...follows, { kind, name }];
  store.set('follows', follows);
  if (!store.get('lastSeen', 0)) store.set('lastSeen', data.generated);  // so the next visit can say what is new
  renderBadge();
}
function followButton(kind, name, after) {
  const b = el('button', 'btn follow');
  const paint = () => { const on = isFollowed(kind, name); b.textContent = on ? '★ Following' : '☆ Follow'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); };
  b.onclick = e => { e.stopPropagation(); toggleFollow(kind, name); paint(); if (after) after(); };
  paint(); return b;
}
function star(kind, name, after, where = 'star') {
  const b = el('button', 'star'); b.dataset.key = `${where}:${kind}:${name}`;
  const paint = () => { const on = isFollowed(kind, name); b.textContent = on ? '★' : '☆'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', `Follow ${name}`); };
  b.onclick = e => { e.stopPropagation(); toggleFollow(kind, name); paint(); if (after) after(); };
  paint(); return b;
}
function renderBadge() {
  const n = badgeOff ? 0 : new Set(follows.flatMap(f => fresh(itemsFor(f)).map(i => i.id))).size, t = $('tab-watch');
  t.replaceChildren('Watchlist');
  if (n) { const s = el('span', 'badge', n); s.title = `${n} new about what you follow since your last visit`; t.append(s); }
}
// Opening the Watchlist counts as looking: the tab badge clears, while this visit keeps its "new" marks.
function seenWatch() { if (data) store.set('lastSeen', data.generated); badgeOff = true; renderBadge(); }
function openEntity(name) { closePreview(); wEntity = name; wantFocus = 'watch-h'; step(); show('watch'); }
const heading = (text, id) => { const h = el('h2', '', text); h.id = id; h.tabIndex = -1; return h; };  // a place to move focus to

// One feed of everything followed: what the names published, the papers listed under them, what mentions them,
// what a followed source put out, and the titles that match a followed topic. Each item once, with every reason.
function followFeed() {
  const out = new Map(), add = (i, why, kind) => { const e = out.get(i.id) || { i, why: [], kinds: new Set() }; if (!e.why.includes(why)) e.why.push(why); e.kinds.add(kind); out.set(i.id, e); };
  for (const f of follows) {
    if (f.kind === 'entity') {
      for (const i of pubOf(f.name)) add(i, `Published by ${f.name}`, 'pub');
      for (const p of papersOf(f.name)) add(p, `Paper listed under ${f.name}`, 'paper');
      for (const i of (entStat.get(f.name) || { items: [] }).items) add(paperOf.get(i.id) || i, `Mentions ${f.name}`, 'mention');
    } else if (f.kind === 'source') { for (const i of itemsFor(f)) add(paperOf.get(i.id) || i, `From ${f.name}`, 'pub'); }
    else if (f.kind === 'topic') {
      const words = wordsIn(f.name), label = f.name.toUpperCase();
      for (const i of itemsFor(f)) add(paperOf.get(i.id) || i, `${i.kind === 'paper' ? 'Paper title' : 'Title'} matches ${label}`, i.kind === 'paper' ? 'paper' : 'topic');
      // The week's new papers on arXiv too, once that list is loaded.
      for (const p of week ? week.papers : []) if (!hot.has(p.arxiv) && hasWords(hay(p, x => x.title), words)) add(listedItem(p), `New on arXiv, title matches ${label}`, 'paper');
    }
  }
  return [...out.values()].sort((a, b) => feedAt(b.i) - feedAt(a.i));
}

function renderWatch() {
  const page = $('watch-page'); page.replaceChildren(); page.scrollTop = 0;
  if (wEntity && ents.some(e => e.name === wEntity)) { entityPage(page, wEntity); writeState(); land(); return; }
  wEntity = null;
  const head = el('div', 'pagehead'); head.append(heading('Watchlist', 'watch-h')); page.append(head);
  youSection(page); interestEditor(page);
  section(page, 'Following');
  if (!follows.length) page.append(el('p', 'hint', 'Follow labs, companies, institutes, models, benchmarks, people, policies, topics, sources or conferences with ☆ and they appear here, with one feed of what they published and what mentions them. Your list is saved in this browser.'));
  const cards = el('div', 'fcards');
  for (const f of follows) {
    if (f.kind === 'conf') { cards.append(confFollowCard(f)); continue; }
    const list = itemsFor(f), nw = fresh(list), c = el('div', 'fcard'), ent = f.kind === 'entity', s = ent ? entStat.get(f.name) || statsFor([]) : statsFor(list);
    const top = el('div', 'row'), name = el('button', 'name', f.kind === 'topic' ? f.name.toUpperCase() : f.name);
    name.onclick = () => f.kind === 'topic' ? openTopic(f.name) : f.kind === 'source' ? openSource(f.name) : openEntity(f.name);
    top.append(name, el('span', 'kindl', f.kind === 'topic' ? 'Topic' : f.kind === 'source' ? 'Source' : typeName((ents.find(e => e.name === f.name) || {}).type)));
    if (nw.length) top.append(el('span', 'new', `${nw.length} new`));
    top.append(star(f.kind, f.name, renderWatch, 'fstar'));
    const mid = el('div', 'row'); mid.append(el('b', '', s.n24), el('span', 'kindl', ent ? 'mentions by others in 24 hours' : f.kind === 'source' ? 'items in 24 hours' : 'titles in 24 hours'), spark(s.days, '', 1));
    c.append(top, mid);
    if (ent) c.append(el('span', 'kindl wrap', `${pubOf(f.name).length} published, ${plural(papersOf(f.name).length, 'paper')} listed under it, ${plural(s.items.length, 'mention')} in 14 days`));
    // Its own newest post first, when it has one: that is what following a name is for.
    const own = ent && pubOf(f.name)[0], last = own || list[0];
    if (last) { const l = el('div', 'last'); l.append(el('span', 'kindl', own ? 'Latest from them, ' : !ent ? 'Latest, ' : papersOf(f.name).includes(last) ? 'Latest paper listed under it, ' : 'Latest mention, '), timeEl(feedAt(last), dayS(feedAt(last)), 'kindl'), link(last, 'clamp', list)); c.append(l); }
    else c.append(el('span', 'kindl', 'Nothing in the last two weeks.'));
    cards.append(c);
  }
  page.append(cards);
  if (follows.some(f => f.kind !== 'conf')) watchFeed(page);

  const nh = el('h3', 'sec', 'Labs, companies, institutes, models, benchmarks, people and policies'); nh.id = 'names-h'; nh.tabIndex = -1; page.append(nh);
  if (!ents.length) { page.append(el('p', 'empty', 'The list of names is not available yet.')); writeState(); land(); return; }
  const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Kind');
  for (const [t, label] of [['all', 'All'], ...TYPES.filter(([t]) => ents.some(e => e.type === t))]) {
    const c = el('button', 'chip' + (wType === t ? ' on' : ''), label); c.setAttribute('aria-pressed', wType === t); c.dataset.key = 'type:' + t;
    c.onclick = () => { wType = t; renderWatch(); }; chips.append(c);
  }
  const table = rove(el('div', 'screener'), 'Names');
  page.append(chips, el('p', 'hint', 'A mention is a headline, a post or a paper summary from someone else that names it, counted over the last 14 days held. Published is what it put out itself. Papers are the trending papers for which alphaXiv names it as an organisation: Hugging Face gives no organisations, so a paper that is only on its list is counted for no one. Votes adds up the votes of those papers on both sites. Click a name for its page.'));
  const cols = el('div', 'screen-cols'), sorts = [['', '', '', 'c-star'], ['name', 'Name', 'name', 'c-nm'], ['', 'Mentions, 14 days', '', 'c-spark'], ['n24', '24 h', 'mentions by others in the last 24 hours', 'c-24'],
    ['n3', '3 days', 'mentions by others in the last 3 days', 'c-3'], ['src', 'Src', 'sources that mentioned it in the last 3 days', 'c-src'], ['pub', 'Published', 'what it published itself in the last 14 days', 'c-pub'],
    ['papers', 'Papers', 'trending papers for which alphaXiv names it as an organisation, in the last 14 days', 'c-pap'], ['votes', 'Votes', 'the votes on those papers', 'c-votes'], ['change', 'Change', 'change in mentions: the last 3 days against the complete days before', 'c-chg']];
  for (const [key, label, long, cls] of sorts) {
    if (!key) { cols.append(el('span', cls, label)); continue; }
    const b = el('button', cls + (wSort === key ? ' on' : ''), label); b.onclick = () => { wSort = key; renderWatch(); }; cols.append(b);
    b.dataset.key = 'sort:' + key; b.setAttribute('aria-pressed', wSort === key); b.setAttribute('aria-label', 'Sort by ' + long); b.title = 'Sort by ' + long;
  }
  const value = (e, s) => ({ name: e.name.toLowerCase(), n24: -s.n24, n3: -s.n3, src: -s.src.size, pub: -pubOf(e.name).length, papers: -papersOf(e.name).length, votes: -votesOf(e.name), change: -(s.change == null ? 1e9 : s.change || 0) })[wSort];
  const busy = ([e, s]) => s.items.length + pubOf(e.name).length + papersOf(e.name).length;
  const rows = ents.filter(e => (wType === 'all' || e.type === wType) && found(e, entText))
    .map(e => [e, entStat.get(e.name)]).sort((a, b) => { const x = value(...a), y = value(...b); return x < y ? -1 : x > y ? 1 : busy(b) - busy(a); });
  // A search shows every name it finds, quiet or not: otherwise a name with nothing new looks missing.
  const shownRows = q ? rows : rows.filter(busy), quiet = rows.length - shownRows.length;
  table.append(cols); page.append(table);
  for (const [e, s] of shownRows) {
    const r = el('div', 'srow'), nm = el('button', 'nm c-nm'); nm.append(el('b', '', e.name));
    if (wType === 'all') nm.append(el('span', '', typeName(e.type)));  // under one kind the label would repeat on every row
    nm.onclick = () => openEntity(e.name);
    const sp = spark(s.days, '', 3); sp.classList.add('c-spark');
    r.append(star('entity', e.name, renderWatch), nm, sp, el('span', 'n c-24', s.n24), el('span', 'n c-3', s.n3), el('span', 'n c-src', s.src.size),
      el('span', 'n c-pub', pubOf(e.name).length), el('span', 'n c-pap', papersOf(e.name).length), el('span', 'n c-votes', votesOf(e.name).toLocaleString()));
    const c = change(s.change); c.classList.add('c-chg'); r.append(c); table.append(r);
  }
  // A kind chip can hide the only match: say where it is.
  const elsewhere = q && wType !== 'all' ? ents.filter(e => e.type !== wType && found(e, entText)) : [];
  if (!shownRows.length) page.append(el('p', 'empty', q ? `No name ${wType === 'all' ? '' : 'of this kind '}matches “${q}”.` : 'No name here was mentioned, published or had a paper in the last two weeks.'));
  if (elsewhere.length) {
    const p = el('p', 'hint', `${plural(elsewhere.length, 'match')} under other kinds (${[...new Set(elsewhere.map(e => typeName(e.type)))].join(', ')}). `), b = el('button', 'lnk', 'Show all kinds');
    b.dataset.key = 'type:all'; b.onclick = () => { wType = 'all'; renderWatch(); }; p.append(b); page.append(p);
  }
  if (quiet) page.append(el('p', 'hint', `${quiet} more with nothing in the last two weeks are not shown. A search finds them.`));
  writeState(); land();
}

// The feed of everything followed, under the cards.
function watchFeed(page) {
  const all = followFeed(), KINDS = [['all', 'All'], ['pub', 'Published by them'], ['paper', 'Papers'], ['mention', 'Mentions'], ['topic', 'Topic titles']];
  if (follows.some(f => f.kind === 'topic')) needWeek(() => { if (view === 'watch' && !wEntity) renderWatch(); });
  section(page, 'From what you follow');
  const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'What to show');
  if (!KINDS.some(([k]) => k === wFeed)) wFeed = 'all';
  for (const [k, label] of KINDS) {
    const n = k === 'all' ? all.length : all.filter(e => e.kinds.has(k)).length;
    if (k !== 'all' && !n && wFeed !== k) continue;
    const c = el('button', 'chip' + (wFeed === k ? ' on' : ''), label); c.append(el('span', 'num', n)); c.setAttribute('aria-pressed', wFeed === k); c.dataset.key = 'wfeed:' + k;
    c.onclick = () => { wFeed = k; wShown = 30; renderWatch(); }; chips.append(c);
  }
  const list = all.filter(e => wFeed === 'all' || e.kinds.has(wFeed)), ctx = list.map(e => e.i), box = rove(el('div', 'feedlist'), 'From what you follow');
  page.append(chips, el('p', 'hint', `Newest first, from the 14 days held. "New" marks what was collected since you last opened the Watchlist${seenAt ? ` (${whenS(seenAt)})` : ''}. A trending paper is placed by the day Hugging Face listed it or this site first saw it on alphaXiv.`
    + (follows.some(f => f.kind === 'topic') && !week ? ' The week\'s new papers on arXiv are still loading.' : '')), box);
  for (const e of list.slice(0, wShown)) {
    const row = wireRow(e.i, ctx, 'date', e.why.join('. ') + '.', feedAt(e.i));
    if (isFresh(e.i)) row.querySelector('.src').append(el('span', 'new', 'new'));
    box.append(row);
  }
  if (list.length > wShown) { const m = el('button', 'btn morebtn', `Show ${Math.min(40, list.length - wShown)} more`); m.dataset.key = 'wmore'; m.onclick = () => { const at = wShown; wShown += 40; renderWatch(); const a = $('watch-page').querySelectorAll('.feedlist a')[at]; if (a) a.focus(); }; box.append(m); }
  if (!list.length) page.append(el('p', 'empty', 'Nothing from what you follow in the last two weeks.'));
}

function entityPage(page, name) {
  const e = ents.find(x => x.name === name), s = entStat.get(name), list = s.items;
  // Three kinds of content, never counted twice: what it published itself, the papers listed under it, and what others say.
  const pub = pubOf(name), from = papersOf(name);
  const back = el('button', 'btn', 'All names'); back.onclick = () => { wEntity = null; step(); renderWatch(); };
  const head = el('div', 'ehead'); head.append(heading(e.name, 'watch-h'), el('span', 'tag', typeName(e.type)), followButton('entity', name), copyButton('Copy link', () => here('#watch?e=' + encodeURIComponent(name)), 'Link to this page'));
  const stats = el('div', 'stats'); stats.append(figure(s.n24, 'mentions by others in 24 hours'), figure(s.n3, 'in 3 days'), figure(list.length, 'in 14 days'), figure(s.src.size, 'sources in 3 days'),
    figure(pub.length, 'published by them in 14 days'), figure(from.length, 'papers listed under them in 14 days'));
  if (from.length) stats.append(figure(votesOf(name).toLocaleString(), 'votes on those papers'));
  if (s.change !== undefined && list.length) { const d = el('div'); d.append(change(s.change), el('span', '', ` mentions against the ${baseDays} complete days before`)); stats.append(d); }
  const chart = svg('svg', { class: 'echart', viewBox: '0 0 400 128', role: 'img', 'aria-label': `Mentions of ${name} by others per UTC day for two weeks, by area` });
  page.append(back, head, stats, el('p', 'hint', 'A mention is a headline, a post or a paper summary from someone else that names them. What they published themselves and the papers listed under them are counted apart, so no item is in two of these numbers.'));
  if (list.length) { page.append(chart, el('p', 'cap flat', 'Mentions by others per UTC day, the same days as the Daily tab.')); renderDays(list, chart); }  // no chart of nothing
  const cols = el('div', 'cols2'), left = el('div'), right = el('div'); cols.append(left, right); page.append(cols);
  if (pub.length) { section(left, `Published by them (${pub.length})`); const box = el('div'); left.append(box); moreList(box, pub, (i, ctx) => wireRow(i, ctx), 10, 'Published by them'); }
  if (from.length) {
    section(left, `Papers listed under them (${from.length})`);
    left.append(el('p', 'hint', 'Trending papers for which alphaXiv names this organisation, most voted first. Hugging Face gives no organisations, so a paper that is only on its list is not here. Every organisation alphaXiv names on a paper is shown.'));
    const box = el('div', 'flush'); left.append(box); moreList(box, from, (p, ctx) => paperRow(p, true, ctx, true), 8, 'Papers listed under them');
  }

  const ids = new Set([...list, ...pub].map(i => i.id));
  const stories = (data.stories || []).filter(st => st.ids.some(id => ids.has(id))).map(st => [st, st.ids.map(id => byId[id]).filter(Boolean)]).filter(x => x[1].length).slice(0, 8);
  const leads = stories.map(x => x[1][0]);
  section(left, `Mentions by others (${list.length})`);
  if (stories.length) {
    left.append(el('h4', 'subsec', 'Stories')); const sb = rove(el('div'), 'Stories that mention them'); left.append(sb);
    stories.forEach(([st, x], k) => { const r = el('div', 'drow'), b = el('div'), by = el('div', 'by', `${plural(storyCount(st, x), 'source')}, `); by.append(timeEl(x[0].date, agedOf(x[0]))); b.append(link(x[0], 't', leads), by); r.append(el('span', 'rank', k + 1), b); sb.append(r); });
    left.append(el('h4', 'subsec', 'Headlines, posts and papers that mention them'));
  }
  const box = el('div'); left.append(box); moreList(box, list, (i, ctx) => wireRow(i, ctx), 40, 'Mentions by others');
  if (!list.length) left.append(el('p', 'empty', pub.length || from.length ? 'No one else mentioned them in the last two weeks.' : 'Not mentioned in the last two weeks.'));

  const near = new Map();
  for (const i of list) for (const o of i.ents || []) if (o !== name) near.set(o, (near.get(o) || 0) + 1);
  if (near.size) {
    section(right, 'Often mentioned with'); const chips = rove(el('div', 'chips'), 'Names often mentioned with them'); right.append(chips);
    for (const [o, n] of [...near].sort((a, b) => b[1] - a[1]).slice(0, 12)) { const c = el('button', 'chip', o); c.append(el('span', 'num', n)); c.onclick = () => openEntity(o); chips.append(c); }
  }
  const mentioning = [...new Set(list.filter(i => i.kind === 'paper').map(i => paperOf.get(i.id) || i))].filter(p => p.votes).sort(mostVoted).slice(0, 6);
  const posts = list.filter(i => i.kind === 'post').slice(0, 4);
  if (mentioning.length) { section(right, 'Papers that mention them'); const b = rove(el('div', 'flush'), 'Papers that mention them'); right.append(b); mentioning.forEach(p => b.append(paperRow(p, true, mentioning))); }
  if (posts.length) { section(right, 'Posts'); const b = rove(el('div', 'flush'), 'Posts that mention them'); right.append(b); posts.forEach(i => b.append(postRow(i, posts))); }
  section(right, 'Further back');
  const h = el('button', 'btn', `Every day ${name} was mentioned`); h.onclick = () => { dEnt = name; dFind = ''; dSpan = ''; wantFocus = 'day-h'; step(); show('daily'); };
  right.append(el('p', 'hint', 'This page covers the last 14 days. The daily archive keeps every day collected and can be searched for this name.'), h);
}

// ---------- Daily: one page per UTC day, the week and the month in one view, and search across the days kept ----------
let archive = null, dDay = null, dFind = '', dEnt = '', dOlder = '', dSpan = '', dToken = 0;
let dayFlags = new Map();  // per UTC day, what the archive says of it: how many items, whether it is incomplete
const dayCache = new Map(), DAYRE = /^\d{4}-\d\d-\d\d$/;
const STORY_DAYS = 4;   // a story is filed under its newest article's day; the others can be up to 4 days older
const FIND_DAYS = 60;   // a search looks through this many recent days, and the older ones only when asked
const SPANS = { week: [7, 'This week'], month: [30, 'This month'] };
// A failed load is not kept, so looking again tries again.
const loadIndex = () => archive || (archive = fetch('archive/index.json', { cache: 'no-store' })
  .then(r => { if (!r.ok) throw new Error(`archive/index.json: HTTP ${r.status}`); return r.json(); })
  .catch(err => { console.error(err); archive = null; return { days: [], failed: true }; }));
function loadDay(day) {
  if (!dayCache.has(day)) dayCache.set(day, fetch(`archive/${day}.json`).then(r => r.ok ? r.json() : null).catch(() => null)
    .then(f => { if (!f) dayCache.delete(day); return f; }));
  return dayCache.get(day);
}
const utcToday = () => new Date().toISOString().slice(0, 10);
const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dayLabel = (day, long) => new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, long
  ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } : { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
// A day is incomplete while it is still going, when it began before collecting did, or when collecting stopped
// for more than 12 hours in it (the archive marks those). Older files carry no flag, so the start of the history decides.
const partial = d => !!d.partial || d.day >= utcToday() || Date.parse(d.day + 'T00:00:00Z') / 1000 < (data.since || 0);
// The day of the last collection is still filling up, whatever the reader's clock says.
const going = d => d.day >= utcDay(data.generated);
// How many days the digest feed holds, by the collector's rule: of the newest 30 days that are over and began after
// collecting did, those with no stop of more than 12 hours in or around them. null when the list of days is not in.
let indexDays = null;
const digestDays = () => indexDays && indexDays.filter(d => !going(d) && Date.parse(d.day + 'T00:00:00Z') / 1000 >= (data.since || 0)).slice(0, 30).filter(d => !d.gap_hours).length;
const dayNote = d => going(d) ? 'in progress' : partial(d) ? 'incomplete' : '';
// The same as a label for the list of days: a day still going that also lost hours to a stop says both.
const dayTag = d => going(d) && d.gap_hours ? 'in progress, with a gap' : dayNote(d);
// Why a day is incomplete, as a sentence.
const whyPartial = d => going(d) ? `In progress: collected up to ${hhmm(data.generated, 'UTC')} UTC so far, and what came later that day is not in yet.`
    + (d.gap_hours ? ` Collecting also stopped for ${Math.round(d.gap_hours)} hours in or around this day, so some of what was published in that stop is missing.` : '')
  : d.gap_hours ? `Incomplete: collecting stopped for ${Math.round(d.gap_hours)} hours in or around this day, so some of what was published then is missing.`
  : Date.parse(d.day + 'T00:00:00Z') / 1000 < (data.since || 0) ? `Incomplete: this day began before AI Centre started collecting, on ${dayS(data.since, 'UTC')}.`
  : 'Incomplete: collecting did not cover the whole day.';
// How far the reader's clock is from UTC, for pages that keep to UTC.
const utcGap = () => { const h = -new Date().getTimezoneOffset() / 60; return h ? `Your clock is ${Math.abs(h)} ${Math.abs(h) === 1 ? 'hour' : 'hours'} ${h > 0 ? 'ahead of' : 'behind'} UTC.` : 'Your clock is on UTC too.'; };
// Batches, so a long history does not open hundreds of requests at once. Stops when a newer render started.
async function loadDays(list, me, note) {
  const out = [];
  for (let k = 0; k < list.length; k += 20) {
    if (note) note(k);
    out.push(...await Promise.all(list.slice(k, k + 20).map(d => loadDay(d.day))));
    if (me !== dToken) return null;
  }
  return out;
}
const openDay = day => { dDay = day; dFind = dEnt = dSpan = ''; $('find').value = ''; step(); renderDaily(); };
function openSpan(span) { closePreview(); dSpan = span; dFind = dEnt = ''; wantFocus = 'day-h'; step(); show('daily'); }

async function renderDaily() {
  // Here the header search is the search of every day. When the page shows a day or another search, empty it,
  // so it does not look applied when it is not.
  if (q && q !== dFind) { setQ(''); $('q').value = ''; update(); }
  const me = ++dToken, got = await loadIndex(), days = got.days, list = $('days-list'), page = $('day-page');
  if (me !== dToken) return;
  list.replaceChildren();
  if (!days.length) {
    page.replaceChildren(el('p', 'empty', got.failed ? 'The history could not be loaded. Try again in a moment.' : 'No history yet. It builds up from now on, one day at a time.'));
    writeState(); land(); return;
  }
  // Open on the newest day, the one in progress: it holds the latest news, and the page says it is still filling up.
  if (!dDay || !days.some(d => d.day === dDay)) dDay = days[0].day;
  if (dSpan === 'month' && days.length <= 7) dSpan = 'week';
  const plain = !dFind && !dEnt && !dSpan;
  // The week and the month in one view, above the days.
  for (const [span, [n, label]] of Object.entries(SPANS)) {
    if (span === 'month' && days.length <= 7) continue;  // nothing a week does not already show
    const b = el('button', 'dayrow span' + (dSpan === span && !dFind && !dEnt ? ' on' : '')), held = Math.min(n, days.length);
    b.append(el('span', '', label), el('span', 'num', held < n ? `${held} of ${n} days` : `${n} days`)); b.dataset.key = 'span:' + span;
    if (dSpan === span && !dFind && !dEnt) b.setAttribute('aria-current', 'true');
    b.onclick = () => { dSpan = span; dFind = dEnt = ''; $('find').value = ''; step(); renderDaily(); };
    list.append(b);
  }
  const most = Math.max(...days.map(d => d.items));
  for (const d of days) {
    const on = d.day === dDay && plain, b = el('button', 'dayrow' + (on ? ' on' : '')), track = el('span', 'track'), bar = el('i');
    const name = el('span', '', dayLabel(d.day)), note = dayTag(d);
    if (note) { const n = el('span', 'note', note); n.title = whyPartial(d); name.append(' ', n); }
    bar.style.width = (d.items / most * 100).toFixed(1) + '%'; track.append(bar);
    b.append(name, el('span', 'num', d.items), track); b.dataset.key = 'day:' + d.day;
    if (on) b.setAttribute('aria-current', 'date');
    b.onclick = () => openDay(d.day);
    list.append(b);
  }
  $('find').value = dEnt ? '' : dFind;
  if (dFind || dEnt) return renderFind(days, me);
  if (dSpan) return renderSpan(days, me);
  page.replaceChildren(el('p', 'hint', 'Loading…'));
  const f = await loadDay(dDay), lo = shiftDay(dDay, -STORY_DAYS);
  // The days before, where this day's stories can have their other articles. data.json keeps only two weeks.
  const before = f && (f.stories || []).length ? await loadDays(days.filter(d => d.day < dDay && d.day >= lo), me) : [];
  if (me !== dToken || !before) return;
  renderDay(page, f, before.filter(Boolean), days.find(d => d.day === dDay)); writeState(); land();
}

function renderDay(page, f, before = [], entry = {}) {
  page.replaceChildren(); page.scrollTop = 0; dayStory = new Map();
  if (!f) { page.append(el('p', 'empty', 'This day could not be loaded. Try again in a moment.')); return; }
  const items = f.items.slice().sort((a, b) => placed(b) - placed(a));
  const here = Object.fromEntries([...before.flatMap(b => b.items || []), ...items].map(i => [i.id, i]));  // the day's own copies win
  const d = { ...entry, day: f.day, partial: f.partial || entry.partial, gap_hours: f.gap_hours || entry.gap_hours };
  const head = el('div', 'pagehead'), hint = el('p', 'hint', `${items.length} items from ${new Set(items.map(i => i.source)).size} sources. The day runs from midnight to midnight UTC and the times on this page are UTC. ${utcGap()}`);
  if (dayNote(d)) hint.append(' ', el('b', '', whyPartial(d)));
  head.append(heading(dayLabel(f.day, true), 'day-h'), hint);
  page.append(head);
  if (f.briefing) {
    const b = el('div', 'brief'); b.append(el('p', 'headline', f.briefing.headline));
    for (const t of f.briefing.themes || []) { const p = el('p'); p.append(el('b', '', t.title + '. '), t.summary); b.append(p); }
    page.append(b);
  }
  const cols = el('div', 'cols2'), left = el('div'), right = el('div'); cols.append(left, right); page.append(cols);
  // The count is the one the crawler stored, so it holds after the older articles leave data.json.
  const all = (f.stories || []).map(s => { const x = s.ids.map(id => here[id] || byId[id]).filter(Boolean); return { items: x, n: storyCount(s, x) }; })
    .filter(s => s.items.length);
  for (const s of all) for (const i of s.items) dayStory.set(i.id, s.items);
  const stories = all.sort((a, b) => b.n - a.n).slice(0, 10), leads = stories.map(s => s.items[0]);
  if (stories.length) {
    section(left, 'Top stories, by number of sources'); const top = rove(el('div'), 'Top stories of this day'); left.append(top);
    stories.forEach((s, k) => { const r = el('div', 'drow'), b = el('div'); b.append(link(s.items[0], 't', leads), el('div', 'by', plural(s.n, 'source'))); r.append(el('span', 'rank', k + 1), b); top.append(r); });
  }
  section(left, `Everything collected for this day (${items.length}), newest first, UTC`);
  const box = rove(el('div'), 'Everything collected for this day'); left.append(box);
  const fill = n => { box.replaceChildren(); items.slice(0, n).forEach(i => box.append(wireRow(i, items, 'utc'))); if (items.length > n) { const m = el('button', 'btn morebtn', `Show ${Math.min(80, items.length - n)} more`); m.onclick = () => { fill(n + 80); focusRow(box, n); }; box.append(m); } };
  fill(60);

  const named = new Map();
  for (const i of items) for (const name of i.ents || []) if (i.org !== name) named.set(name, (named.get(name) || 0) + 1);
  if (named.size) {
    section(right, 'Most mentioned'); const chips = rove(el('div', 'chips'), 'Most mentioned names'); right.append(chips);
    for (const [name, n] of [...named].sort((a, b) => b[1] - a[1]).slice(0, 14)) { const c = el('button', 'chip', name); c.append(el('span', 'num', n)); c.onclick = () => openEntity(name); chips.append(c); }
  }
  const terms = topics(items, 2, 1, Date.parse(f.day + 'T23:59:59Z') / 1000).slice(0, 14);
  if (terms.length) {
    section(right, 'Topics'); const chips = rove(el('div', 'chips'), 'Topics of this day'); right.append(chips);
    for (const t of terms) { const c = el('button', 'chip', t.term.toUpperCase()); c.append(el('span', 'num', t.src.size)); c.title = 'Search every day for this'; c.onclick = () => { dFind = t.term; dEnt = dSpan = ''; wantFocus = 'day-h'; step(); renderDaily(); }; chips.append(c); }
  }
  const voted = mergePapers(items.filter(i => i.kind === 'paper' && !dropped(i))).filter(p => p.total).sort(mostVoted).slice(0, 6);
  if (voted.length) { section(right, 'Papers listed or first seen trending this day, most voted'); right.append(el('p', 'hint', 'A paper is filed under the day Hugging Face listed it, or the day this site first saw it on alphaXiv. A row that says "on or before" was already on alphaXiv when collecting began or resumed.')); const vb = rove(el('div'), 'Papers listed or first seen trending this day'); right.append(vb); voted.forEach(p => vb.append(paperRow(p, true, voted))); }
}

// The week or the month in one view: the days' files added up. Stories that share an article are one story.
async function renderSpan(days, me) {
  const page = $('day-page'), [n, title] = SPANS[dSpan], scope = days.slice(0, n);
  const files = await loadDays(scope, me, () => page.replaceChildren(el('p', 'hint', `Loading ${scope.length} days…`)));
  if (!files) return;
  page.replaceChildren(); page.scrollTop = 0; dayStory = new Map();
  const byKey = new Map(), groups = [];
  for (const f of files.slice().reverse()) if (f) for (const i of f.items || []) byKey.set(i.id, byId[i.id] || i);  // the live copy has the latest votes
  const items = [...byKey.values()], first = scope[scope.length - 1].day, last = scope[0].day, bad = scope.filter(partial), missed = files.filter(f => !f).length;
  const head = el('div', 'pagehead'), hint = el('p', 'hint', `${dayLabel(first)} to ${dayLabel(last, true)}: the last ${scope.length} UTC days`
    + (scope.length < n ? ` (the archive holds ${plural(days.length, 'day')}, not ${n}` + (scope.some(d => Date.parse(d.day + 'T00:00:00Z') / 1000 < (data.since || 0))
      ? `; those before ${dayS(data.since, 'UTC')}, when collecting began, hold only what the sources still listed then)` : ')') : '') + `. ${items.length.toLocaleString()} items from ${new Set(items.map(i => i.source)).size} sources. Times are UTC. `);
  if (bad.length) hint.append(el('b', '', (bad.length === scope.length ? `All ${scope.length} of these days are incomplete`
    : `${bad.length} of these ${scope.length} days ${bad.length === 1 ? 'is' : 'are'} incomplete (${bad.length > 5 ? `between ${dayLabel(bad[bad.length - 1].day)} and ${dayLabel(bad[0].day)}` : bad.map(d => dayLabel(d.day)).reverse().join('; ')})`) + ', so counts for them run low.'));
  if (missed) hint.append(` ${plural(missed, 'day')} could not be loaded: try again in a moment.`);
  head.append(heading(title, 'day-h'), hint); page.append(head);
  const cols = el('div', 'cols2'), left = el('div'), right = el('div'); cols.append(left, right); page.append(cols);

  // A story is filed again on each day it grows, so the same one comes up on several days: merge those that share an article.
  for (const f of files) if (f) for (const s of f.stories || []) {
    const g = groups.find(g => s.ids.some(id => g.ids.has(id)));
    if (g) { s.ids.forEach(id => g.ids.add(id)); g.n = Math.max(g.n, s.sources || 0); g.days.add(f.day); } else groups.push({ ids: new Set(s.ids), n: s.sources || 0, days: new Set([f.day]) });
  }
  const stories = groups.map(g => { const x = [...g.ids].map(id => byKey.get(id) || byId[id]).filter(Boolean); return { ...g, items: x, n: g.n || storySources(x).length, at: Math.max(0, ...x.map(i => i.date)) }; })
    .filter(s => s.items.length).sort((a, b) => b.n - a.n || b.at - a.at);
  for (const s of stories) for (const i of s.items) dayStory.set(i.id, s.items);
  const top = stories.slice(0, 12), leads = top.map(s => s.items[0]);
  section(left, `Top stories, by number of sources (${top.length} of ${stories.length})`);
  const tb = rove(el('div'), 'Top stories of these days'); left.append(tb);
  top.forEach((s, k) => { const r = el('div', 'drow'), b = el('div');
    b.append(link(s.items[0], 't', leads), el('div', 'by', `${plural(s.n, 'source')}, ${plural(s.items.length, 'headline')}, ${s.days.size > 1 ? `${dayLabel([...s.days].sort()[0])} to ${dayLabel([...s.days].sort().pop())}` : dayLabel([...s.days][0])}`));
    r.append(el('span', 'rank', k + 1), b); tb.append(r); });
  if (!top.length) left.append(el('p', 'empty', 'No story in these days was covered by two or more sources.'));

  // Likely releases: the labs' own posts whose title has a release word. The collector marks them (`release`); days
  // archived before it did carry no mark, so the same rule is applied here to those. A guess, and worded as one.
  const launches = items.filter(i => !i.kind && i.release).sort((a, b) => b.date - a.date);
  section(left, `Likely releases (${launches.length})`);
  left.append(el('p', 'hint', 'Posts by a lab that the collector marked as a likely release, because the title has a release word such as "introducing" or "launches" next to something that reads like a product, or opens with a versioned name. This is a guess from the title, nothing more: some of these are not releases, and a release worded differently is missed. Days collected before the mark existed carry none.'));
  const lbox = el('div'); left.append(lbox); moreList(lbox, launches, (i, ctx) => wireRow(i, ctx, 'utcd'), 15, 'Likely releases');
  if (!launches.length) left.append(el('p', 'empty', 'No lab post in these days has a release word in its title.'));

  const lo = Date.parse(first + 'T00:00:00Z') / 1000, voted = mergePapers(items.filter(i => i.kind === 'paper' && !dropped(i))).filter(p => p.total && (p.listed || p.date) >= lo).sort(mostVoted).slice(0, 10);
  section(right, 'Most voted papers listed or first seen trending in these days');
  if (voted.length) { const b = rove(el('div', 'flush'), 'Most voted papers of these days'); right.append(b); voted.forEach(p => b.append(paperRow(p, true, voted))); } else right.append(el('p', 'empty', 'No voted paper in these days.'));
  const named = new Map();
  for (const i of items) for (const name of i.ents || []) if (i.org !== name) named.set(name, (named.get(name) || 0) + 1);
  if (named.size) {
    section(right, 'Most mentioned names'); const chips = rove(el('div', 'chips'), 'Most mentioned names'); right.append(chips);
    for (const [name, c] of [...named].sort((a, b) => b[1] - a[1]).slice(0, 20)) { const b = el('button', 'chip', name); b.append(el('span', 'num', c)); b.onclick = () => openEntity(name); chips.append(b); }
  }
  section(right, 'What the names you follow published');
  const mine = follows.filter(f => f.kind === 'entity' || f.kind === 'source');
  if (!mine.length) right.append(el('p', 'hint', 'Follow a lab, an institute or a source with ☆ on the Watchlist or the Sources tab, and what it published in these days is listed here.'));
  for (const f of mine) {
    const own = items.filter(i => f.kind === 'entity' ? i.org === f.name : i.source === f.name).sort((a, b) => b.date - a.date);
    right.append(el('h4', 'subsec', `${f.name} (${own.length})`));
    if (!own.length) { right.append(el('p', 'hint', 'Nothing collected from them in these days.')); continue; }
    const b = el('div'); right.append(b); moreList(b, own, (i, ctx) => wireRow(i, ctx, 'utcd'), 4, `Published by ${f.name}`);
  }
  writeState(); land();
}

async function renderFind(days, me) {
  const page = $('day-page'), key = dEnt || dFind, scope = dOlder === key ? days : days.slice(0, FIND_DAYS), words = wordsIn(dFind);
  const files = await loadDays(scope, me, k => page.replaceChildren(el('p', 'hint', `Searching ${scope.length} days…` + (k ? ` ${k} done.` : ''))));
  if (!files) return;
  const test = dEnt ? (i => (i.ents || []).includes(dEnt)) : (i => hasWords(hay(i, itemText), words));
  const per = scope.map((d, k) => [d.day, files[k] ? files[k].items.filter(test).sort((a, b) => placed(b) - placed(a)) : []]);
  const hits = per.flatMap(([, l]) => l), active = per.filter(([, l]) => l.length).length, missed = files.filter(f => !f).length, bad = scope.filter(partial).length;
  page.replaceChildren(); page.scrollTop = 0;
  const summary = `${hits.length} ${hits.length === 1 ? 'item' : 'items'} on ${active} of ${scope.length < days.length ? `the last ${scope.length}` : `the ${scope.length}`} days kept, ${dayLabel(scope[scope.length - 1].day)} to ${dayLabel(scope[0].day)}`
    + (missed ? `. ${missed} ${missed === 1 ? 'day' : 'days'} could not be loaded, try again in a moment` : '') + '.';
  const head = el('div', 'pagehead'); head.append(heading(dEnt || `“${dFind}”`, 'day-h'), el('p', 'hint', summary + (bad ? ` ${bad} of these days ${bad === 1 ? 'is' : 'are'} incomplete, so some matches are missing.` : '')
    + (dEnt ? ' Every item that names it, under any of its spellings.' : ' Matches every word typed, in titles, summaries and source names.')));
  page.append(head);
  // The words typed are also a name with its own page: its spellings can find more than the words do.
  if (!dEnt) for (const e of ents.filter(e => found(e, entText, words) || norm(dFind).includes(norm(e.name))).slice(0, 3)) {
    const p = el('p', 'hint also'), b = el('button', 'lnk', `every day ${e.name} was mentioned`), o = el('button', 'lnk', `the ${e.name} page`);
    b.onclick = () => { dEnt = e.name; dFind = ''; wantFocus = 'day-h'; step(); renderDaily(); }; o.onclick = () => openEntity(e.name);
    p.append(`${e.name} is also a name AI Centre tracks under all its spellings, which can find more than these words: see `, b, ' or ', o, '.'); page.append(p);
  }
  if (scope.length < days.length) {
    const b = el('button', 'btn', `Search the ${days.length - scope.length} older days too`);
    b.onclick = () => { dOlder = key; wantFocus = 'day-h'; renderDaily(); }; page.append(b);
  }
  // One bar per day searched, oldest on the left: when it was in the news.
  const n = per.length, w = Math.max(6, Math.min(24, 600 / n)), most = Math.max(1, ...per.map(([, l]) => l.length));
  const chart = svg('svg', { class: 'hits', viewBox: `0 0 ${n * w} 60`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Matches per day' });
  per.slice().reverse().forEach(([day, l], k) => {
    const h = l.length ? Math.max(2, l.length / most * 56) : 1, bar = svg('rect', { x: k * w + 1, y: 60 - h, width: w - 2, height: h, fill: l.length ? 'var(--s1)' : 'var(--line)' });
    bar.style.cursor = 'pointer'; bar.onclick = () => openDay(day);
    tip(bar, t => t.append(el('div', 't', dayLabel(day)), el('div', '', `${l.length} ${l.length === 1 ? 'match' : 'matches'}. Click to open the day.`)));
    chart.append(bar);
  });
  page.append(chart, el('p', 'hint', 'Matches per UTC day, oldest on the left. Click a bar to open that day. Times below are UTC.'));
  if (dEnt) { const b = el('button', 'btn', `Open the ${dEnt} page`); b.onclick = () => openEntity(dEnt); page.append(b); }
  // Every match is one list, so the whole result is one Tab stop: the arrow keys move along it.
  const res = rove(el('div'), 'Search results, newest day first'); page.append(res);
  for (const [day, l] of per) {
    if (!l.length) continue;
    res.append(el('div', 'dayh', `${dayLabel(day, true)} (${l.length})` + (l.length > 50 ? ', the first 50 shown' : '')));
    l.slice(0, 50).forEach(i => res.append(wireRow(i, hits, 'utc')));
  }
  if (!hits.length) page.append(el('p', 'empty', `Nothing in ${scope.length < days.length ? 'these days' : 'the archive'} matches. Try fewer words, or the start of a word.`));
  announce(summary); writeState(); land();
}
const runFind = () => { const v = $('find').value.trim().toLowerCase(); dFind = v; dEnt = dSpan = ''; step(); renderDaily(); };
$('find-go').onclick = runFind;
$('find').addEventListener('keydown', e => { if (e.key === 'Enter') runFind(); });

// The Papers, Conferences and Sources tabs say their own count when a filter changes it, not when they first open.
const told = {};
function tell(text) { if (told[view] !== undefined && told[view] !== text) announce(text); told[view] = text; }

// ---------- Papers tab: the papers on the trending lists, and the week's new papers on arXiv ----------
const PAGE = 50, PSORT = { trending: 'votes', all: 'new' };
let pList = 'trending', pSort = { ...PSORT }, pInsts = new Set(), pDays = 7, pMine = false, pPage = 0, pShown = PAGE;
let paperCat = '';  // the area papers belong to, for the dot in a preview. Set in begin().
// The week's new papers are a file of their own, site/papers.json, fetched the first time something needs it: the
// Papers tab, a search, a followed topic. `then` runs once it is in (or straight away when it already is).
let weekLoad = null, weekFailed = false;
function needWeek(then) {
  if (week || weekFailed) return;
  if (!weekLoad) weekLoad = fetch('papers.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(`papers.json: HTTP ${r.status}`); return r.json(); })
    .then(w => {
      if (!w || !Array.isArray(w.papers)) throw new Error('papers.json: no list of papers');
      week = w; weekBy = new Map(w.papers.map(p => [p.arxiv, p])); hayOf = new WeakMap();
      indexPapers(); computeEntities();  // publication dates, authors and fields the trending copies lack
    }).catch(() => { weekFailed = true; });  // not published yet, or offline: the papers Paperscape has placed stand in
  if (then) weekLoad.then(then);
}
// The list behind "All new this week": arXiv's own, or failing that the papers on the map.
const weekPapers = () => week ? week.papers : weekFailed ? ((data.papermap && data.papermap.papers) || []) : [];
const weekText = p => `${p.title} ${p.authors || ''} ${p.summary || ''} ${p.arxiv} ${(p.cats || []).join(' ')} ${p.field || ''}`;
// A paper from the week's list as an item the preview can show. One on a trending list uses that record, with its votes.
function listedItem(p) {
  return hot.get(p.arxiv) || { id: 'ax:' + p.arxiv, title: tidy(p.title), url: `https://arxiv.org/abs/${encodeURIComponent(p.arxiv)}`, source: 'arXiv', category: paperCat,
    date: p.date, kind: 'paper', authors: p.authors, summary: p.summary || '', field: p.field, cats: p.cats, arxiv: p.arxiv, fromList: true,
    ...(!weekBy.has(p.arxiv) && { scape: true }) };  // known only from Paperscape's map: its date is the day it was listed there
}
// From a list or a preview to the paper's dot on the map: the Papers view, a window wide enough to hold it.
function showOnMap(arxiv) {
  const p = onMap.get(arxiv); if (!p) return;
  closePreview(); step();
  setLens('papers'); if (field !== p.field) field = 'All';
  const newest = Math.max(...data.papermap.papers.map(x => x.date));
  if (p.date <= newest - win * DAY) { win = wins.papers = p.date > newest - 7 * DAY ? 7 : 14; setLens('papers'); }
  wantFocus = 'detail-title'; show('map');
  const at = mapPts.find(x => x.id === p.id);
  if (at) pick({ type: 'paper', id: at.id }, 'pop');
}
const fieldDot = f => { const d = el('span', 'dot'); d.style.setProperty('--c', FIELDS.includes(f) ? fieldColor(f) : 'var(--s0)'); return d; };
// A segmented control. `set` gets the chosen value.
function seg(label, name, options, current, set) {
  const g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
  for (const [value, text, title] of options) {
    const b = el('button', value === current ? 'on' : '', text); b.setAttribute('aria-pressed', value === current); b.dataset.key = `${name}:${value}`;
    if (title) b.title = title;
    b.onclick = () => set(value); g.append(b);
  }
  return g;
}
// arXiv and PDF only for a real arXiv number.
function paperLinks(arxiv) {
  const links = el('div', 'links'), id = encodeURIComponent(arxiv);
  if (!AX.test(arxiv || '')) return links;
  links.append(ext('arXiv', `https://arxiv.org/abs/${id}`), ext('PDF', `https://arxiv.org/pdf/${id}`));
  if (onMap.has(arxiv)) { const b = el('button', '', 'Show on map'); b.dataset.key = 'onmap:' + arxiv; b.onclick = () => showOnMap(arxiv); links.append(b); }
  return links;
}

function renderPapersTab() {
  const page = $('papers-page'); page.replaceChildren(); page.scrollTop = 0;
  const head = el('div', 'pagehead'), bar = el('div', 'bar'), again = () => { pPage = 0; pShown = PAGE; renderPapersTab(); }, trend = pList === 'trending';
  needWeek(() => { if (view === 'papers') renderPapersTab(); });
  head.append(heading('Papers', 'papers-h')); page.append(head);
  const nWeek = week ? week.papers.length : weekFailed ? weekPapers().length : 0;
  bar.append(seg('Which papers', 'plist', [['trending', 'Trending'], ['all', `All new this week${nWeek ? ` (${nWeek.toLocaleString()})` : ''}`]], pList, v => { pList = v; again(); }),
    seg('Order', 'psort', trend ? [['votes', 'Most voted', 'By the votes on alphaXiv and Hugging Face added together'], ['new', 'Newest published'], ['listed', 'Newly trending', 'By the day Hugging Face listed a paper, or the time this site first saw it on alphaXiv']]
      : [['new', 'Newest'], ['votes', 'Most voted', 'Papers on a trending list first, by their votes']], pSort[pList], v => { pSort[pList] = v; again(); }));
  if (trend) bar.append(seg('Listed, or first seen trending, in the last', 'pdays', [[7, '7 days'], [14, '14 days']], pDays, v => { pDays = v; again(); }));
  const mine = el('button', 'chip' + (pMine ? ' on' : ''), '★ Mine'); mine.setAttribute('aria-pressed', pMine); mine.dataset.key = 'pmine';
  mine.title = 'Only the papers that match your interests: a topic, an author, a field, or a name you follow that alphaXiv lists them under';
  mine.onclick = () => { pMine = !pMine; again(); }; bar.append(mine);
  page.append(bar);
  // One pipeline for both lists: the search, what you follow, the institutions, then the field.
  const all = trend ? trendPapers(pDays) : weekPapers(), text = trend ? paperText : weekText, affilOf = trend ? p => p.affil || [] : p => (hot.get(p.arxiv) || {}).affil || [];
  // "Mine": the papers that match the reader's interests, by the same test as For you.
  const m = matcher(), searched = all.filter(p => found(p, text) && (!pMine || paperWhy(m, p).length));
  const count = new Map(); for (const p of searched) for (const a of affilOf(p)) count.set(a, (count.get(a) || 0) + 1);
  for (const name of [...pInsts]) if (!isEntity(name)) pInsts.delete(name);
  // Institutions: any number of them. A paper stays when it is listed under at least one.
  if (count.size || pInsts.size) {
    const wrap = el('div', 'pick'), sel = el('select'); sel.id = 'pinst'; sel.dataset.key = 'pinst'; sel.setAttribute('aria-label', 'Add an institution to the filter');
    sel.append(new Option(pInsts.size ? 'Add another institution' : 'All institutions', ''));
    for (const [name, n] of [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) if (!pInsts.has(name)) sel.append(new Option(`${name} (${n})`, name));
    sel.onchange = () => { if (sel.value) pInsts.add(sel.value); again(); setTimeout(() => { const s = $('pinst'); if (s) s.focus(); }); };
    wrap.append(sel);
    for (const name of pInsts) {
      const c = el('button', 'chip on', `${name} (${count.get(name) || 0}) ×`); c.setAttribute('aria-label', `Remove ${name} from the filter`); c.dataset.key = 'pinst-x:' + name;
      c.onclick = () => { pInsts.delete(name); again(); }; wrap.append(c);
    }
    bar.append(wrap);
  }
  const placedAt = searched.filter(p => !pInsts.size || affilOf(p).some(a => pInsts.has(a)));
  const perField = new Map(); for (const p of placedAt) perField.set(p.field || 'none', (perField.get(p.field || 'none') || 0) + 1);
  if (field === 'none' && !perField.has('none')) field = 'All';
  const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Field');
  for (const f of ['All', ...FIELDS, ...(perField.has('none') ? ['none'] : [])]) {
    const c = el('button', 'chip' + (field === f ? ' on' : '')); if (f !== 'All' && f !== 'none') c.append(fieldDot(f));
    c.append(f === 'All' ? 'All fields' : f === 'none' ? 'No field known' : f, el('span', 'num', f === 'All' ? placedAt.length : perField.get(f) || 0));
    c.setAttribute('aria-pressed', field === f); c.dataset.key = 'pfield:' + f; c.onclick = () => { field = f; again(); }; chips.append(c);
  }
  page.append(chips);
  const list = placedAt.filter(p => field === 'All' || (p.field || 'none') === field);
  const filters = (pMine ? ', matching your interests' : '') + (pInsts.size ? `, listed under ${[...pInsts].join(' or ')}` : '') + (field === 'none' ? ', with no field known' : field !== 'All' ? `, in ${field}` : '') + (q ? `, matching “${q}”` : '');
  if (trend) papersTrending(page, list, filters); else papersAll(page, list, filters);
  if (pMine && !hasInterests({ ...interests(), venues: [] })) {
    const p = el('p', 'empty', 'You have set no topic, author, field or name yet. '), b = el('button', 'lnk', 'Set your interests on the Watchlist'); b.onclick = () => { wEntity = null; wantFocus = 'mine-h'; step(); show('watch'); };
    p.append(b, ' and their papers are picked out here.'); page.append(p);
  }
  writeState(); land();
}

function papersTrending(page, list, filters) {
  const order = pSort.trending;
  list.sort(order === 'new' ? (a, b) => (b.pub || 0) - (a.pub || 0) || mostVoted(a, b) : order === 'listed' ? (a, b) => b.listed - a.listed || mostVoted(a, b) : mostVoted);
  const sum = `${plural(list.length, 'paper')} that Hugging Face put on its daily list, or that this site first saw on alphaXiv's trending list, in the last ${pDays} days${filters}.`;
  // How far the institutions reach: only alphaXiv names organisations, and only names on this site's list count.
  const all = trendPapers(pDays), onAx = all.filter(p => p.copies.some(c => /alphaxiv/i.test(c.source))).length, withInst = all.filter(p => p.affil && p.affil.length).length;
  page.append(el('p', 'hint', sum + (order === 'votes' ? ' Most voted adds up the votes on both sites: the total is on each row.' : order === 'listed' ? ' Ordered by the day Hugging Face listed each paper, or the time it was first seen on alphaXiv.' : ' Ordered by publication date.')
    + ' Each count says how long ago it was read and links to the page it came from. alphaXiv states no listing date, so "first seen on alphaXiv" is the time of the collection run that first found the paper there, and "on or before" means it was already listed when collecting began or resumed after a stop.'
    + ` Institutions come from alphaXiv alone: Hugging Face gives none. Of the ${all.length.toLocaleString()} papers of these ${pDays} days, ${onAx.toLocaleString()} are on alphaXiv's list and ${withInst.toLocaleString()} have an institution that is on this site's list of names, so the institution filter reaches only those.`)); tell(sum + ' ' + order);
  const box = rove(el('div', 'plist'), 'Trending papers'); page.append(box);
  const m = matcher();
  list.slice(0, pShown).forEach((p, k) => {
    const row = el('div', 'prow'), body = el('div'), by = el('div', 'by'), foot = el('div', 'pfoot'), why = paperWhy(m, p);
    if (why.length) by.append(forYouMark(why), ' ');
    if (p.field) by.append(fieldDot(p.field), ` ${p.field}. `);
    by.append(paperDates(p));
    body.append(link(p, 't', list));
    if (p.authors) body.append(el('div', 'by who', p.authors));
    body.append(orgsEl(p, pInsts.size > 0), by);
    if (p.summary) body.append(el('div', 's clamp', p.summary));
    foot.append(p.votes.length ? votesRow(p) : el('span', 'kindl', 'No vote count read yet'));
    if (p.affil && p.affil.length) foot.append(nameChips(p.affil));
    if (p.arxiv) foot.append(paperLinks(p.arxiv));
    body.append(foot); row.append(el('span', 'rank', k + 1), body); box.append(row);
  });
  if (list.length > pShown) {
    const m = el('button', 'btn morebtn', `Show ${Math.min(PAGE, list.length - pShown)} more`);
    m.onclick = () => { const at = pShown; pShown += PAGE; renderPapersTab(); const a = $('papers-page').querySelectorAll('.prow a.t')[at]; if (a) a.focus(); }; page.append(m);
  }
  if (!list.length) {
    const n14 = pDays === 7 ? trendPapers(14).filter(p => found(p, paperText)).length : 0, p = el('p', 'empty', filters ? 'No trending paper matches these filters.' : 'No papers on the trending lists yet.');
    if (n14) { const b = el('button', 'lnk', `${n14} in the last 14 days`); b.dataset.key = 'pdays:14'; b.onclick = () => { pDays = 14; pPage = 0; renderPapersTab(); }; p.append(' The search alone finds ', b, '.'); }
    page.append(p);
  }
}

function papersAll(page, list, filters) {
  if (!week && !weekFailed) { page.append(el('p', 'hint', 'Loading the week\'s new papers…')); return; }
  const base = weekPapers();
  if (!base.length) { page.append(el('p', 'empty', 'The list of this week\'s new papers is not available right now.')); return; }
  const total = h => h ? h.total : -1;
  list.sort(pSort.all === 'votes' ? (a, b) => total(hot.get(b.arxiv)) - total(hot.get(a.arxiv)) || b.date - a.date : (a, b) => b.date - a.date || (a.arxiv < b.arxiv ? 1 : -1));
  const pages = Math.max(1, Math.ceil(list.length / PAGE)); pPage = Math.min(Math.max(0, pPage), pages - 1);
  const from = pPage * PAGE, rows = list.slice(from, from + PAGE), ctx = rows.map(listedItem), lo = Math.min(...base.map(p => p.date)), hi = Math.max(...base.map(p => p.date));
  const hint = el('p', 'hint', `${list.length.toLocaleString()} ${list.length === 1 ? 'paper' : 'papers'}${filters}` + (list.length ? `. Showing ${from + 1} to ${from + rows.length}. ` : '. '));
  tell(hint.textContent + ' ' + pSort.all);
  // What the list is, how complete and how fresh: said from the file itself.
  if (week) {
    const src = week.source || {};
    hint.append(`The list is the ${base.length.toLocaleString()} new papers in the AI categories submitted to arXiv from ${dayS(lo)} to ${dayS(hi)}, read from `, ext(src.name || 'arXiv', src.url || 'https://arxiv.org/'),
      week.fetched ? ` ${ago(week.fetched)} ago (${whenS(week.fetched)}). ` : '. ',
      week.complete === false ? `It is not complete: ${week.note || 'the collector could not read the whole listing.'} ` : week.complete === true ? 'The collector read the listing to its end. ' : '',
      `The search looks in titles, authors, abstracts and arXiv numbers. Abstracts are cut at 400 characters. ${base.filter(p => onMap.has(p.arxiv)).length.toLocaleString()} of these papers are on the map. ${base.filter(p => hot.has(p.arxiv)).length.toLocaleString()} are on the trending list of alphaXiv or Hugging Face, and an institution is known only for the ${base.filter(p => ((hot.get(p.arxiv) || {}).affil || []).length).length.toLocaleString()} for which alphaXiv names an organisation on this site's list of names.`);
  } else hint.append(`The list from arXiv could not be loaded, so this is the ${base.length.toLocaleString()} papers Paperscape has placed on its map, listed there from ${dayS(lo, 'UTC')} to ${dayS(hi, 'UTC')}. The date on each row is that listing day, not the publication date. Paperscape runs days behind arXiv and does not place every paper, and it holds no abstracts.`);
  page.append(hint);
  const pager = where => {
    const nav = el('nav', 'pager'), go = (text, to, key) => { const b = el('button', 'btn', text); b.disabled = to < 0 || to >= pages; b.dataset.key = `${where}:${key}`;
      b.onclick = () => { pPage = to; renderPapersTab(); }; return b; };
    nav.setAttribute('aria-label', 'Pages'); nav.append(go('First', pPage ? 0 : -1, 'first'), go('‹ Previous', pPage - 1, 'prev'), el('span', 'num', `Page ${pPage + 1} of ${pages}`), go('Next ›', pPage + 1, 'next'), go('Last', pPage < pages - 1 ? pages - 1 : -1, 'last'));
    return nav;
  };
  if (pages > 1) page.append(pager('ptop'));
  const box = rove(el('div', 'plist'), 'New papers of the week'), m = matcher(); page.append(box);
  rows.forEach((p, k) => {
    const row = el('div', 'prow all'), body = el('div'), by = el('div', 'by'), t = hot.get(p.arxiv), why = paperWhy(m, p);
    if (why.length) by.append(forYouMark(why), ' ');
    by.append(fieldDot(p.field), ` ${p.field || 'No field known'}. ${p.authors || ''}${p.authors && !/\.$/.test(p.authors) ? '.' : ''} ${p.arxiv}${p.cats && p.cats.length ? ` (${p.cats.join(', ')})` : ''}`);
    body.append(link(ctx[k], 't', ctx), by);
    if (p.summary) body.append(el('div', 's clamp', p.summary));
    if (t) { const foot = el('div', 'pfoot'); if (t.votes.length) foot.append(votesRow(t)); if (t.affil && t.affil.length) foot.append(nameChips(t.affil)); body.append(foot); }
    const when = timeEl(p.date, dayS(p.date, week ? undefined : 'UTC'), 'when num'); when.title = week ? `Submitted to arXiv ${fullS(p.date)}` : `Listed on Paperscape ${dayS(p.date, 'UTC')}`;
    row.append(when, body, paperLinks(p.arxiv));
    box.append(row);
  });
  if (pages > 1) page.append(pager('pend'));
  if (!list.length) {
    const n = trendPapers(14).filter(p => found(p, paperText)).length, p = el('p', 'empty', 'No paper of the week matches. Try fewer words, the start of a word, or another field.');
    if (q && n) { const b = el('button', 'lnk', plural(n, 'trending paper')); b.dataset.key = 'plist:trending'; b.onclick = () => { pList = 'trending'; pDays = 14; field = 'All'; pPage = 0; renderPapersTab(); }; p.append(' The search finds ', b, '.'); }
    page.append(p);
  }
}

// ---------- Conferences: deadlines in the reader's own time, and what is on now ----------
let cMode = 'deadlines', cTags = new Set(), cMine = false, cEv = null, cJump = false, cEnded = false, cShown = 60, cAllTags = false;
// A deadline is called what its list calls it. These stand in when it has no label.
const DL = { abstract: 'Abstract deadline', paper: 'Paper deadline', supplementary: 'Supplementary material deadline', rebuttal: 'Rebuttal', notification: 'Notification', camera_ready: 'Camera-ready deadline' };
const dlLabel = d => d.label || DL[d.type] || 'Deadline';
const confEvents = () => (data.conferences && data.conferences.events) || [];
const confName = e => e.year && !String(e.title).includes(e.year) ? `${e.title} ${e.year}` : String(e.title);
const tagName = t => t.length <= 3 ? t.toUpperCase() : (t[0].toUpperCase() + t.slice(1)).replace(/[-_]/g, ' ');
const isoDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Where an event stands now: the dates still to come, its open deadlines among them, the passed ones, and whether
// it is on, still to come or over. A notification date is shown but is not a deadline: nothing is due then, so it
// does not decide where the event sorts. The conference's days are calendar days, compared with today's date here.
function confState(e, now = Date.now()) {
  const today = isoDay(now), dl = (e.deadlines || []).filter(d => d && d.at > 0).sort((a, b) => a.at - b.at);
  const start = DAYRE.test(e.start || '') ? e.start : null, end = DAYRE.test(e.end || '') && e.end >= start ? e.end : start;
  const coming = dl.filter(d => d.at * 1000 > now), past = dl.filter(d => d.at * 1000 <= now), open = coming.filter(d => d.type !== 'notification');
  return { e, coming, open, past, next: open[0], start, end, on: !!start && start <= today && end >= today, inDays: start && start > today ? dayDiff(start, today) : null,
    over: !coming.length && (start ? end < today : (e.year || 0) < new Date(now).getFullYear()) };
}
function confDates(e) {
  const st = confState(e), f = (iso, o) => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', ...o });
  if (!st.start) return e.date_text || 'Dates not announced';
  return st.start === st.end ? f(st.start, { year: 'numeric' }) : `${f(st.start, st.start.slice(0, 4) === st.end.slice(0, 4) ? {} : { year: 'numeric' })} to ${f(st.end, { year: 'numeric' })}`;
}
const confTiming = st => st.on ? 'On now' : st.inDays === 1 ? 'Starts tomorrow' : st.inDays != null ? `Starts in ${st.inDays} days` : st.over ? 'Ended' : st.start ? 'Ended' : 'Dates not announced';
function countdown(at, now = Date.now()) {
  const s = Math.round(at - now / 1000), d = Math.floor(s / DAY), h = Math.floor(s % DAY / 3600), m = Math.floor(s % 3600 / 60);
  if (s <= 0) return 'passed';
  return 'in ' + (d ? plural(d, 'day') + (d < 30 && h ? ' ' + plural(h, 'hour') : '') : h ? plural(h, 'hour') + (m ? ' ' + plural(m, 'minute') : '') : m ? plural(m, 'minute') : 'under a minute');
}
// A countdown that the clock below keeps current. Red inside three days.
const cd = at => { const s = el('span', 'cd num' + (at - Date.now() / 1000 < 3 * DAY ? ' soon' : ''), countdown(at)); s.dataset.at = at; return s; };
const localTime = at => new Date(at * 1000).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });
// The time as it was announced, in the zone the dataset names. AoE ("anywhere on earth") is UTC-12. A few short
// names the lists use are spelled out: minutes from UTC, or a place whose clock changes with the season.
const ZONES = { AOE: -720, UTC: 0, GMT: 0, Z: 0, PST: -480, PDT: -420, EST: -300, EDT: -240, CET: 60, CEST: 120, JST: 540, KST: 540, PT: 'America/Los_Angeles', ET: 'America/New_York' };
function origTime(d) {
  const tz = String(d.tz || '').trim(), m = /^(?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d\d))?$/i.exec(tz), known = ZONES[tz.toUpperCase()];
  const off = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0)) : typeof known === 'number' ? known : null;
  const show = (ms, zone) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone });
  const clock = (ms, zone) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone });
  let own = ''; try { own = off != null ? clock((d.at + off * 60) * 1000, 'UTC') : tz ? clock(d.at * 1000, known || tz) : ''; } catch (e) { /* a zone name this browser does not know */ }
  // A deadline is nearly always the end of a day. When the moment is 23:59 "anywhere on earth" but some other time
  // in the zone the list names, it was set in AoE: printed in the other zone it would land on the next day.
  if (own !== '23:59' && clock((d.at - 43200) * 1000, 'UTC') === '23:59') return `${show((d.at - 43200) * 1000, 'UTC')} AoE`;
  if (off != null) return `${show((d.at + off * 60) * 1000, 'UTC')} ${off === -720 ? 'AoE' : tz}`;  // one name for UTC-12
  try { return tz ? `${show(d.at * 1000, known || tz)} ${tz}` : ''; } catch (e) { return `announced in ${tz}`; }
}
const confText = e => `${e.title} ${e.year || e.last_year || ''} ${e.full_name || ''} ${e.place || ''} ${(e.tags || []).map(tagName).join(' ')}`;
const confMatch = e => (!cTags.size || (e.tags || []).some(t => cTags.has(t))) && (!cMine || isFollowed('conf', e.title)) && found(e, confText);
// A date the data gives as unix time or as a day, in words.
const dateWord = v => typeof v === 'number' ? fmt(v, { day: 'numeric', month: 'short', year: 'numeric' }) : DAYRE.test(String(v)) ? fmt(Date.parse(v + 'T12:00:00Z') / 1000, { day: 'numeric', month: 'short', year: 'numeric' }, 'UTC') : String(v || '');

// Add to calendar: an .ics file made here and handed to the browser as a download. Nothing is sent anywhere.
const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsStamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const icsDay = iso => iso.replace(/-/g, '');
// The format wants lines of at most 75 bytes: longer ones continue on the next line after a space.
function icsFold(line) {
  const enc = new TextEncoder(); let out = '', n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 74) { out += '\r\n '; n = 1; } out += ch; n += b; }
  return out;
}
function saveIcs(file, fields) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AI Centre//Conferences//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `DTSTAMP:${icsStamp(Date.now())}`, ...fields.filter(Boolean), 'END:VEVENT', 'END:VCALENDAR'];
  const url = URL.createObjectURL(new Blob([lines.map(icsFold).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' })), a = el('a');
  a.href = url; a.download = file.toLowerCase().replace(/[^a-z0-9.]+/g, '-'); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000); announce('Calendar file saved to your downloads.');
}
const icsNote = e => icsText(`${e.full_name || confName(e)}. ${/^https?:/.test(e.link || '') ? `Official site: ${e.link}. ` : ''}From AI Centre, as listed by ${(e.from || []).join(' and ') || 'its sources'}. Dates can change: check the official site.`);
// A deadline is an instant. The entry is the hour that ends at it, so the calendar shows when time runs out.
function deadlineIcs(e, d) {
  const o = origTime(d);
  saveIcs(`${e.id}-${d.type || 'deadline'}.ics`, [`UID:${icsText(`${e.id}-${d.type || 'deadline'}-${d.at}`)}@aicentre`, `DTSTART:${icsStamp((d.at - 3600) * 1000)}`, `DTEND:${icsStamp(d.at * 1000)}`,
    `SUMMARY:${icsText(`${confName(e)}: ${dlLabel(d)}${o ? ` (${o})` : ''}`)}`, `DESCRIPTION:${icsText(`This entry ends at the deadline. ${d.note ? d.note + '. ' : ''}`)}${icsNote(e)}`,
    /^https?:/.test(e.link || '') && `URL:${e.link}`]);
}
// The conference itself is whole days, with the place.
function datesIcs(e) {
  const st = confState(e), after = new Date(Date.parse(st.end + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  saveIcs(`${e.id}.ics`, [`UID:${icsText(e.id)}-dates@aicentre`, `DTSTART;VALUE=DATE:${icsDay(st.start)}`, `DTEND;VALUE=DATE:${icsDay(after)}`, `SUMMARY:${icsText(confName(e))}`,
    e.place && `LOCATION:${icsText(e.place)}`, `DESCRIPTION:${icsText(`${e.date_text ? `Dates as announced: ${e.date_text}. ` : ''}They can be the main conference days or the whole event with workshops and tutorials. `)}${icsNote(e)}`, /^https?:/.test(e.link || '') && `URL:${e.link}`]);
}
const calButton = (label, run) => { const b = el('button', 'cal', 'Add to calendar'); b.setAttribute('aria-label', label); b.title = label; b.onclick = run; return b; };

function deadlineRow(e, d, now, lead) {
  const open = d.at * 1000 > now, row = el('div', 'dl' + (open ? '' : ' past') + (lead ? ' lead' : '')), t = el('time', '', localTime(d.at)), o = origTime(d);
  t.dateTime = new Date(d.at * 1000).toISOString();
  row.append(el('span', 'dl-l', dlLabel(d)), t);
  if (o) row.append(el('span', 'orig', `(${o})`));
  if (open && !lead) row.append(cd(d.at));
  if (open) row.append(calButton(`Add to your calendar: ${confName(e)}, ${dlLabel(d)}`, () => deadlineIcs(e, d)));
  if (d.note) row.append(el('span', 'dl-note', d.note));  // what this deadline is, in the source's own words
  return row;
}

// One conference. `side` says what the left column counts down to: the next deadline, or the conference itself.
function confCard(st, now, side) {
  const e = st.e, card = el('article', 'cf' + (cEv === e.id ? ' on' : '')), left = el('div', 'cf-side'), main = el('div', 'cf-main'), top = el('div', 'cf-top'), h = el('h3'), name = el('a', '', confName(e));
  card.id = 'cf-' + e.id; h.tabIndex = -1; h.id = 'cfh-' + e.id; card.setAttribute('aria-labelledby', h.id);
  // The name is a link to this conference's own address, which can be copied or opened in a new tab.
  name.href = '#conf?ev=' + encodeURIComponent(e.id); name.title = 'The address of this conference on AI Centre'; h.append(name);
  name.onclick = ev => { if (ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return; ev.preventDefault(); cEv = e.id; cJump = true; step(); renderConf(); };
  const lead = side === 'deadline' && st.next;
  if (lead) left.append(cd(st.next.at), el('span', 'cf-what', dlLabel(st.next)));
  else left.append(el('span', 'cf-state' + (st.on ? ' live' : ''), confTiming(st)), el('span', 'cf-what', st.open.length ? plural(st.open.length, 'open deadline') : st.coming.length ? 'Notification to come' : st.past.length ? 'Deadlines passed' : 'No deadline listed'));
  top.append(h);
  for (const [k, name, long] of [['core', 'CORE', 'CORE conference ranking'], ['ccf', 'CCF', 'China Computer Federation ranking']]) if (e.rank && e.rank[k]) {
    const b = el('span', 'rk', `${name} ${e.rank[k]}`); b.title = `${long}: ${e.rank[k]}`; top.append(b);
  }
  top.append(star('conf', e.title, redrawConf, 'cstar-' + e.id)); main.append(top);
  if (e.full_name && e.full_name !== e.title) main.append(el('div', 'cf-full', e.full_name));
  const where = el('div', 'cf-where'), days = el('span'); days.append(el('b', '', confDates(e)), e.place ? `, ${e.place}` : ''); where.append(days);
  if (e.date_text) days.title = `As announced: ${e.date_text}`;
  if (e.note) main.append(el('div', 'cf-note', e.note));
  if (st.start && !st.over) where.append(calButton(`Add to your calendar: the dates of ${confName(e)}`, () => datesIcs(e)));
  main.append(where);
  st.coming.forEach(d => main.append(deadlineRow(e, d, now, lead && d === st.next)));
  if (st.past.length) {
    const det = el('details', 'cf-past'); det.append(el('summary', '', plural(st.past.length, 'passed deadline')));
    st.past.forEach(d => det.append(deadlineRow(e, d, now))); main.append(det);
  }
  const foot = el('div', 'cf-foot');
  if (/^https?:/.test(e.link || '')) foot.append(ext(`Official site: ${host(e.link)}`, e.link, 'site'));
  if (e.tags && e.tags.length) foot.append(el('span', '', e.tags.map(tagName).join(', ')));
  if (e.from && e.from.length) foot.append(el('span', '', `From ${e.from.join(' and ')}`));
  // An entry checked by hand names the page it was checked against and the day.
  if (e.checked || e.official) {
    const c = el('span', 'checked', 'Checked by hand'); if (/^https?:/.test(e.official || '')) c.append(' on ', ext(host(e.official), e.official, 'site')); if (e.checked) c.append(`, ${dateWord(e.checked)}`);
    foot.append(c);
  }
  foot.append(copyButton('Copy link', () => here('#conf?ev=' + encodeURIComponent(e.id)), 'Link to this conference', 'cal'));
  main.append(foot);
  if (e.conflicts && e.conflicts.length) {
    const det = el('details', 'disagree'), fields = e.conflicts.map(c => c.field);
    det.append(el('summary', '', `Sources disagree on the ${fields.length > 1 ? fields.slice(0, -1).join(', ') + ' and ' + fields[fields.length - 1] : fields[0]}`));
    for (const c of e.conflicts) {
      const dlist = el('dl'); det.append(el('div', 'dis-f', c.field[0].toUpperCase() + c.field.slice(1)), dlist);
      for (const [name, value] of Object.entries(c.values || {})) dlist.append(el('dt', '', name), el('dd', '', value == null || value === '' ? 'not given' : String(value)));
    }
    // Most differences in dates are one list giving the main days and the other the whole span.
    if (fields.includes('dates')) det.append(el('p', '', 'A difference in dates is often not an error: one list can give the main conference days and the other the whole event with workshops and tutorials. Neither says which it gives.'));
    const p = el('p', '', 'The sources do not agree, and either can be out of date. Check the ');
    p.append(/^https?:/.test(e.link || '') ? ext('official site', e.link) : 'official site', ' before you rely on this.'); det.append(p); main.append(det);
  }
  card.append(left, main);
  return card;
}

// Draw the list again where it stands (a star, a passed deadline, more rows), without jumping back to the top.
function redrawConf() { const page = $('conf-page'), y = page.scrollTop, wy = scrollY; renderConf(); page.scrollTop = y; scrollTo(0, wy); }
function renderConf() {
  const page = $('conf-page'), now = Date.now(), all = confEvents(); page.replaceChildren(); page.scrollTop = 0;
  const head = el('div', 'pagehead'); head.append(heading('Conferences', 'conf-h')); page.append(head);
  if (!all.length) { page.append(el('p', 'empty', 'Conference dates and deadlines are not available yet.')); writeState(); land(); return; }
  // A link to one event, or a click on it elsewhere: make sure nothing hides it.
  const target = cJump && all.find(e => e.id === cEv);
  if (cJump && !target) cEv = null;
  if (target) {
    if (confState(target, now).over) { cMode = 'dates'; cEnded = true; }
    if (!confMatch(target)) { cTags = new Set(); cMine = false; }
    if (!confMatch(target)) { setQ(''); $('q').value = ''; routing = true; update(); routing = false; }  // only the search still hides it
    cShown = Infinity;
  }
  const again = () => { cShown = 60; renderConf(); }, bar = el('div', 'bar');
  bar.append(seg('Order', 'cmode', [['deadlines', 'Deadlines'], ['dates', 'Conferences by date']], cMode, v => { cMode = v; again(); }));
  const mine = el('button', 'chip' + (cMine ? ' on' : ''), '★ My venues'); mine.setAttribute('aria-pressed', cMine); mine.dataset.key = 'cmine';
  mine.title = 'Only the conference series you follow. The star on a conference follows its series.';
  mine.onclick = () => { cMine = !cMine; again(); }; bar.append(mine); page.append(bar);
  const count = new Map(); for (const e of all) for (const t of e.tags || []) count.set(t, (count.get(t) || 0) + 1);
  for (const t of [...cTags]) if (!count.has(t)) cTags.delete(t);
  if (count.size) {
    const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Field');
    const tag = (key, text, on, run) => { const c = el('button', 'chip' + (on ? ' on' : ''), text); c.setAttribute('aria-pressed', on); c.dataset.key = 'ctag:' + key; c.onclick = run; chips.append(c); };
    tag('', 'All fields', !cTags.size, () => { cTags = new Set(); again(); });
    // The lists use many fields once or twice: the ten commonest show, the rest on request or when picked.
    const order = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t), few = order.filter((t, k) => cAllTags || k < 10 || cTags.has(t));
    for (const t of few) tag(t, tagName(t), cTags.has(t), () => { if (cTags.has(t)) cTags.delete(t); else cTags.add(t); again(); });
    if (order.length > 10) {
      const more = el('button', 'chip plainbtn', cAllTags ? 'Fewer fields' : `${order.length - few.length} more fields`); more.dataset.key = 'ctags'; more.setAttribute('aria-expanded', cAllTags);
      more.onclick = () => { cAllTags = !cAllTags; redrawConf(); }; chips.append(more);
    }
    page.append(chips);
  }
  const states = all.filter(confMatch).map(e => confState(e, now)), byStart = (a, b) => (a.start || '9') < (b.start || '9') ? -1 : (a.start || '9') > (b.start || '9') ? 1 : confName(a.e).localeCompare(confName(b.e));
  const zone = ZONE, nOpen = states.reduce((n, s) => n + s.open.length, 0);
  tell(`${plural(states.length, 'conference')}, ${plural(nOpen, 'open deadline')}` + (q ? `, matching “${q}”` : '') + (cMode === 'dates' ? ', by date.' : '.'));
  page.append(el('p', 'hint', `${plural(nOpen, 'open deadline')} at ${plural(states.filter(s => s.open.length).length, 'conference')}`
    + (q ? `, matching “${q}”` : '') + `. Times are in your time zone${zone ? ` (${zone})` : ''}. In brackets is the same moment in the zone the deadline was set in: AoE is "anywhere on earth", UTC-12. `
    + 'Conference dates are the dates each source announces. They can be the main days or the whole event with workshops and tutorials, so check the official site.'));

  // On now and next: what is running, and what starts within 30 days.
  const soon = states.filter(s => s.on || (s.inDays != null && s.inDays <= 30)).sort((a, b) => b.on - a.on || byStart(a, b));
  if (soon.length) {
    const strip = el('div', 'strip'); section(page, 'On now and next'); page.append(strip);
    for (const s of soon) {
      const b = el('button', 'now' + (s.on ? ' live' : '')); b.dataset.key = 'now:' + s.e.id;
      b.append(el('span', 'cf-state' + (s.on ? ' live' : ''), s.on ? 'On now' : s.inDays === 1 ? 'Tomorrow' : `In ${s.inDays} days`), el('b', '', confName(s.e)), el('span', '', confDates(s.e)));
      if (s.e.place) b.append(el('span', '', s.e.place));
      b.onclick = () => { cEv = s.e.id; cJump = true; step(); renderConf(); }; strip.append(b);
    }
  }
  const lists = [];
  if (cMode === 'deadlines') {
    lists.push([`Upcoming deadlines`, states.filter(s => s.next).sort((a, b) => a.next.at - b.next.at || byStart(a, b)), 'deadline']);
    lists.push(['No open deadline, conference still to come', states.filter(s => !s.next && !s.over).sort(byStart), 'date']);
  } else {
    lists.push(['On now and coming up', states.filter(s => !s.over).sort(byStart), 'date']);
    if (cEnded) lists.push(['Ended', states.filter(s => s.over).sort((a, b) => -byStart(a, b)), 'date']);
  }
  let room = cEnded && cMode === 'dates' ? Infinity : cShown, shown = 0;  // the ended ones come last, so asking for them shows the whole list
  for (const [title, list, side] of lists) {
    if (!list.length) continue;
    section(page, `${title} (${list.length})`);
    const box = rove(el('div', 'cfs'), title); page.append(box);
    for (const s of list.slice(0, Math.max(0, room))) box.append(confCard(s, now, side));
    room -= list.length; shown += list.length;
  }
  if (room < 0) { const m = el('button', 'btn morebtn', `Show ${Math.min(60, -room)} more`); m.dataset.key = 'cmore'; m.onclick = () => { cShown += 60; redrawConf(); }; page.append(m); }
  // Well-known series with no coming edition in the sources: said plainly, so a missing conference is not a mystery.
  const series = ((data.conferences.series) || []).filter(confMatch);
  if (series.length) {
    section(page, `Next edition not announced yet (${series.length})`); shown += series.length;
    page.append(el('p', 'hint', 'Well-known series from a list kept by hand, with no coming edition in the sources. A series that is not on that list and has no coming edition does not appear at all. The year is the last edition known: the later of the year typed in that list and the last edition the sources hold. A series can be followed: its next edition shows on your Watchlist once a source lists it.'));
    const box = rove(el('div', 'cfs'), 'Series with no coming edition'); page.append(box);
    for (const s of series) {
      const row = el('div', 'cf series'), left = el('div', 'cf-side'), main = el('div', 'cf-main'), top = el('div', 'cf-top'), foot = el('div', 'cf-foot');
      left.append(el('span', 'cf-state', 'Not announced yet'), el('span', 'cf-what', s.last_year ? `Last edition known: ${s.last_year}` : 'No edition known'));
      top.append(el('h3', '', String(s.title)), star('conf', s.title, redrawConf, 'cstar-series-' + s.title)); main.append(top);
      if (s.full_name && s.full_name !== s.title) main.append(el('div', 'cf-full', s.full_name));
      if (/^https?:/.test(s.link || '')) foot.append(ext(`Site${s.last_year ? ` of the ${s.last_year} edition` : ''}: ${host(s.link)}`, s.link, 'site'));
      if (s.tags && s.tags.length) foot.append(el('span', '', s.tags.map(tagName).join(', ')));
      main.append(foot); row.append(left, main); box.append(row);
    }
  }
  if (!shown) page.append(el('p', 'empty', cMine && !follows.some(f => f.kind === 'conf') ? 'You follow no venue yet. Use ☆ next to a conference and its series appears here, on your Watchlist and first on the wallpaper.'
    : cMode === 'deadlines' && states.length ? 'No open deadline matches. Conferences by date shows the events themselves.' : 'No conference matches. Clear the search or the filters to see all of them.'));
  const ended = states.filter(s => s.over).length;
  if (cMode === 'dates' && ended && !cEnded) { const b = el('button', 'btn morebtn', `Show ${plural(ended, 'ended conference')}`); b.dataset.key = 'cended'; b.onclick = () => { cEnded = true; redrawConf(); }; page.append(b); }
  // Where this comes from, with the way to the full account.
  const c = data.conferences, note = el('p', 'hint foot', 'Dates and deadlines come from '), srcs = c.sources || [];
  srcs.forEach((s, k) => note.append(k ? (k === srcs.length - 1 ? ' and ' : ', ') : '', /^https?:/.test(s.url || '') ? ext(s.name, s.url) : s.name === 'hand-checked' ? `${s.events || 'some'} entries checked by hand on the official sites` : s.name,
    s.updated ? (s.name === 'hand-checked' ? ` (the latest on ${dateWord(s.updated)})` : ` (last changed ${dayS(s.updated)}, ${ago(s.updated)} ago)`) : ''));
  if (!srcs.length) note.append('public lists');
  note.append(c.fetched ? `, read ${ago(c.fetched)} ago. ` : '. ', 'Each card says which of them it comes from. Any of them can lag behind a change: confirm on the official site. ');
  const how = el('button', 'lnk', 'How this is put together'); how.onclick = () => openSources('methods'); note.append(how); page.append(note);
  writeState();
  if (target) { cJump = false; const card = $('cf-' + cEv); if (card) { card.scrollIntoView({ block: 'start' }); $('cfh-' + cEv).focus({ preventScroll: true }); } }
  else { cJump = false; land(); }
}
// From a Watchlist card or the map panel to one conference.
function openConf(id) { closePreview(); cEv = id || null; cJump = !!id; if (!id) wantFocus = 'conf-h'; step(); show('conf'); }
// What a followed conference shows: the edition with the next open deadline, or else the next one to be held.
function confFollowed(title) {
  const now = Date.now(), all = confEvents().filter(e => e.title === title).map(e => confState(e, now));
  const st = all.filter(s => s.next).sort((a, b) => a.next.at - b.next.at)[0] || all.filter(s => !s.over).sort((a, b) => (a.start || '9') < (b.start || '9') ? -1 : 1)[0] || all.sort((a, b) => (b.e.year || 0) - (a.e.year || 0))[0];
  const near = st && st.next && st.next.at - now / 1000 < 14 * DAY;
  const series = !st && ((data.conferences && data.conferences.series) || []).find(s => s.title === title);
  return { st, near, text: series ? `Next edition not announced yet${series.last_year ? `. Last edition known: ${series.last_year}` : ''}.` : !st ? 'Not in the conference data right now.'
    : st.next ? `${dlLabel(st.next)} ${countdown(st.next.at, now)}` : `${confTiming(st)}. ${confDates(st.e)}` };
}
function confFollowCard(f) {
  const { st, near, text } = confFollowed(f.name), c = el('div', 'fcard'), top = el('div', 'row'), name = el('button', 'name', st ? confName(st.e) : f.name);
  name.onclick = () => openConf(st && st.e.id);
  top.append(name, el('span', 'kindl', 'Conference'), star('conf', f.name, renderWatch, 'fstar')); c.append(top);
  if (st && st.next) {
    const mid = el('div', 'row'), t = el('time', 'kindl wrap', localTime(st.next.at)), left = cd(st.next.at); t.dateTime = new Date(st.next.at * 1000).toISOString();
    mid.append(el('span', 'dl-l', dlLabel(st.next)));
    // Inside 14 days the countdown is marked, the way other cards mark what is new.
    if (near) { const due = el('span', 'new due'); due.title = 'This deadline is within 14 days'; due.append(left); mid.append(due); } else mid.append(left);
    c.append(mid, t);
  } else c.append(el('span', 'kindl wrap', text));
  if (st) c.append(el('span', 'kindl wrap', `${confDates(st.e)}${st.e.place ? `, ${st.e.place}` : ''}`));
  return c;
}
// Countdowns tick while they are on screen. When a deadline passes, the list is drawn again so it moves down.
setInterval(() => {
  if (view !== 'conf' && view !== 'watch') return;
  let passed = false;
  for (const t of document.querySelectorAll('[data-at]')) { const text = countdown(+t.dataset.at); if (t.textContent !== text) t.textContent = text; if (text === 'passed') passed = true; }
  if (passed && !document.querySelector('dialog[open]')) { if (view === 'conf') redrawConf(); else if (!wEntity) renderWatch(); }
}, 1000);

// ---------- Sources: where everything comes from and how fresh it is ----------
let sSec = 'list', sSort = 'status', sDir = -1, sArea = 'All', sStat = 'all', sJump = null;
const HOW = { feed: 'Feed', page: 'Web page', api: 'API' };
// Working: it answered and holds items. Quiet: it answered but has had nothing new. Failing: it did not answer.
function sourceStatus(s) {
  if (s.error) return { k: 'bad', rank: 2 + Math.min(s.fails || 1, 99) / 100, text: `Failing${s.fails > 1 ? `, ${s.fails} runs` : ''}`, long: `Did not answer${s.fails > 1 ? ` on the last ${s.fails} runs` : ' on the last run'}` };
  if (s.count) return { k: 'ok', rank: 0, text: 'Working' };
  const d = s.newest ? Math.floor((data.generated - s.newest) / DAY) : null;
  return { k: 'quiet', rank: 1 + Math.min(d || 14, 999) / 1000, text: d != null ? `Quiet for ${plural(d, 'day')}` : 'Quiet: nothing in 14 days',
    long: s.found === 0 && s.how === 'page' ? 'It answered, but no link on the page fitted the pattern for posts: the page may have changed, which is not the same as nothing new'
      : s.only_ai ? 'It answered, but nothing it listed in the last 14 days passed the AI word filter' : s.only ? `It answered, but nothing it listed in the last 14 days passed its subject filter (${onlyText(s)})` : s.how === 'page' ? 'It answered, but no post on the page is dated in the last 14 days' : 'It answered, but listed nothing dated in the last 14 days',
    ...(s.found === 0 && s.how === 'page' && { text: 'Quiet: no post matched' }) };
}
const whenText = ts => `${whenS(ts)} ${zoneS()}`.trim();
const agoLong = ts => ts ? `${ago(ts)} ago` : 'not known';
const sourceText = s => `${s.name} ${s.category} ${s.org || ''} ${HOW[s.how] || ''} ${host(s.url || '')} ${s.error || ''} ${s.only_ai ? 'AI posts only filter' : ''} ${s.only ? `subject filter ${onlyText(s)}` : ''}`;
// A source read for one subject: what is kept from it, in the words the data gives.
const onlyText = s => typeof s.only === 'string' ? s.only : 'posts on one subject';
// A span of time in words: "4 days 14 hours".
const span = s => { const d = Math.floor(s / DAY), h = Math.round(s % DAY / 3600); return d ? plural(d, 'day') + (h ? ' ' + plural(h, 'hour') : '') : h ? plural(h, 'hour') : plural(Math.max(1, Math.round(s / 60)), 'minute'); };
// The collection history as a sentence, from the run times in the data. Said only when they are recorded.
function runsText() {
  // The record can be short of the truth: it keeps the last 60 runs, and it was started from the data already held,
  // where a run shows only if at least three items were first collected in it.
  const early = !(data.since && runs.length && runs[0] - data.since > 60) ? '' : runs.length >= 60 ? ' The record keeps the last 60 runs, so it starts after collecting began.'
    : ' The record is not whole: it starts after collecting began, and an early run that collected fewer than three new items left no trace in it.';
  if (runs.length < 2) return runs.length ? 'One collection run is on record, so nothing can be said about how often it runs.' + early : '';
  const steps = runs.slice(1).map((t, k) => t - runs[k]).sort((a, b) => a - b), mid = steps[Math.floor(steps.length / 2)], big = gaps.filter(([a]) => a >= runs[0]).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
  return `As far as recorded, the last ${runs.length} collection runs go back to ${whenText(runs[0])}. Half of them came within ${span(mid)} of the one before. `
    + (big.length ? `${big.length === 1 ? 'Once' : `${big.length} times`} collecting stopped for more than 12 hours: the longest gap is ${span(big[0][1] - big[0][0])}, from ${whenS(big[0][0])} to ${whenS(big[0][1])}. Days in such a gap are marked incomplete.`
      : 'No two of them are more than 12 hours apart.') + early;
}

function renderSourcesTab() {
  for (const b of $('src-sec').children) { const on = b.dataset.sec === sSec; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  $('src-list').hidden = sSec !== 'list'; $('src-methods').hidden = sSec !== 'methods'; $('src-about').hidden = sSec !== 'about';
  const all = data.sources, read = all.filter(s => s.ok_at), answered = all.filter(s => !s.error).length, sum = $('src-sum');
  const oldest = read.reduce((a, s) => !a || s.ok_at < a.ok_at ? s : a, null), newest = read.reduce((a, s) => !a || s.ok_at > a.ok_at ? s : a, null);
  sum.textContent = `${all.length} sources. Last collected ${whenText(data.generated)} (${ago(data.generated)} ago). ${answered} of ${all.length} answered`
    + (!oldest ? '.' : newest.ok_at - oldest.ok_at < 600 ? ', all on that run.' : `. The oldest read is ${ago(oldest.ok_at)} old (${oldest.name}), the newest ${ago(newest.ok_at)}.`);
  needWeek(() => { if (view === 'sources') renderSourcesTab(); });
  if (sSec === 'list') sourcesList($('src-list'), all); else fillMethods();
  writeState(); land();
}

function sourcesList(box, all) {
  box.replaceChildren();
  const stat = new Map(all.map(s => [s, sourceStatus(s)])), n = k => all.filter(s => stat.get(s).k === k).length;
  const chips = (label, name, options, current, set) => {
    const g = el('div', 'chips'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
    for (const [value, text, c] of options) {
      const b = el('button', 'chip' + (value === current ? ' on' : '')); if (c) b.append(dot(c)); b.append(text);
      b.setAttribute('aria-pressed', value === current); b.dataset.key = `${name}:${value}`; b.onclick = () => { set(value); renderSourcesTab(); }; g.append(b);
    }
    return g;
  };
  // A link to one source: make sure no filter hides it.
  const jump = sJump && all.find(s => s.name === sJump);
  if (jump) { sStat = 'all'; sArea = 'All'; if (!found(jump, sourceText)) { setQ(''); $('q').value = ''; routing = true; update(); routing = false; } }
  const nAI = all.filter(s => s.only_ai).length, nOnly = all.filter(s => s.only).length;
  box.append(chips('Status', 'sstat', [['all', `All ${all.length}`], ['ok', `Working ${n('ok')}`], ['quiet', `Quiet ${n('quiet')}`], ['bad', `Failing ${n('bad')}`], ...(nAI ? [['ai', `AI filter ${nAI}`]] : [])], sStat, v => { sStat = v; }),
    chips('Area', 'sarea', [['All', 'All areas'], ...cats.map(c => [c, c, c])], sArea, v => { sArea = v; }));
  const list = all.filter(s => (sStat === 'all' || (sStat === 'ai' ? s.only_ai : stat.get(s).k === sStat)) && (sArea === 'All' || s.category === sArea) && found(s, sourceText));
  const value = { name: s => s.name.toLowerCase(), area: s => cats.indexOf(s.category), how: s => HOW[s.how] || '~', org: s => (s.org || '~').toLowerCase(), count: s => s.count || 0,
    newest: s => s.newest || 0, read: s => s.ok_at || 0, status: s => stat.get(s).rank }[sSort];
  list.sort((a, b) => { const x = value(a), y = value(b); return (x < y ? -1 : x > y ? 1 : 0) * sDir || a.name.localeCompare(b.name); });
  tell(`${plural(list.length, 'source')}` + (q ? ` matching “${q}”` : '') + `, sorted by ${sSort}, ${sDir > 0 ? 'rising' : 'falling'}.`);
  box.append(el('p', 'hint', `${plural(list.length, 'source')}` + (q ? ` matching “${q}”` : '') + '. Click a column to sort by it. "Items" is how many are held from the last 14 days. "Newest item" is the latest publication date among them and "Last read" is when the source last answered, both in your time zone. '
    + (nAI ? `"AI only" marks the ${nAI} general sources from which only posts with an AI word in the title or summary are kept: for them, "Quiet" can mean that nothing matched. ` : '')
    + (nOnly ? `"Only" marks ${nOnly === 1 ? 'the one source' : `the ${nOnly} sources`} read for a single subject, with what is kept. ` : '')
    + 'A date with no time of day means the source gave only the day. '
    + (all.some(s => s.limit) ? 'A number after "up to" is the most items taken from that source in one run. ' : '') + 'Follow a source with ☆ and what it publishes joins your Watchlist feed.'));
  const wrap = el('div', 'tablewrap'), table = el('table', 'srcs'), thead = el('thead'), hr = el('tr'), body = el('tbody'); body.dataset.rove = '';
  const colsDef = [['name', 'Source', 1], ['area', 'Area', 1], ['how', 'Read as', 1], ['org', 'Organisation', 1], ['count', 'Items', -1], ['newest', 'Newest item', -1], ['read', 'Last read', -1], ['status', 'Status', -1]];
  for (const [key, label, first] of colsDef) {
    const th = el('th', 'c-' + key), b = el('button', '', label); th.scope = 'col'; b.dataset.key = 'ssort:' + key;
    if (sSort === key) { th.setAttribute('aria-sort', sDir > 0 ? 'ascending' : 'descending'); b.append(el('span', 'arrow', sDir > 0 ? ' ▲' : ' ▼')); }
    b.title = `Sort by ${label.toLowerCase()}`;
    b.onclick = () => { if (sSort === key) sDir = -sDir; else { sSort = key; sDir = first; } renderSourcesTab(); };
    th.append(b); hr.append(th);
  }
  thead.append(hr); table.append(thead, body);
  const stampCell = (cls, ts, none, vague) => { const td = el('td', cls + ' num');
    if (ts && vague) { const t = timeEl(ts, looseDay(vague)); t.title = `${looseDay(vague)} (${ago(ts)} ago). ${looseWhy(vague)}.`; td.append(t, el('span', 'ago', `${ago(ts)} ago`)); }
    else if (ts) td.append(timeEl(ts, whenS(ts)), el('span', 'ago', `${ago(ts)} ago`)); else td.textContent = none; return td; };
  // The newest item of a source, when its source gave only the day (or the month): then no time of day is shown.
  const vagueNewest = new Map();
  for (const i of data.items) if (loose(i)) for (const name of [i.source, ...(i.also || [])]) vagueNewest.set(`${name}|${i.date}`, i);
  for (const s of list) {
    const st = stat.get(s), tr = el('tr', st.k + (jump === s ? ' on' : '')), name = el('td', 'c-name'), area = el('td', 'c-area', s.category), org = el('td', 'c-org'), state = el('td', 'c-status');
    name.append(star('source', s.name, null, 'sstar'), dot(s.category), ' ', /^https?:/.test(s.url || '') ? ext(s.name, s.url) : s.name);
    // The filters that decide what is kept from this source, said on its row.
    if (s.only_ai) { const t = el('span', 'tagf', 'AI only'); t.title = 'Only posts with an AI word in the title or summary are kept from this source'; name.append(' ', t); }
    if (s.only) { const t = el('span', 'tagf wrapf', `only ${onlyText(s)}`); t.title = `A subject filter: from this source only ${onlyText(s)} are kept`; name.append(' ', t); }
    if (s.limit) { const t = el('span', 'tagf', `up to ${s.limit}`); t.title = `At most ${s.limit} items are taken from this source in one run`; name.append(' ', t); }
    if (s.error) name.append(el('div', 'err', s.error));
    if (s.org && isEntity(s.org)) { const b = el('button', 'lnk', s.org); b.onclick = () => openEntity(s.org); org.append(b); } else org.textContent = s.org || '';
    const pill = el('span', 'pill ' + st.k, st.text); if (st.long) pill.title = st.long; state.append(pill);
    tr.append(name, area, el('td', 'c-how', HOW[s.how] || ''), org, el('td', 'c-count num', s.count || 0), stampCell('c-newest', s.newest, '', vagueNewest.get(`${s.name}|${s.newest}`)), stampCell('c-read', s.ok_at, 'never'), state);
    body.append(tr);
  }
  wrap.append(table); box.append(wrap);
  if (!list.length) box.append(el('p', 'empty', q ? `No source matches “${q}”. Clear the search or the filters.` : 'No source matches. Clear the filters.'));

  // What does not come from the list above, each with its own age.
  section(box, 'Collection runs and other inputs'); const inputs = el('div', 'inputs'); box.append(inputs);
  const input = (title, ...lines) => { const d = el('div', 'input'); d.append(el('b', '', title)); for (const l of lines) { if (!l || (Array.isArray(l) && !l.length)) continue; const p = el('p'); p.append(...[].concat(l)); d.append(p); } inputs.append(d); };
  const pm = data.papermap, cf = data.conferences, named = re => all.filter(s => re.test(s.name)), ageOf = l => { const t = Math.max(0, ...l.map(s => s.ok_at || 0)); return t ? `last read ${ago(t)} ago` : 'not read yet'; };
  const held = l => l.reduce((a, s) => a + (s.count || 0), 0), failing = l => l.some(s => s.error) ? ` ${plural(l.filter(s => s.error).length, 'source')} failing.` : '';
  input('Collection runs', runsText() || 'When the collector ran is not recorded in this data.', `Collecting began ${whenText(data.since || data.generated)}. Days before that, and days with a gap, are incomplete.`);
  if (week) input('New papers of the week', [ext((week.source || {}).name || 'arXiv', (week.source || {}).url || 'https://arxiv.org/'), `: ${week.papers.length.toLocaleString()} papers in the AI categories from the last ${week.days || 7} days. ${week.fetched ? `Read ${ago(week.fetched)} ago (${whenText(week.fetched)}).` : 'When it was read is not recorded.'}`],
    week.complete === false ? `Not complete: ${week.note || 'the collector could not read the whole listing.'}` : week.complete === true ? 'The collector read the listing to its end.' : '');
  else input('New papers of the week', weekFailed ? 'The list from arXiv could not be loaded. The Papers tab shows the papers Paperscape has placed in its stead.' : 'Loading…');
  if (pm && pm.papers && pm.papers.length) { const ds = pm.papers.map(p => p.date); input('Paper map', [ext((pm.source || {}).name || 'Paperscape', (pm.source || {}).url || 'https://paperscape.org/'),
    `: where ${pm.papers.length.toLocaleString()} new AI papers, listed there from ${dayS(Math.min(...ds), 'UTC')} to ${dayS(Math.max(...ds), 'UTC')}, sit on its map of arXiv. ${pm.fetched ? `Fetched ${ago(pm.fetched)} ago (${whenText(pm.fetched)}).` : 'When it was fetched is not recorded.'}`],
    week ? `It has placed ${week.papers.filter(p => onMap.has(p.arxiv)).length.toLocaleString()} of the ${week.papers.length.toLocaleString()} papers in the week's list.` : ''); }
  else input('Paper map', 'Not available right now.');
  if (cf && (cf.sources || []).length) input('Conference dates and deadlines', ...cf.sources.map(s => [/^https?:/.test(s.url || '') ? ext(s.name, s.url) : s.name,
    s.name === 'hand-checked' ? `: ${s.events ? plural(s.events, 'entry').replace('entrys', 'entries') : 'entries'} checked by hand on the conferences' own sites${s.updated ? `, the latest on ${dateWord(s.updated)}` : ''}. Each card names the page and the day.`
      : `${s.license ? `, ${s.license} licence` : ''}. ${s.updated ? `Its data was last changed ${ago(s.updated)} ago (${whenText(s.updated)}).` : 'When its data last changed is not known.'}`
    + (s.fetched && s.name !== 'hand-checked' ? ` Read ${ago(s.fetched)} ago.` : '')]),
    (() => { const dated = cf.sources.filter(s => s.updated && s.name !== 'hand-checked').sort((a, b) => a.updated - b.updated); return dated.length > 1 && dated[1].updated - dated[0].updated > 7 * DAY
      ? `${dated[0].name} is the older list: where the lists differ, it is the likelier one to be out of date.` : []; })(),
    `${plural((cf.events || []).length, 'event')} after merging${(cf.series || []).length ? `, and ${cf.series.length} series from the hand-kept list with no coming edition` : ''}${cf.fetched ? `. The older read was ${ago(cf.fetched)} ago (${whenText(cf.fetched)})` : ''}.`);
  else input('Conference dates and deadlines', 'Not available yet.');
  const ax = named(/alphaxiv/i), hf = named(/hugging face papers/i), bs = named(/\(Bluesky\)$/);
  // How fresh the vote counts are: each carries the time it was read, when the data records it.
  const reads = re => data.items.filter(i => i.kind === 'paper' && re.test(i.source) && i.score_at).map(i => i.score_at), readAges = re => { const t = reads(re); return t.length ? ` The counts shown were read between ${ago(Math.max(...t))} and ${ago(Math.min(...t))} ago.` : ''; };
  input('Paper votes', ax.length ? [ext('alphaXiv', 'https://www.alphaxiv.org/'), `: ${plural(held(ax), 'paper')} held, ${ageOf(ax)}.${failing(ax)}${readAges(/alphaxiv/i)}`] : 'alphaXiv is not on the list.',
    hf.length ? [ext('Hugging Face', 'https://huggingface.co/papers'), `: ${plural(held(hf), 'paper')} held, ${ageOf(hf)}.${failing(hf)}${readAges(/hugging face/i)}`] : 'Hugging Face is not on the list.',
    'A count is what it was the last time the collector read it, which is said beside each count. A paper on a site\'s list is read on every run. One that has left the list is read again from its own page, a limited number per run, the stalest first.');
  input('Posts', bs.length ? [ext('Bluesky', 'https://bsky.app/'), `: ${plural(bs.length, 'account')}, ${plural(held(bs), 'post')} held, ${ageOf(bs)}.${failing(bs)}`] : 'No Bluesky accounts on the list.', 'A like count is what it was when the post was last among the latest posts read from its account.');
  input('Briefing', data.briefing ? `Written by an AI model from the headlines${data.briefing_at ? `, ${ago(data.briefing_at)} ago (${whenText(data.briefing_at)})` : ''}. It can be wrong.` : 'No written briefing right now. When there is one, an AI model wrote it from the headlines.');
  if (jump) { sJump = null; const row = body.querySelector('tr.on'); if (row) row.scrollIntoView({ block: 'center' }); }
}
// The parts of "How it is put together" that are counts or times: read from the data, so the words stay true of it.
function fillMethods() {
  const all = data.sources, n = how => all.filter(s => s.how === how).length, set = (id, text) => { const e = $(id); if (e && text) e.textContent = text; };
  set('m-how', `${n('feed')} through the feed they publish for programs, ${n('page')} by reading their web page and ${n('api')} through a public data address`);
  set('m-runs', runsText() || 'When the collector ran is not recorded in this data.');
  set('m-ai', String(all.filter(s => s.only_ai).length));
  const only = all.filter(s => s.only);
  set('m-only', only.length ? `${only.length === 1 ? 'One source is' : `${only.length} sources are`} read for a single subject, marked "only" in the Sources table: ${only.map(s => `${s.name} (${onlyText(s)})`).join('; ')}.` : ' ');
  const dg = digestDays();
  set('a-digest', dg == null ? '' : dg ? `Right now it holds ${plural(dg, 'day')}.` : 'Right now it holds no day: none of the days kept so far was collected whole.');
  set('m-week', week ? `Right now it holds ${week.papers.length.toLocaleString()} papers, read ${whenText(week.fetched)}${week.complete === false ? ', and it is not complete' : week.complete === true ? ', and the collector read the listing to its end' : ''}.` : '');
}
function openSources(sec) { closePreview(); sSec = sec; wantFocus = 'src-h'; step(); show('sources'); }
function openSource(name) { closePreview(); sSec = 'list'; sJump = name; step(); show('sources'); }
for (const b of $('src-sec').children) b.onclick = () => { sSec = b.dataset.sec; step(); renderSourcesTab(); };
$('about-src').onclick = () => openSources('list'); $('about-how').onclick = () => openSources('methods');

const VIEWS = { map: 'view-map', screen: 'grid', daily: 'view-daily', watch: 'view-watch', papers: 'view-papers', conf: 'view-conf', sources: 'view-sources' };
function show(v) {
  view = v;
  for (const [name, id] of Object.entries(VIEWS)) {
    const t = $('tab-' + name), on = name === v;
    $(id).hidden = !on; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
    // On a narrow screen the tabs can be one row that scrolls sideways: bring the open one into it, without moving the page.
    if (on) { const row = t.parentElement; row.scrollLeft = t.offsetLeft - (row.clientWidth - t.offsetWidth) / 2; }
  }
  tabEdges();
  if (v === 'map') drawMap(); else if (v === 'daily') renderDaily(); else if (v === 'watch') { renderWatch(); seenWatch(); }
  else if (v === 'papers') renderPapersTab(); else if (v === 'conf') renderConf(); else if (v === 'sources') renderSourcesTab(); else writeState();
  renderFound();
}

// The view lives in the address bar, so a copied link reopens the same picture. Opening a tab, a name, a paper, a
// conference, a day or a preview adds a step to the browser's history, so Back retraces them; filters, sorting
// and typing change the address in place. `kind` says what a step was for: the map panel's Back and closing a
// preview go back over their own step.
let stepNext = '', written = location.hash;
const step = (kind = 'go') => { stepNext = kind; };
function writeState() {
  if (!view || routing) return;  // routing: the old view is still set, and writing it would replace the address just asked for
  const p = new URLSearchParams(), paper = picked && picked.type === 'paper' && mapPts.find(x => x.id === picked.id);
  if (lens !== 'news') p.set('lens', lens);
  if (win !== WIN[lens]) p.set('days', win);
  if (cat !== 'All') p.set('area', cat);
  if (FIELDS.includes(field)) p.set('field', field);
  if (q) p.set('q', q);
  if (view === 'map' && picked && picked.type === 'topic') p.set('topic', picked.term);
  if (view === 'map' && paper) p.set('paper', paper.arxiv);
  if (pv && (byId[pv.item.id] || pv.item.fromList)) p.set('item', pv.item.id);
  if (view === 'papers') {
    if (pList !== 'trending') p.set('list', pList);
    if (pSort[pList] !== PSORT[pList]) p.set('sort', pSort[pList]);
    if (pInsts.size) p.set('inst', [...pInsts].join('|'));
    if (pList === 'trending' && pDays !== 7) p.set('trend', pDays);
    if (pMine) p.set('mine', 1);
    if (field === 'none') p.set('field', 'none');
    if (pList === 'all' && pPage) p.set('page', pPage + 1);
  }
  if (view === 'conf') {
    if (cMode !== 'deadlines') p.set('mode', cMode);
    if (cTags.size) p.set('tags', [...cTags].join(','));
    if (cMine) p.set('mine', 1);
    if (cEnded && cMode === 'dates') p.set('ended', 1);
    if (cEv) p.set('ev', cEv);
  }
  if (view === 'sources') {
    if (sSec !== 'list') p.set('s', sSec);
    if (sSec === 'list' && (sSort !== 'status' || sDir !== -1)) { p.set('sort', sSort); p.set('dir', sDir > 0 ? 'asc' : 'desc'); }
    if (sSec === 'list' && sArea !== 'All') p.set('in', sArea);
    if (sSec === 'list' && sStat !== 'all') p.set('status', sStat);
  }
  if (view === 'watch' && wEntity) p.set('e', wEntity);
  if (view === 'watch' && !wEntity && wType !== 'all') p.set('type', wType);
  if (view === 'watch' && !wEntity && wFeed !== 'all') p.set('feed', wFeed);
  if (view === 'daily' && dEnt) p.set('ent', dEnt); else if (view === 'daily' && dFind) p.set('find', dFind);
  else if (view === 'daily' && dSpan) p.set('span', dSpan); else if (view === 'daily' && dDay) p.set('day', dDay);
  const rest = p.toString(), url = '#' + view + (rest ? '?' + rest : ''), kind = stepNext, st = history.state || {};
  stepNext = ''; written = url;
  if (url === location.hash) return;
  if (kind) history.pushState({ n: (st.n || 0) + 1, k: kind }, '', url); else history.replaceState(history.state, '', url);
}
function readState() {
  const [v0, rest = ''] = location.hash.slice(1).split('?'), p = new URLSearchParams(rest), inc = linkInterests(p);
  // #foryou is the Watchlist at its For you section. A link that carries interests opens there too, and asks.
  const v = v0 === 'foryou' || inc ? 'watch' : v0;
  if (inc) incoming = inc;
  if (v0 === 'foryou' || inc) wantFocus = inc ? 'import-h' : 'you-h';
  lens = p.get('lens') === 'papers' ? 'papers' : 'news';
  win = wins[lens] = [1, 3, 7, 14].includes(+p.get('days')) ? +p.get('days') : WIN[lens];
  cat = cats.includes(p.get('area')) ? p.get('area') : 'All';
  field = FIELDS.includes(p.get('field')) || (v === 'papers' && p.get('field') === 'none') ? p.get('field') : 'All';
  setQ(p.get('q')); $('q').value = q;
  setLens(lens);
  wEntity = v0 === 'foryou' || inc ? null : p.get('e'); wType = TYPES.some(([t]) => t === p.get('type')) ? p.get('type') : 'all'; wFeed = p.get('feed') || 'all'; wShown = 30;
  dDay = DAYRE.test(p.get('day') || '') ? p.get('day') : null; dFind = (p.get('find') || '').toLowerCase(); dEnt = p.get('ent') || ''; dSpan = p.get('span') in SPANS ? p.get('span') : '';
  if (v === 'daily' && q && !dFind && !dEnt && !dDay && !dSpan) dFind = q;  // a search with no day: search every day, as the tab does
  pList = p.get('list') === 'all' ? 'all' : 'trending'; pSort = { ...PSORT }; if (v === 'papers' && (p.get('sort') in { votes: 1, new: 1 } || (pList === 'trending' && p.get('sort') === 'listed'))) pSort[pList] = p.get('sort');
  pInsts = new Set(v === 'papers' ? (p.get('inst') || '').split('|').filter(Boolean) : []); pDays = p.get('trend') === '14' ? 14 : 7; pMine = v === 'papers' && p.get('mine') === '1';
  pPage = Math.max(0, (parseInt(p.get('page'), 10) || 1) - 1); pShown = PAGE;
  cMode = p.get('mode') === 'dates' ? 'dates' : 'deadlines'; cTags = new Set((p.get('tags') || '').split(',').filter(Boolean)); cMine = v === 'conf' && p.get('mine') === '1';
  cEnded = p.get('ended') === '1'; cEv = p.get('ev'); cJump = !!cEv; cShown = 60;
  sSec = ['methods', 'about'].includes(p.get('s')) ? p.get('s') : 'list'; sArea = cats.includes(p.get('in')) ? p.get('in') : 'All';
  sStat = ['ok', 'quiet', 'bad', 'ai'].includes(p.get('status')) ? p.get('status') : 'all';
  const col = v === 'sources' && ['name', 'area', 'how', 'org', 'count', 'newest', 'read', 'status'].includes(p.get('sort')) ? p.get('sort') : null;
  sSort = col || 'status'; sDir = col ? (p.get('dir') === 'asc' ? 1 : -1) : -1;
  return { view: VIEWS[v] ? v : 'map', topic: p.get('topic'), paper: p.get('paper'), item: p.get('item') };
}
// The item an address names. `ax:` and an arXiv number is a paper from the week's list that no source carries.
function linkedItem(id) {
  if (!id) return null;
  if (/^ax:/.test(id)) { const p = weekBy.get(id.slice(3)) || onMap.get(id.slice(3)); return p ? listedItem(p) : null; }
  const i = byId[id];
  return i ? (i.kind === 'paper' && paperOf.get(id)) || i : null;
}
// The picked topic or paper and the open preview, as an address asks for them. Run after the view is drawn; adds no step.
function applyLink(s) {
  if (s.view === 'map') {
    const paper = s.paper && mapPts.find(x => x.arxiv === s.paper);
    const want = s.topic && mapNodes.some(n => n.term === s.topic) ? { type: 'topic', term: s.topic } : paper ? { type: 'paper', id: paper.id } : null;
    if (!samePick(want, picked)) pick(want, 'pop');
  }
  const item = linkedItem(s.item);
  // A paper of the week that is not on the map: the list has to arrive first.
  if (s.item && !item && /^ax:/.test(s.item) && !week && !weekFailed) return needWeek(() => { if (!pv && location.hash.includes('item=' + encodeURIComponent(s.item))) applyLink(s); });
  // The list the preview steps through: the trending papers for a paper, the wire for the rest.
  if (item) { if (!(pv && pv.item.id === item.id)) openPreview(item, item.kind === 'paper' ? rankedPapers() : live.filter(match), false); } else if (pv) closePreview();
}
const press = (group, on) => [...$(group).children].forEach(b => { b.classList.toggle('on', b === on); b.setAttribute('aria-pressed', b === on); });
$('tab-map').onclick = () => { step(); show('map'); }; $('tab-screen').onclick = () => { step(); show('screen'); };
// A search typed elsewhere carries over to the Daily tab as a search of every day. A second click there goes back to the day.
$('tab-daily').onclick = () => { if (view === 'daily') dFind = dEnt = dSpan = ''; else if (q) { dFind = q; dEnt = dSpan = ''; } step(); show('daily'); };
$('tab-watch').onclick = () => { if (view === 'watch') wEntity = null; step(); show('watch'); };
$('tab-papers').onclick = () => { step(); show('papers'); };
$('tab-conf').onclick = () => { if (view === 'conf') cEv = null; step(); show('conf'); };
$('tab-sources').onclick = () => { if (view === 'sources') sSec = 'list'; step(); show('sources'); };
// When the row of tabs scrolls, the side with more tabs fades out, to show there is more.
const tabRow = $('tab-map').parentElement;
function tabEdges() { tabRow.classList.toggle('more-l', tabRow.scrollLeft > 2); tabRow.classList.toggle('more-r', tabRow.scrollLeft + tabRow.clientWidth < tabRow.scrollWidth - 2); }
tabRow.addEventListener('scroll', tabEdges, { passive: true }); addEventListener('resize', tabEdges);
// The tabs are one Tab stop: the arrow keys, Home and End move between them, Enter or Space opens one.
$('tab-map').parentElement.addEventListener('keydown', e => {
  const tabs = [...e.currentTarget.children], k = tabs.indexOf(document.activeElement);
  const to = { ArrowRight: k + 1, ArrowLeft: k - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (k < 0 || to === undefined) return;
  e.preventDefault(); tabs[(to + tabs.length) % tabs.length].focus();
});
// Back and Forward, an in-page link, or an address pasted into an open tab change only the part after #: show what
// it asks for. When just the picked topic or paper or the open preview differs, the view stays as it is drawn and
// only those change, so closing a preview does not lose your place in a list.
const PICKS = ['topic', 'paper', 'item'];
const split = hash => { const [v, rest = ''] = hash.slice(1).split('?'); return [v, new URLSearchParams(rest)]; };
const sansPicks = hash => { const [v, p] = split(hash); PICKS.forEach(k => p.delete(k)); p.sort(); return `${v}?${p}`; };
addEventListener('hashchange', () => {
  if (!data || location.hash === written) return;
  const light = !!view && sansPicks(location.hash) === sansPicks(written), [v, p] = split(location.hash);
  written = location.hash; stepNext = '';
  if (light) return applyLink({ view: v, topic: p.get('topic'), paper: p.get('paper'), item: p.get('item') });
  closePreview(); picked = null; const s = readState(); routing = true; update(); routing = false; show(s.view); applyLink(s);
});
for (const b of $('lens').children) b.onclick = () => { setLens(b.dataset.lens); drawMap(); };
for (const b of $('window').children) b.onclick = () => { win = wins[lens] = +b.dataset.days; press('window', b); drawMap(); };
$('zin').onclick = () => d3.select('#map').transition().duration(250).call(zoomer.scaleBy, 1.6);
$('zout').onclick = () => d3.select('#map').transition().duration(250).call(zoomer.scaleBy, 1 / 1.6);
$('zfit').onclick = () => d3.select('#map').transition().duration(350).call(zoomer.transform, home);
$('detail-close').onclick = unpick;
// Phones fire resize as the address bar slides in and out while you scroll. The board keeps its size then,
// so only a real change of size redraws the map.
let resized; addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => {
  const r = $('map').getBoundingClientRect();
  if (view === 'map' && data && `${r.width}x${r.height}` !== drawn) drawMap();
}, 200); });

// Everything that follows the area filter and the search box.
let lastFilter = null, routing = false;  // routing: the view is about to be drawn anyway, so update() leaves it alone
function update() {
  shown = 200;
  const items = live.filter(match);
  // The chart counts every item, a paper's second copy too, so its bars equal the Daily tab's counts.
  renderTiles(); renderWire(items); renderStories(); renderMovers(); renderPapers(); renderSocial(); renderDays(data.items.filter(match)); renderHeat(items);
  $('clear').hidden = cat === 'All' && !q;
  // Say what a search or an area filter found. The Daily tab says what its own search found.
  const f = cat + '|' + q;
  if (lastFilter !== null && f !== lastFilter && !['daily', 'papers', 'conf', 'sources'].includes(view)) announce(q || cat !== 'All'
    ? `${items.length} ${items.length === 1 ? 'item matches' : 'items match'}${q ? ` “${q}”` : ''}${cat !== 'All' ? ` in ${cat}` : ''} in the last 14 days. The bar under the header counts every tab.` : `Filter cleared. ${items.length} items.`);
  lastFilter = f;
  writeState(); renderFound();
  if (view === 'watch' && !wEntity && !routing) renderWatch();
  // On these three tabs the search box filters the tab's own list.
  if (routing) return;
  if (view === 'papers') { pPage = 0; pShown = PAGE; renderPapersTab(); } else if (view === 'conf') { cShown = 60; renderConf(); } else if (view === 'sources' && sSec === 'list') renderSourcesTab();
  if (view !== 'map') return;
  if (lens === 'news' && cat !== mapCat) drawMap(); else { restyle(); if (!picked) renderDetail(); }
}
// The header search on the Daily tab searches every day. On a company page it goes back to the list it filters.
let findTimer;
function followSearch() {
  if (view === 'daily' && dFind !== q) { dFind = q; dEnt = dSpan = ''; clearTimeout(findTimer); findTimer = setTimeout(renderDaily, 300); }
  else if (view === 'watch' && wEntity && q) { wEntity = null; renderWatch(); }
}

// While a search is typed, a bar under the header counts what every tab holds for it. Each count is a link that
// opens that tab with the search applied, so a search that finds nothing here still shows where the matches are.
function renderFound() {
  const bar = $('found'); bar.replaceChildren(); bar.hidden = !q || !data;
  if (bar.hidden) return;
  needWeek(() => { if (q) renderFound(); });
  const hits = live.filter(match).length, tops = (data.stories || []).filter(s => s.ids.some(id => byId[id] && match(byId[id]))).length;
  const trend = trendPapers(14).filter(p => found(p, paperText)).length, wk = week || weekFailed ? weekPapers().filter(p => found(p, weekText)).length : null;
  const names = ents.filter(e => found(e, entText)).length, confs = confEvents().filter(e => found(e, confText)).length + ((data.conferences && data.conferences.series) || []).filter(e => found(e, confText)).length;
  const srcs = data.sources.filter(s => found(s, sourceText)).length, Q = '?q=' + encodeURIComponent(q), box = el('span', 'found-l');
  bar.append(el('span', 'found-q', `“${q}”${cat !== 'All' ? ` in ${cat}` : ''} found in`), box);
  const add = (label, n, hash, go, on, title) => {
    const a = el(n === 0 ? 'span' : 'a', 'found-i' + (on ? ' on' : '') + (n === 0 ? ' zero' : '')); a.append(label + ' ', el('b', '', n == null ? '…' : n.toLocaleString())); a.title = title;
    if (n !== 0) { a.href = hash; if (on) a.setAttribute('aria-current', 'true'); a.onclick = e => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(); }; }
    box.append(a);
  };
  const papersGo = list => () => { pList = list; if (list === 'trending') pDays = 14; field = 'All'; pInsts.clear(); pMine = false; pPage = 0; step(); show('papers'); };
  add('Top stories', tops, '#screen' + Q, () => { step(); show('screen'); }, false, 'Stories of the last 4 days with a matching headline. Opens the Screen tab.');
  add('Wire', hits, '#screen' + Q, () => { step(); show('screen'); }, view === 'screen', 'Headlines, papers and posts of the last 14 days that match. Opens the Screen tab.');
  add('Trending papers', trend, '#papers' + Q + '&trend=14', papersGo('trending'), view === 'papers' && pList === 'trending', 'Papers on the trending lists in the last 14 days that match, by title, authors, organisations or summary. Opens the Papers tab.');
  add('New papers this week', wk, '#papers' + Q + '&list=all', papersGo('all'), view === 'papers' && pList === 'all', 'New papers on arXiv this week that match, by title, authors or abstract. Opens the Papers tab.');
  add('Names', names, '#watch' + Q, () => { wEntity = null; wType = 'all'; step(); show('watch'); const h = $('names-h'); if (h) { h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }); } }, view === 'watch', 'Labs, companies, institutes, models, benchmarks, people and policies whose name matches. Opens the Watchlist.');
  add('Conferences', confs, '#conf' + Q, () => { cTags = new Set(); cMine = false; cEv = null; step(); show('conf'); }, view === 'conf', 'Conferences whose name, place or field matches. Opens the Conferences tab.');
  add('Sources', srcs, '#sources' + Q, () => { sSec = 'list'; sStat = 'all'; sArea = 'All'; step(); show('sources'); }, view === 'sources' && sSec === 'list', 'Sources whose name, organisation or address matches. Opens the Sources tab.');
  const arch = el('a', 'found-i arch' + (view === 'daily' && dFind === q ? ' on' : ''), 'Search every archived day'); arch.href = '#daily?find=' + encodeURIComponent(q);
  arch.title = 'Look through every day kept in the archive, which reaches back further than the last 14 days. Opens the Daily tab.';
  arch.onclick = e => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); dFind = q; dEnt = dSpan = ''; wantFocus = 'day-h'; step(); show('daily'); };
  box.append(arch);
}

$('q').oninput = e => { setQ(e.target.value); update(); followSearch(); };
$('clear').onclick = () => { cat = 'All'; search(''); };
$('srcbtn').onclick = () => openSources('list');
$('aboutbtn').onclick = () => openSources('about');
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

// A one-time welcome note. Whether it was closed is kept in this browser, like the watchlist and the ticker setting.
let welcomed = false;
try { welcomed = localStorage.getItem('welcomed') === '1'; } catch (e) { /* storage blocked: show the note */ }
const closeIntro = () => { const had = $('intro').contains(document.activeElement); $('intro').hidden = true; try { localStorage.setItem('welcomed', '1'); } catch (e) { /* nothing to do */ } if (had) $('main').focus(); };
$('intro').hidden = welcomed;
$('intro-ok').onclick = closeIntro;
$('intro-more').onclick = () => { closeIntro(); openSources('about'); };

// One polite live region for counts and notices. Late by a moment, so typing a search is not read out per key.
let saying;
function announce(text) { clearTimeout(saying); saying = setTimeout(() => { $('status').textContent = text; }, 600); }

// Many controls redraw the section they sit in, which drops keyboard focus to the top of the page. Put it back
// on the control's replacement (same data-key), or else on the heading the section names in data-refocus.
let wantFocus = null;
const onScreen = e => e && e.isConnected && e.getClientRects().length > 0;
function land() { const t = wantFocus && $(wantFocus); if (onScreen(t)) { wantFocus = null; t.focus(); } }
const focusRow = (box, n) => { const a = box.querySelectorAll('.w a')[n]; if (a) a.focus(); };  // the first row a "Show more" added
document.addEventListener('click', () => {
  const a = document.activeElement; wantFocus = null;  // a new action: forget a heading an earlier one never reached
  if (!a || a === document.body || a.closest('dialog')) return;
  const key = a.dataset && a.dataset.key, back = a.closest('[data-refocus]'), to = back && back.dataset.refocus;
  if (!key && !to) return;
  setTimeout(() => {
    if (onScreen(document.activeElement) && document.activeElement !== document.body) return;
    const t = key && document.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (onScreen(t)) t.focus();
    else if (to && !wantFocus && onScreen(back)) { wantFocus = to; land(); }  // not when the control moved to another view
  });
}, true);
$('skip').onclick = e => { e.preventDefault(); $('main').focus(); };  // no change to the address, which holds the view

// A long list (the wire, a day's headlines, a table of names) is one Tab stop, like the tabs and the tape: the up
// and down arrows move along it, Page Up and Page Down by ten, Home and End to its ends, and Tab leaves it. A list
// is marked with data-rove. The first time the keyboard enters one, a note beside it says so.
const rove = (box, label) => { box.dataset.rove = ''; if (label) { box.setAttribute('role', 'group'); box.setAttribute('aria-label', `${label}. The up and down arrow keys move along this list, Tab leaves it.`); } return box; };
const roveStops = box => [...box.querySelectorAll('a[href], button:not(:disabled), summary, select, g[role="button"]')].filter(onScreen);
let roveTold = false;
document.addEventListener('focusin', e => {
  const box = e.target.closest && e.target.closest('[data-rove]');
  if (!box || e.target.closest('dialog')) return;
  for (const s of roveStops(box)) s.tabIndex = s === e.target ? 0 : -1;
  if (roveTold || !e.target.matches(':focus-visible')) return;
  roveTold = true;
  const t = $('tip'), r = e.target.getBoundingClientRect(); t.replaceChildren(el('div', '', 'Up and down arrows move along this list. Tab leaves it.')); t.hidden = false;
  t.style.left = Math.max(8, Math.min(r.left, innerWidth - 320)) + 'px'; t.style.top = Math.min(innerHeight - 40, r.bottom + 6) + 'px';
  setTimeout(() => { t.hidden = true; }, 4000);
});

// Follows changed in another tab of this site.
addEventListener('storage', e => {
  if ((e.key !== 'follows' && e.key !== 'interests') || !data) return;
  follows = store.get('follows', []); prefs = readPrefs(null); renderBadge();
  if (view === 'watch') { if (!document.activeElement || !document.activeElement.matches('.mine input')) renderWatch(); } else if (view === 'papers') renderPapersTab(); else if (view === 'conf') redrawConf(); else if (view === 'map' && !picked) renderDetail();
});

// The moving tape. A pause button for touch and mouse, remembered here. For the keyboard it is one Tab stop:
// while a topic has keyboard focus the tape stands still and the arrow keys move along it.
const tape = $('tape'), stillTape = on => { tape.classList.toggle('still', on); $('tape-toggle').setAttribute('aria-pressed', on); };
stillTape(store.get('tapeStill', false));
$('tape-toggle').onclick = () => { const on = !tape.classList.contains('still'); stillTape(on); store.set('tapeStill', on); };
$('tapewin').addEventListener('keydown', e => {
  const ticks = [...$('run').querySelectorAll('.tick:not([aria-hidden])')], k = ticks.indexOf(document.activeElement);
  const to = { ArrowRight: k + 1, ArrowLeft: k - 1, Home: 0, End: ticks.length - 1 }[e.key];
  if (k < 0 || to === undefined) return;
  e.preventDefault(); const t = ticks[Math.max(0, Math.min(ticks.length - 1, to))];
  ticks[k].tabIndex = -1; t.tabIndex = 0; t.focus();
});
$('tapewin').addEventListener('focusin', e => {
  if (!e.target.matches(':focus-visible')) return;  // a mouse click: holding the tape would move the topic under the pointer
  tape.classList.add('held'); e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
$('tapewin').addEventListener('focusout', e => { if (!$('tapewin').contains(e.relatedTarget)) tape.classList.remove('held'); });

// When a newer crawl is published, offer a reload instead of changing the page under the reader.
let stamp = null;
setInterval(async () => {
  try {
    const r = await fetch('data.json', { method: 'HEAD', cache: 'no-store' }), now = r.headers.get('etag') || r.headers.get('last-modified');
    if (stamp && now && now !== stamp && $('fresh').hidden) { $('fresh').hidden = false; announce('New data is available. The "New data. Reload" button at the top loads it.'); }
  } catch (e) { /* offline: try again next time */ }
}, 10 * 60e3);
$('fresh').onclick = () => location.reload();
document.addEventListener('keydown', e => {
  const plain = !e.altKey && !e.ctrlKey && !e.metaKey;
  // The preview steps through its list wherever focus is inside it.
  if ($('preview').open) { if (plain && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); stepPreview(e.key === 'ArrowLeft' ? -1 : 1); } return; }
  const typing = e.target.closest('input, textarea, select, [contenteditable]');
  // '/' jumps to the search, but never while typing in a box.
  if (e.key === '/' && plain && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); $('q').focus(); }
  // Escape leaves the search box and keeps what was typed: Clear filter empties it. Focus goes to the counts under the header.
  if (e.key === 'Escape' && document.activeElement === $('q')) { e.preventDefault(); const to = $('found').querySelector('a'); if (to) to.focus(); else $('main').focus(); return; }
  if (e.key === 'Escape' && !typing) {
    if (!$('intro').hidden) { closeIntro(); return; }   // the welcome note
    if (view === 'map' && picked) unpick();              // the map panel goes back to the overview
  }
  // Inside a long list the arrows move along it.
  const box = !typing && plain && e.target.closest('[data-rove]'), jump = box && ({ ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -1e9, End: 1e9 }[e.key]
    || (box.classList.contains('chips') && { ArrowRight: 1, ArrowLeft: -1 }[e.key]));  // chips run sideways
  if (jump) {
    const stops = roveStops(box), k = stops.indexOf(e.target);
    if (k >= 0) { e.preventDefault(); stops[Math.max(0, Math.min(stops.length - 1, k + jump))].focus(); }
  }
});
const tick = () => { $('clock').textContent = new Date().toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short' }); };
tick(); setInterval(tick, 1000);

// Which of the last 14 rolling days were collected throughout, from the run times in the data. Before the oldest
// run on record the archive stands in: a UTC day it marks as having a gap counts as one.
function coverage() {
  const since = data.since || data.generated, first = runs.length ? runs[0] : data.generated;
  gaps = [];
  for (let k = 1; k < runs.length; k++) if (runs[k] - runs[k - 1] > GAP) gaps.push([runs[k - 1], runs[k]]);
  for (const [day, a] of dayFlags) if (a.gap_hours) { const lo = Date.parse(day + 'T00:00:00Z') / 1000; if (lo + DAY <= first) gaps.push([lo, lo + DAY]); }
  okDay = Array.from({ length: N }, (_, b) => { const lo = data.generated - (b + 1) * DAY, hi = lo + DAY; return lo >= since && !gaps.some(([a, z]) => a < hi && z > lo); });
  recentOk = okDay[0] && okDay[1] && okDay[2]; baseDays = okDay.slice(3).filter(Boolean).length;
}

function begin(d, index) {
  data = d; cats = [...new Set(d.sources.map(s => s.category))]; byId = Object.fromEntries(d.items.map(i => [i.id, i]));
  dayFlags = new Map(((index && index.days) || []).map(x => [x.day, x]));
  indexDays = index && !index.failed && Array.isArray(index.days) ? index.days : null;
  const dg = digestDays();
  $('digest-note').textContent = dg == null ? '' : dg ? ` The digest feed holds the newest ${plural(dg, 'complete day')}.` : ' The digest feed is empty so far: it takes only days collected whole, and none of the days kept is one.';
  runs = [...new Set(d.runs || [])].sort((a, b) => a - b); coverage();
  const age = Date.now() / 1000 - d.generated;
  $('updated').textContent = `Updated ${whenText(d.generated)}` + (age > 1.5 * DAY ? `, ${Math.round(age / DAY)} days old` : '');
  $('updated').title = `Last collected ${fullS(d.generated)}, which is ${whenS(d.generated, 'UTC')} UTC. Times on this site are in your time zone${ZONE ? ` (${ZONE})` : ''}, except on the Daily tab and in the daily charts, which keep to UTC days and say so.`;
  $('updated').classList.toggle('stale', age > 1.5 * DAY);
  if (!d.items.some(i => i.kind === 'post')) { $('grid').classList.add('nosocial'); $('p-social').hidden = true; }
  $('movers-note').textContent = canChange() ? `Last 3 days against the ${baseDays} complete days before` : !recentOk ? 'No change figures: a gap in collecting in the last 3 days' : `No change figures yet: ${baseDays} complete ${baseDays === 1 ? 'day' : 'days'} to compare with, it takes 2`;
  $('movers-note').title = 'Change compares the headlines of the last 3 days, a day, with the average day among the complete days before them. A day is complete when collecting ran throughout it with no stop of more than 12 hours.';
  $('activity-note').textContent = 'Items per UTC day, by area, a paper on the day it was listed. Faint days are incomplete';
  // The chart counts what the data holds now; a Daily page is the record kept on the day, so the two can differ.
  $('activity-note').title = 'Counted from the items held now, the last 14 days. A paper counts on the day it was listed, and one that two sites list counts twice, as on the Daily tab. The Daily tab reads the record kept for each day, which still holds the few items that have since left the held set, so its count for a day can be a little higher.';
  onMap = new Map(((d.papermap && d.papermap.papers) || []).map(p => [p.arxiv, p])); indexPapers();
  vocab = new Set(live.filter(i => i.kind !== 'post').flatMap(i => wordsOf(i.title)));
  allTopics = topics(live, 3);
  catOf = Object.fromEntries(d.sources.map(s => [s.name, s.category])); computeEntities();
  paperCat = (d.items.find(i => i.kind === 'paper') || {}).category || '';
  const start = readState();
  renderBadge();
  renderTape(); renderBriefing(); renderSourceButton(); fillMethods(); update(); show(start.view); applyLink(start);
  // A first visit: the welcome note gets the keyboard, so it is the first stop and not the fiftieth, and Escape closes it.
  if (!$('intro').hidden && start.view === 'map' && (document.activeElement === document.body || !document.activeElement)) $('intro-ok').focus({ preventScroll: true });
}
// A failed load (offline, a deploy in progress) is tried again, waiting longer each time. The archive's list of
// days comes with it: it says which days have gaps. The page works without it.
function load(wait = 5) {
  Promise.all([fetch('data.json', { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error(`data.json: HTTP ${r.status}`); stamp = r.headers.get('etag') || r.headers.get('last-modified'); return r.json(); }), loadIndex()])
    .then(([d, index]) => begin(d, index), err => {
      console.error(err);
      $('updated').textContent = 'Could not load the latest news. Trying again…';
      setTimeout(() => load(Math.min(60, wait * 2)), wait * 1000);
    })
    .catch(err => { console.error(err); $('updated').textContent = 'Something went wrong showing the news. Try reloading the page.'; });
}
load();
