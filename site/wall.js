// The wallpaper view. It reads the same data.json as the main page, shows it on one screen and keeps it moving:
// the clock and the countdowns tick, the top story and the map spotlight rotate, the wire scrolls, and the data file
// is asked for again every few minutes so a new collection run shows up on its own.
'use strict';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const COLORS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6'];
const FIELD_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6', '#9aa0aa', '#12151a'];
const REFRESH = 5 * 60e3, STORY_EVERY = 12e3, WIRE_EVERY = 5e3, SPOT_EVERY = 8e3, FOR_EVERY = 20e3;
const VOTE_SITES = new Set(['alphaXiv', 'Hugging Face Papers']);

let D = null, byId = new Map(), areaColor = new Map();
let stories = [], storyAt = 0, wire = [], wireAt = 0, M = null, deadlines = [], timers = [];

// ?top=60&bottom=0 changes the room left for the menu bar and the Dock.
const params = new URLSearchParams(location.search);
const THEME = ['light', 'dark'].includes(params.get('theme')) ? params.get('theme') : 'grey';
if (THEME !== 'grey') document.documentElement.dataset.theme = THEME;
if (THEME === 'dark') FIELD_COLORS[FIELD_COLORS.length - 1] = '#c9ced6';
for (const k of ['top', 'bottom']) { const v = parseInt(params.get(k), 10); if (v >= 0 && v <= 400) document.documentElement.style.setProperty('--' + k, v + 'px'); }

const now = () => Date.now() / 1000;

// What the reader cares about: topics, authors, fields, venues and names. The app that shows this page as a
// wallpaper has its own storage, so the interests come in the address:
// wall.html?topics=agents,world%20models&authors=...&fields=Vision&venues=ICLR,ACL&names=Anthropic
// With none in the address, the ones the main page saved in this browser are used. Nothing is sent anywhere.
const LISTS = ['topics', 'authors', 'fields', 'venues', 'names'];
let ME = null, mine = false;
function readInterests() {
  const list = a => [...new Set(a.map(x => String(x).replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, 40), me = {};
  for (const k of LISTS) me[k] = list((params.get(k) || '').split(','));
  if (!LISTS.some(k => me[k].length)) {
    try {
      const f = JSON.parse(localStorage.getItem('follows') || '[]'), p = JSON.parse(localStorage.getItem('interests') || '{}') || {}, of = kind => (Array.isArray(f) ? f : []).filter(x => x && x.kind === kind).map(x => x.name);
      Object.assign(me, { topics: list(of('topic')), venues: list(of('conf')), names: list(of('entity')), authors: list(Array.isArray(p.authors) ? p.authors : []), fields: list(Array.isArray(p.fields) ? p.fields : []) });
    } catch (e) { /* storage can be off: no interests then */ }
  }
  const words = a => a.map(t => [t, norm(t).trim().split(' ').filter(Boolean)]).filter(x => x[1].length);
  ME = { topics: words(me.topics), authors: words(me.authors), fields: new Set(me.fields.map(f => f.toLowerCase())), venues: new Set(me.venues.map(v => v.toLowerCase())), names: new Set(me.names) };
  mine = LISTS.some(k => me[k].length);
  document.body.classList.toggle('mine', mine);
}
// The same word matching as the main page: every word of a topic, in the title or the summary. A word of up to
// four letters must be a whole word, give or take a final s, and a longer one may be the start of a word.
const norm = s => ' ' + (String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').match(/[\p{L}\p{N}]+(?:\.\d+)*/gu) || []).join(' ') + ' ';
const hasWords = (hay, words) => words.every(w => w.length > 4 ? hay.includes(' ' + w) : hay.includes(` ${w} `) || hay.includes(` ${w}s `));
const topicWhy = o => { const h = norm(`${o.title} ${o.summary || ''}`); return ME.topics.filter(([, w]) => hasWords(h, w)).map(([t]) => t); };
// Why a paper or a headline matches: the topics, authors and names first, a field last. An empty list: no match.
function paperWhy(p) {
  if (!mine) return [];
  const who = String(p.authors || '').split(/,|\sand\s/).map(norm);
  return [...topicWhy(p), ...ME.authors.filter(([, w]) => who.some(a => hasWords(a, w))).map(([a]) => a), ...(ME.fields.has(String(p.field || '').toLowerCase()) ? [p.field] : [])];
}
function itemWhy(i) {
  if (!mine) return [];
  return [...topicWhy(i), ...[...ME.names].filter(n => i.org === n || (i.ents || []).includes(n))];
}
const strong = p => !!p.why.length && !(p.why.length === 1 && ME.fields.has(String(p.why[0]).toLowerCase()) && p.why[0] === p.field);
// A small star on a row that matches, with the reason for a pointer.
const star = why => { const s = el('span', 'me', '★'); s.title = 'For you: ' + why.join(', '); return s; };
function ago(t) {
  const s = Math.max(0, now() - t);
  if (s < 90) return 'now'; if (s < 3600) return Math.round(s / 60) + 'm';
  if (s < 86400) return Math.round(s / 3600) + 'h'; return Math.round(s / 86400) + 'd';
}
function countdown(t) {
  let s = Math.max(0, Math.floor(t - now()));
  const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60);
  if (d >= 2) return `${d}d ${String(h).padStart(2, '0')}h`;
  if (d || h) return `${d * 24 + h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s - m * 60).padStart(2, '0')}s`;
}
const dot = c => { const d = el('span', 'dot'); d.style.setProperty('--c', c); return d; };
const colorOf = cat => `var(${areaColor.get(cat) || '--s0'})`;
function link(i, cls) { const a = el('a', cls); a.href = i.url; a.target = '_blank'; a.rel = 'noopener'; return a; }

// Only whole rows show: a row that would be cut by the bottom of its box is hidden.
function fit() {
  for (const box of document.querySelectorAll('.rows, .stories')) {
    for (const li of box.children) li.hidden = false;
    const top = box.offsetTop, h = box.clientHeight;
    for (const li of box.children) if (li.offsetTop - top + li.offsetHeight > h + 1) li.hidden = true;
  }
}

function tick() {
  const d = new Date();
  $('time').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  $('day').textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  for (const [node, at] of deadlines) node.textContent = countdown(at);
  if (D) {
    const age = now() - D.generated, f = $('fresh');
    f.className = 'fresh' + (age > 86400 ? ' dead' : age > 6 * 3600 ? ' old' : '');
    $('freshtext').textContent = `Collected ${ago(D.generated)}${ago(D.generated) === 'now' ? '' : ' ago'} · ${D.sources.length} sources · ${D.items.length.toLocaleString()} items`;
  }
}

function areas() {
  const box = $('areas'), day = now() - 86400, n = new Map();
  for (const i of D.items) { const t = i.kind === 'paper' ? (i.listed || i.seen || i.date) : i.date; if (t >= day) n.set(i.category, (n.get(i.category) || 0) + 1); }
  box.replaceChildren(...[...areaColor.keys()].map(cat => {
    const a = el('div', 'area'), s = el('span'); a.append(el('b', null, String(n.get(cat) || 0))); s.append(dot(colorOf(cat)), cat); a.append(s); return a;
  }));
  box.title = 'Items in the last 24 hours, by area';
}

function showStory() {
  if (!stories.length) { $('lead').replaceChildren(el('div', 'ls', 'No story has two publishers yet.')); return; }
  const s = stories[storyAt % stories.length], i = s.first, a = $('lead');
  a.href = i.url;
  const m = el('div', 'lm'); m.append(el('b', null, `${s.sources} publishers`), ` · ${i.source} · ${ago(s.date)}${ago(s.date) === 'now' ? '' : ' ago'}`);
  a.replaceChildren(el('div', 'lt', i.title), el('div', 'ls', i.summary || ''), m);
  a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
  $('leadpos').textContent = `${storyAt % stories.length + 1} of ${stories.length}`;
  [...$('stories').children].forEach((li, k) => li.classList.toggle('on', k === storyAt % stories.length));
}
function renderStories() {
  stories = (D.stories || []).map(s => ({ ...s, first: s.ids.map(id => byId.get(id)).find(Boolean) })).filter(s => s.first).slice(0, 8);
  $('stories').replaceChildren(...stories.map(s => {
    const li = el('li'), a = link(s.first, 't'); a.textContent = s.first.title; li.append(el('span', 'n', '×' + s.sources), a); return li;
  }));
  storyAt = 0; showStory();
}

function wireRow(i) {
  const li = el('li'), a = link(i), src = el('span', 'src');
  src.append(dot(colorOf(i.category)), i.source);
  const why = itemWhy(i);
  a.append(el('span', 'w', ago(i.date))); if (why.length) a.append(star(why));
  a.append(el('span', 't', i.title));
  if (i.release) a.append(el('span', 'tag', 'likely release'));
  a.append(src); li.append(a); return li;
}
function renderWire() {
  wire = D.items.filter(i => !i.kind && i.date <= now() + 300).sort((a, b) => b.date - a.date).slice(0, 60);
  wireAt = 0;
  const rows = Math.min(wire.length, 14);
  $('wire').replaceChildren(...wire.slice(0, rows).map(wireRow));
  wireAt = rows;
}
// The wire walks down the 60 newest items: the next one comes in at the top and the oldest row leaves.
function stepWire() {
  const box = $('wire'); if (wire.length < 16) return;
  const li = wireRow(wire[wireAt % wire.length]); li.classList.add('in'); wireAt++;
  box.prepend(li); if (box.children.length > 14) box.lastElementChild.remove();
  fit();
}

function renderDeadlines() {
  const t = now(), rows = [];
  for (const e of (D.conferences && D.conferences.events) || []) {
    const next = (e.deadlines || []).filter(d => d.at > t && (d.type === 'paper' || d.type === 'abstract')).sort((a, b) => a.at - b.at)[0];
    if (next) rows.push([e, next]);
  }
  // The venues the reader follows come first, marked, then the rest: each part soonest first.
  const own = e => mine && ME.venues.has(String(e.title).toLowerCase());
  rows.sort((a, b) => own(b[0]) - own(a[0]) || a[1].at - b[1].at);
  deadlines = [];
  $('deadsub').textContent = rows.some(r => own(r[0])) ? 'your venues first, your time' : 'counting down, your time';
  $('dead').replaceChildren(...rows.slice(0, 9).map(([e, d]) => {
    const li = el('li'), left = d.at - t, cd = el('span', 'cd', countdown(d.at));
    if (left < 3 * 86400) li.className = 'soon'; else if (left < 10 * 86400) li.className = 'week';
    if (own(e)) li.classList.add('mine');
    deadlines.push([cd, d.at]);
    const when = new Date(d.at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const a = el('a'); a.href = e.link || '#'; a.target = '_blank'; a.rel = 'noopener';
    a.append(cd); if (own(e)) a.append(star([e.title]));
    a.append(el('span', 'ev t', `${e.title} ${e.year || ''}`.trim()), el('span', 'lab', d.type === 'abstract' ? 'abstract' : 'paper'), el('span', 'w', when));
    a.querySelector('.ev').classList.remove('t'); li.append(a); return li;
  }));
  if (!rows.length) $('dead').append(el('li', null, 'No open paper deadline in the data.'));
}

function renderPapers() {
  const week = now() - 7 * 86400, seen = new Map();
  for (const i of D.items) {
    if (i.kind !== 'paper' || !VOTE_SITES.has(i.source) || !(i.listed >= week)) continue;
    const k = i.arxiv || i.title.toLowerCase(), p = seen.get(k);
    if (p) p.score += i.score || 0; else seen.set(k, { ...i, score: i.score || 0 });
  }
  const top = [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 8);
  $('papers').replaceChildren(...top.map(p => {
    const li = el('li'), a = link(p); a.append(el('span', 'v', String(p.score)), el('span', 't', p.title), el('span', 'w', p.field || '')); li.append(a); return li;
  }));
}

// New papers from everywhere in one list: every new AI paper on arXiv (papers.json), and the papers on the
// trending lists of alphaXiv and Hugging Face. A paper found in several places is one row that names them all.
// Its time is arXiv's publication time, or the time it was listed (Hugging Face) or first seen (alphaXiv) there.
const FROM = [['all', 'Everything'], ['arXiv', 'arXiv'], ['alphaXiv', 'alphaXiv'], ['HF', 'Hugging Face']];
let week = null, weekAt = 0, newFrom = 'all';
try { const v = localStorage.getItem('wall-new'); if (FROM.some(f => f[0] === v)) newFrom = v; } catch (e) { /* storage can be off */ }
async function loadWeek() {
  try { const r = await fetch('papers.json', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); if (d.fetched !== weekAt) { week = d.papers || []; weekAt = d.fetched; renderNew(); renderFor(); fit(); } } } catch (e) { /* the list still shows the trending papers */ }
}
function allPapers() {
  const all = new Map(), key = p => p.arxiv || p.title.toLowerCase();
  const add = (p, src, t, url) => {
    let e = all.get(key(p)); if (!e) all.set(key(p), e = { title: p.title, field: p.field || '', summary: p.summary || '', authors: p.authors || '', ts: {}, votes: 0, url });
    e.ts[src] = Math.max(e.ts[src] || 0, t || 0); if (src !== 'arXiv') { e.votes += p.score || 0; e.url = url; }
    e.summary = e.summary || p.summary || ''; e.authors = e.authors || p.authors || ''; e.field = e.field || p.field || '';
  };
  for (const p of week || []) add(p, 'arXiv', p.date, 'https://arxiv.org/abs/' + encodeURIComponent(p.arxiv));
  for (const i of D.items) {
    if (i.kind !== 'paper') continue;
    if (i.source === 'alphaXiv') add(i, 'alphaXiv', i.listed || i.seen, i.url);
    else if (i.source === 'Hugging Face Papers') add(i, 'HF', i.listed || i.seen, i.url);
    else if (i.arxiv) add(i, 'arXiv', i.date, i.url);
  }
  for (const e of all.values()) e.why = paperWhy(e);
  return all;
}
function renderNew() {
  const all = allPapers();
  const when = e => newFrom === 'all' ? Math.max(...Object.values(e.ts)) : e.ts[newFrom];
  const pool = [...all.values()].filter(e => newFrom === 'all' || e.ts[newFrom]), rows = pool.sort((a, b) => when(b) - when(a)).slice(0, 12);
  $('newfrom').replaceChildren(...FROM.map(([k, name]) => {
    const n = k === 'all' ? all.size : [...all.values()].filter(e => e.ts[k]).length;
    const b = el('button'); b.type = 'button'; b.append(name, el('i', null, n.toLocaleString())); b.setAttribute('aria-pressed', String(k === newFrom));
    b.onclick = () => { newFrom = k; try { localStorage.setItem('wall-new', k); } catch (e) { /* not kept */ } renderNew(); fit(); }; return b;
  }));
  $('alpha').replaceChildren(...rows.map(e => {
    const li = el('li'), a = el('a'); a.href = e.url; a.target = '_blank'; a.rel = 'noopener'; a.title = e.summary;
    a.append(el('span', 'w', ago(when(e)))); if (e.why.length) a.append(star(e.why));
    a.append(el('span', 't', e.title));
    if (e.votes) a.append(el('span', 'v', '▲' + e.votes));
    a.append(el('span', 'from', Object.keys(e.ts).join(' + '))); li.append(a); return li;
  }));
  if (!rows.length) $('alpha').append(el('li', null, 'No paper from this place in the data.'));
}

// For you: the newest papers and headlines that match the reader's interests, a paper and a headline in turn, each
// with the reason it is there. When more match than fit, the card moves on to the next ones every while.
let forPool = [], forAt = 0;
function renderFor(keep) {
  if (!mine) return;
  const day = t => Math.floor(t / 86400), at = e => Math.max(...Object.values(e.ts));
  const ps = [...allPapers().values()].filter(e => e.why.length).sort((a, b) => day(at(b)) - day(at(a)) || strong(b) - strong(a) || at(b) - at(a)).slice(0, 20)
    .map(e => ({ t: at(e), title: e.title, url: e.url, why: e.why, tip: e.summary, kind: 'paper' }));
  const ns = D.items.filter(i => i.kind !== 'paper' && i.date <= now() + 300).map(i => ({ t: i.date, title: i.title, url: i.url, why: itemWhy(i), tip: i.source, kind: 'news' })).filter(e => e.why.length).sort((a, b) => b.t - a.t).slice(0, 20);
  forPool = []; for (let k = 0; k < 20; k++) { if (ps[k]) forPool.push(ps[k]); if (ns[k]) forPool.push(ns[k]); }
  if (!keep || forAt >= forPool.length) forAt = 0;
  const rows = [...forPool.slice(forAt), ...forPool.slice(0, forAt)].slice(0, 16);
  $('for').replaceChildren(...rows.map(e => {
    const li = el('li'), a = el('a'); a.href = e.url; a.target = '_blank'; a.rel = 'noopener'; a.title = e.tip || '';
    a.append(el('span', 'w', ago(e.t)), el('span', 'k', e.kind), el('span', 't', e.title), el('span', 'why', e.why[0] + (e.why.length > 1 ? ` +${e.why.length - 1}` : '')));
    a.lastChild.title = e.why.join(', '); li.append(a); return li;
  }));
  if (!rows.length) $('for').append(el('li', null, 'Nothing matches your interests right now.'));
  $('forsub').textContent = forPool.length ? `${forPool.length} newest matches, papers and news in turn` : 'papers and news that match your interests';
}
function stepFor() {
  if (!mine || !D) return;
  const seen = [...$('for').children].filter(li => !li.hidden).length;
  if (forPool.length <= seen || !seen) return;
  forAt = (forAt + seen) % forPool.length; renderFor(true); fit();
}

function renderTape() {
  const since = now() - 2 * 86400, n = new Map(), type = new Map((D.entities || []).map(e => [e.name, e.type]));
  for (const i of D.items) if (i.date >= since) for (const e of i.ents || []) n.set(e, (n.get(e) || 0) + 1);
  const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, 28), run = $('tape');
  const half = () => top.map(([name, c]) => { const s = el('span'); s.append(el('b', null, name), ' ', el('i', null, `${c} · ${type.get(name) || 'name'}`)); return s; });
  run.replaceChildren(...half(), ...half());  // twice, so the loop has no seam
  run.style.animationDuration = Math.max(40, top.length * 4.5) + 's';
}

// The paper map: every paper is a dot at Paperscape's position, coloured by field. A group is either one of
// Paperscape's labelled clusters (a paper belongs to the label nearest to it) or one field. Picking a group zooms
// the map onto its dots, fades the rest and lists its newest papers; a dot or a row opens the paper on alphaXiv.
const paperUrl = p => p.arxiv ? 'https://www.alphaxiv.org/abs/' + encodeURIComponent(p.arxiv) : './#papers';
const inGroup = m => !M.group || (M.group.k != null ? m.g === M.group.k : m.f === M.group.f);
function frame(pts, lo, share) {
  const xs = pts.map(m => m.p.x).sort((a, b) => a - b), ys = pts.map(m => m.p.y).sort((a, b) => a - b), q = (a, f) => a[Math.floor((a.length - 1) * f)];
  // Outliers would squeeze the picture, so the frame leaves the farthest few out.
  return { x0: q(xs, lo), x1: q(xs, 1 - lo), y0: q(ys, lo), y1: q(ys, 1 - lo), s: share };
}
function renderMap() {
  const pm = D.papermap, cv = $('canvas'), box = $('mapbox');
  if (!pm || !pm.papers || !pm.papers.length || !box.clientWidth) { M = null; return; }
  if (M && M.raf) cancelAnimationFrame(M.raf);
  document.body.classList.remove('focus'); $('groups').hidden = true;
  const labels = (pm.labels || []).slice().sort((a, b) => b.n - a.n), count = new Map();
  for (const p of pm.papers) count.set(p.field || 'Other', (count.get(p.field || 'Other') || 0) + 1);
  const fields = [...count].sort((a, b) => b[1] - a[1]).map(f => f[0]);
  const fc = f => FIELD_COLORS[Math.min(fields.indexOf(f), FIELD_COLORS.length - 1)];
  const P = pm.papers.map(p => {
    let g = -1, best = Infinity;
    labels.forEach((l, k) => { const d = (l.x - p.x) ** 2 + (l.y - p.y) ** 2; if (d < best) { best = d; g = k; } });
    return { p, g, f: p.field || 'Other', c: fc(p.field || 'Other'), sx: 0, sy: 0 };
  });
  const r = window.devicePixelRatio || 1, W = box.clientWidth, H = box.clientHeight;
  cv.width = W * r; cv.height = H * r;
  M = { P, labels, fields, count, W, H, r, group: null, spot: null, raf: 0, hover: null };
  M.full = frame(P, .01, 1); M.view = M.full;
  $('legend').replaceChildren(...fields.map(f => {
    const b = el('button'); b.type = 'button'; b.append(dot(fc(f)), f, el('i', null, String(count.get(f)))); b.setAttribute('aria-pressed', 'false');
    b.title = `Show only ${f} papers`; b.onclick = () => pick(M.group && M.group.f === f ? null : { f, name: f }); return b;
  }));
  $('mapsub').textContent = `${P.length.toLocaleString()} new AI papers. Click a group to open it`;
  $('group').hidden = true; draw(); placeLabels(); spot();
}
// The map box changes size when a group opens over the whole screen, so the canvas is measured again.
function measure() {
  const box = $('mapbox'), cv = $('canvas'); M.W = box.clientWidth; M.H = box.clientHeight;
  cv.width = M.W * M.r; cv.height = M.H * M.r;
}
function draw() {
  const { W, H, r, view: v } = M, g = $('canvas').getContext('2d'), pad = 18, Wa = W * v.s;
  const k = Math.min((Wa - 2 * pad) / (v.x1 - v.x0 || 1), (H - 2 * pad) / (v.y1 - v.y0 || 1));
  const ox = (Wa - k * (v.x1 - v.x0)) / 2, oy = (H - k * (v.y1 - v.y0)) / 2;
  M.X = x => ox + (x - v.x0) * k; M.Y = y => oy + (y - v.y0) * k;
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H);
  const zoom = M.group ? Math.min(2.2, Math.max(1, k / M.k0)) : 1;
  if (!M.group) M.k0 = k;
  for (const pass of [0, 1]) for (const m of M.P) {
    const on = inGroup(m); if (on !== !!pass) continue;
    m.sx = M.X(m.p.x); m.sy = M.Y(m.p.y);
    if (m.sx < -5 || m.sy < -5 || m.sx > W + 5 || m.sy > H + 5) continue;
    g.globalAlpha = on ? (M.group ? .9 : .78) : .14; g.fillStyle = m.c;
    g.beginPath(); g.arc(m.sx, m.sy, on ? 2.1 * zoom : 1.6, 0, 6.3); g.fill();
  }
  if (M.spot) { $('ring').style.left = M.spot.sx + 'px'; $('ring').style.top = M.spot.sy + 'px'; }
}
// The cluster labels are buttons. One that would sit on top of a bigger one is left out.
function placeLabels() {
  const placed = [], out = [], { W, H } = M;
  M.labels.forEach((l, k) => {
    const x = Math.min(W - 75, Math.max(75, M.X(l.x))), y = Math.min(H - 14, Math.max(14, M.Y(l.y))), w = l.text.length * 7.6 + 22;
    if (placed.some(q => Math.abs(q.y - y) < 24 && Math.abs(q.x - x) < (q.w + w) / 2)) return;
    placed.push({ x, y, w });
    const b = el('button', null, l.text); b.type = 'button'; b.style.left = x + 'px'; b.style.top = y + 'px';
    b.title = `Open this group: about ${M.P.filter(m => m.g === k).length} papers`; b.onclick = () => pick({ k, name: l.text }); out.push(b);
  });
  $('maplabels').replaceChildren(...out);
}
function pick(group) {
  if (!M) return;
  M.group = group; M.hover = null; $('tip').hidden = true;
  document.body.classList.toggle('focus', !!group);
  const bar = $('groups'); bar.hidden = !group;
  if (group) {  // every group title, with the open one marked, so the next group is one click away
    const back = el('button', 'back', 'Back to the whole map'); back.type = 'button'; back.onclick = () => pick(null);
    bar.replaceChildren(back, ...M.labels.map((l, k) => {
      const b = el('button'); b.type = 'button'; b.append(l.text, el('i', null, String(M.P.filter(m => m.g === k).length)));
      b.setAttribute('aria-pressed', String(group.k === k)); b.onclick = () => pick({ k, name: l.text }); return b;
    }));
  }
  $('mapsub').textContent = group ? `${group.name}: its own graph. Click a dot or a title to read the paper` : `${M.P.length.toLocaleString()} new AI papers. Click a group to open it`;
  measure();
  const members = M.P.filter(inGroup), from = M.view, to = group && members.length ? frame(members, .03, .7) : M.full;
  if (group) {  // a margin round the group, so its edge dots are not on the border
    const dx = (to.x1 - to.x0) * .12 || 1, dy = (to.y1 - to.y0) * .12 || 1; to.x0 -= dx; to.x1 += dx; to.y0 -= dy; to.y1 += dy;
  }
  $('maplabels').classList.toggle('off', !!group);
  for (const b of $('legend').children) b.setAttribute('aria-pressed', String(!!group && group.f != null && b.textContent.startsWith(group.f)));
  const panel = $('group'); panel.hidden = !group;
  if (group) {
    const head = el('div', 'gh'), back = el('button', 'back', 'All papers'); back.type = 'button'; back.onclick = () => pick(null);
    head.append(el('div', 'gt', group.name), back);
    const list = el('ol', 'rows');
    list.append(...members.filter(m => m.p.title).sort((a, b) => b.p.date - a.p.date).slice(0, 40).map(m => {
      const li = el('li'), a = el('a'); a.href = paperUrl(m.p); a.target = '_blank'; a.rel = 'noopener';
      a.append(el('span', 't', m.p.title), el('span', 'w', `${m.f} · ${m.p.authors || ''}`));
      a.onmouseenter = () => { M.spot = m; $('ring').hidden = false; draw(); };
      li.append(a); return li;
    }));
    panel.replaceChildren(head, el('div', 'gc', `${members.length.toLocaleString()} papers · newest first · click one to read it on alphaXiv`), list);
  }
  cancelAnimationFrame(M.raf);
  const t0 = performance.now(), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const step = t => {
    const u = still ? 1 : Math.min(1, (t - t0) / 700), e = u < .5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    M.view = { x0: from.x0 + (to.x0 - from.x0) * e, x1: from.x1 + (to.x1 - from.x1) * e, y0: from.y0 + (to.y0 - from.y0) * e, y1: from.y1 + (to.y1 - from.y1) * e, s: from.s + (to.s - from.s) * e };
    draw(); if (u < 1) M.raf = requestAnimationFrame(step); else { if (!M.group) placeLabels(); fit(); spot(); }
  };
  M.raf = requestAnimationFrame(step);
}
// The spotlight: a ring that moves from paper to paper, inside the open group when there is one.
function spot() {
  if (!M || M.hover) return;
  let pool = M.P.filter(m => m.p.title && inGroup(m));
  if (!M.group) { const fresh = pool.filter(m => m.p.date >= now() - 3 * 86400); if (fresh.length > 20) pool = fresh; }
  if (!pool.length) { $('ring').hidden = true; $('spot').replaceChildren(); return; }
  show(pool[Math.floor(Math.random() * pool.length)]);
}
function show(m) {
  const ring = $('ring'), a = $('spot'); M.spot = m;
  ring.hidden = false; ring.style.left = m.sx + 'px'; ring.style.top = m.sy + 'px';
  a.href = paperUrl(m.p);
  const meta = el('div', 'sm'); meta.append(dot(m.c), `${m.f} · ${m.p.authors || ''}`);
  a.replaceChildren(el('div', 'st', m.p.title), meta);
  a.style.animation = 'none'; void a.offsetWidth; a.style.animation = '';
}
// Pointing at a dot names the paper; clicking it opens the paper.
function nearest(ev) {
  if (!M) return null;
  const b = $('canvas').getBoundingClientRect(), x = ev.clientX - b.left, y = ev.clientY - b.top; let best = null, bd = 100;
  for (const m of M.P) { if (!m.p.title || !inGroup(m)) continue; const d = (m.sx - x) ** 2 + (m.sy - y) ** 2; if (d < bd) { bd = d; best = m; } }
  return best;
}
$('canvas').addEventListener('mousemove', ev => {
  const m = nearest(ev), tip = $('tip'); if (!M) return;
  $('canvas').style.cursor = m ? 'pointer' : 'default';
  if (m === M.hover) return;
  M.hover = m; tip.hidden = !m;
  if (m) {
    tip.replaceChildren(m.p.title, el('small', null, `${m.f} · ${m.p.authors || ''} · click to read`));
    tip.style.left = Math.min(M.W - 330, Math.max(4, m.sx + 12)) + 'px'; tip.style.top = Math.min(M.H - 70, m.sy + 12) + 'px';
    show(m);
  }
});
$('canvas').addEventListener('mouseleave', () => { if (M) { M.hover = null; $('tip').hidden = true; } });
$('canvas').addEventListener('click', ev => { const m = nearest(ev); if (m) window.open(paperUrl(m.p), '_blank', 'noopener'); });
addEventListener('keydown', ev => { if (ev.key === 'Escape' && M && M.group) pick(null); });

function render() {
  byId = new Map(D.items.map(i => [i.id, i]));
  areaColor = new Map(); for (const s of D.sources) if (!areaColor.has(s.category) && areaColor.size < COLORS.length) areaColor.set(s.category, COLORS[areaColor.size]);
  readInterests();
  areas(); renderStories(); renderWire(); renderDeadlines(); renderPapers(); renderNew(); renderFor(); loadWeek(); renderTape(); renderMap(); tick(); fit();
}

// A wallpaper is never reloaded by hand, so the page reloads itself when wall.html names newer files.
const VER = (document.currentScript.src.match(/[?&]v=(\d+)/) || [])[1];
async function newer() {
  try { const t = await (await fetch('wall.html', { cache: 'no-store' })).text(), v = (t.match(/wall\.js\?v=(\d+)/) || [])[1]; if (v && VER && v !== VER) location.reload(); } catch (e) { /* next time */ }
}
async function load() {
  newer();
  try {
    const r = await fetch('data.json', { cache: 'no-store' }); if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (!D || d.generated !== D.generated) { D = d; render(); }
  } catch (e) {
    if (!D) $('freshtext').textContent = 'Could not read the data. Is the local server running?';
  }
}

function start() {
  timers.forEach(clearInterval);
  timers = [setInterval(tick, 1000), setInterval(load, REFRESH), setInterval(stepWire, WIRE_EVERY), setInterval(spot, SPOT_EVERY),
    setInterval(() => { storyAt++; showStory(); }, STORY_EVERY), setInterval(stepFor, FOR_EVERY),
    setInterval(() => { if (D) { areas(); renderDeadlines(); fit(); } }, 10 * 60e3)];
}
let resizeT; addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (D) { document.body.classList.remove('focus'); $('groups').hidden = true; renderMap(); fit(); } }, 200); });
// Interests saved by the main page in this same browser show up here without a reload.
addEventListener('storage', e => { if ((e.key === 'follows' || e.key === 'interests') && D) { render(); } });
tick(); load(); start();
