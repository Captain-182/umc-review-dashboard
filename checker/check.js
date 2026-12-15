// Reads the workshop's public Google Maps listing (signed out) and updates the dashboard.
// Reads the review total and the number per star, and every few hours looks up the tracked reviewers by name.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright-core');
const { checkNames } = require('./names');

const URL = 'https://www.google.com/maps/place/Workshop+Umar+Mushtaq+Auto+Repairs+LLC/@24.378834,54.5142621,17z/data=!4m8!3m7!1s0x3e5e41292df09ee3:0xa0fa4c15565ad37a!8m2!3d24.378834!4d54.5142621!9m1!1b1!16s%2Fg%2F11b8_x9kn6?hl=en';
const file = (n) => path.join(__dirname, n);
const SITE = process.env.SITE_DIR || file('site');
const dryRun = process.argv.includes('--no-push');

const now = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
const log = (msg) => { console.log(msg); fs.appendFileSync(file('check.log'), `${new Date().toISOString()} ${msg}\n`); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => n.toLocaleString('en-US');

async function readListing(afterRead) {
  // The review search box only answers in a headed browser, so name lookups run headed (on a virtual screen in the cloud).
  const browser = await chromium.launch({ channel: 'chrome', headless: !afterRead });
  try {
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 900 } });
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // Some countries get a cookie wall first: decline it.
    if (page.url().includes('consent.google')) await page.getByRole('button', { name: 'Reject all' }).first().click();
    await page.waitForSelector('tr[aria-label*="stars"]', { timeout: 45000 });
    await page.waitForTimeout(3000);
    const labels = await page.$$eval('tr[aria-label*="stars"]', (rows) => rows.map((r) => r.getAttribute('aria-label')));
    const stars = {};
    for (const label of labels) {
      const m = label.match(/^(\d) stars?, ([\d,]+) review/);
      if (m) stars[m[1]] = Number(m[2].replace(/,/g, ''));
    }
    const text = await page.evaluate(() => document.body.innerText);
    const total = Number((text.match(/([\d,]+) reviews/) || [])[1]?.replace(/,/g, ''));
    const result = { total, stars };
    // Same browser, same page: look up the tracked reviewers (only when the totals read looks sane).
    if (afterRead) result.names = await afterRead(page, result);
    return result;
  } finally {
    await browser.close();
  }
}

// The "Rating history" tab: how each change in the star counts moved the average.
// Reviews that were found by public search and are not any more, while the owner list still has them.
function hiddenItems(state, rep) {
  const hand = (rep && rep.hid) || [];
  const auto = Object.entries(state.watch || {}).filter(([n, v]) => v.status === 'hidden' && v.wasShowing && !hand.some((h) => h.name === n))
    .map(([name, v]) => ({ name, showing: v.showingSince || 'earlier', missing: v.since, auto: true,
      status: v.kind === 'removed' ? `Probably deleted: the public total dropped by ${v.seenDrop || 1} since it was last seen` : 'Hidden: the public total did not drop' }));
  return hand.concat(auto);
}

function cameBack(state) {
  return Object.entries(state.watch || {}).filter(([, v]) => v.status === 'showing' && v.backAt).map(([name, v]) => ({ name, missing: v.backFrom, back: v.backAt }));
}

function historyTab(state, rep, goneNames) {
  const K = ['1', '2', '3', '4', '5'];
  const NAME = { 1: 'one-star', 2: 'two-star', 3: 'three-star', 4: 'four-star', 5: 'five-star' };
  const cnt = (s) => K.reduce((a, k) => a + (s[k] || 0), 0);
  const avgOf = (s) => K.reduce((a, k) => a + k * (s[k] || 0), 0) / cnt(s);
  const sgn = (x, d) => (x < 0 ? '−' : '+') + Math.abs(x).toFixed(d);
  const cls = (x) => (Math.abs(x) < 0.0005 ? '' : x > 0 ? 'ok' : 'bad');
  const pts = state.history.filter((h) => h.stars && cnt(h.stars) > 0);
  if (pts.length < 2) return '<section><h2>Rating history</h2><p>The history appears after two readings with star counts.</p></section>';
  const marks = (rep && rep.marks) || [];
  const first = pts[0];
  const nowS = state.stars, n = cnt(nowS);
  const S = K.reduce((a, k) => a + k * nowS[k], 0);
  const avgNow = S / n, avgFirst = avgOf(first.stars);

  const moves = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const changed = ['5', '4', '3', '2', '1'].filter((k) => b.stars[k] !== a.stars[k]);
    if (!changed.length) continue;
    moves.push({
      at: b.at, net: cnt(b.stars) - cnt(a.stars), before: avgOf(a.stars), after: avgOf(b.stars),
      parts: changed.map((k) => `${b.stars[k] > a.stars[k] ? '+' : '−'}${Math.abs(b.stars[k] - a.stars[k])} ${NAME[k]}`).join(', '),
    });
  }
  const big = moves.reduce((m, x) => (!m || Math.abs(x.after - x.before) > Math.abs(m.after - m.before) ? x : m), null);
  const share = (s) => ((s['4'] + s['5']) / cnt(s) * 100).toFixed(1);
  const kpi = (label, value, sub, c) => `<div class="kpi"><span>${label}</span><strong class="${c || ''}">${value}</strong><small>${sub}</small></div>`;
  const netDelta = K.map((k) => ({ k, d: nowS[k] - first.stars[k] })).filter((x) => x.d).reverse()
    .map((x) => `${x.d > 0 ? '+' : '−'}${Math.abs(x.d)} ${NAME[x.k]}`).join(', ') || 'no change in stars';

  // Line chart of the average (last 40 readings). Drawn as plain SVG: this page runs no scripts.
  const cp = pts.slice(-40), vals = cp.map((p) => avgOf(p.stars));
  const lo = Math.floor((Math.min(...vals) - 0.003) * 100) / 100, hi = Math.ceil((Math.max(...vals) + 0.003) * 100) / 100;
  const W = 640, H = 230, L = 46, R = 18, T = 16, B = 34;
  const X = (i) => L + (cp.length === 1 ? 0 : i * (W - L - R) / (cp.length - 1));
  const Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  const grid = [0, 1, 2, 3].map((i) => { const v = lo + (hi - lo) * i / 3; return `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${v.toFixed(2)}</text>`; }).join('');
  const line = cp.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(vals[i]).toFixed(1)}`).join('');
  const dots = cp.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(vals[i]).toFixed(1)}" r="3.5"/>${marks.some((m) => m.at === p.at) ? `<circle class="mk" cx="${X(i).toFixed(1)}" cy="${Y(vals[i]).toFixed(1)}" r="9"/>` : ''}`).join('');
  const chart = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Average rating over time, from ${vals[0].toFixed(3)} to ${vals[vals.length - 1].toFixed(3)}">${grid}<path d="${line}"/>${dots}<text x="${L}" y="${H - 8}">${esc(cp[0].at)}</text><text x="${W - R}" y="${H - 8}" text-anchor="end">${esc(cp[cp.length - 1].at)}</text></svg>`;
  const legend = marks.length ? `<p class="small"><span class="ring"></span> ${marks.map((m) => `${esc(m.at)}: ${esc(m.text)}`).join('. ')}</p>` : '';

  const rows = moves.slice(-30).reverse().map((m) => {
    const d = m.after - m.before, mk = marks.find((x) => x.at === m.at);
    return `<tr><td>${esc(m.at)}</td><td>${esc(m.parts)}${mk ? `<br><small class="ok">${esc(mk.text)}</small>` : ''}</td><td><span class="bf">${m.before.toFixed(4)} → </span>${m.after.toFixed(4)}</td><td class="${cls(d)} nw">${sgn(d, 4)}</td></tr>`;
  }).join('') || '<tr><td colspan="4">No change in the star counts yet.</td></tr>';

  // What the reviews we reported (and Google removed) did to the average.
  const listed = (rep && rep.gone) || [];
  const gone = listed.length ? listed.map((x) => x.stars) : ((rep && rep.items) || []).filter((x) => x.removed).map((x) => x.stars);
  const without = gone.length ? (S + gone.reduce((a, b) => a + b, 0)) / (n + gone.length) : null;
  const repCard = gone.length ? `<section class="new"><h2>What the removals did</h2><p>${gone.length} reviews that we know of disappeared (${gone.map((x) => x + '★').join(', ')}). If they were still counted, our average would be ${without.toFixed(4)} instead of ${avgNow.toFixed(4)}.</p><div class="big ${avgNow >= without ? 'ok' : 'bad'}">${sgn(avgNow - without, 4)} on the average</div><p class="small">Worked out from their star levels, assuming nothing else changed. Removing the low-star reviews raises the average; losing a five-star lowers it a little.</p></section>` : '';

  // What a single review does at today's numbers, and how far the next half-point is.
  const eff = (d, m) => (S + d) / (n + m) - avgNow;
  const one = [['A new 5★ review', eff(5, 1)], ['A new 4★ review', eff(4, 1)], ['A new 1★ review', eff(1, 1)], ['Google removes one 1★ review', eff(-1, -1)], ['Google removes one 3★ review', eff(-3, -1)]]
    .map(([t, d]) => `<tr><td>${t}</td><td class="${d > 0 ? 'ok' : 'bad'} nw">${sgn(d, 4)}</td></tr>`).join('');
  const goals = [[4.25, '4.3'], [4.35, '4.4'], [4.45, '4.5']].filter(([t]) => avgNow < t)
    .map(([t, label]) => `<tr><td>Google would show ${label}</td><td>about ${num(Math.ceil((t * n - S) / (5 - t)))} more 5★ reviews</td></tr>`).join('');

  // Every review that disappeared, not only the ones we reported.
  const lost = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const l = ['5', '4', '3', '2', '1'].filter((k) => b.stars[k] < a.stars[k]).map((k) => `${a.stars[k] - b.stars[k]} ${NAME[k]}`);
    if (l.length) lost.push({ at: b.at, text: l.join(', ') });
  }

  const named = listed.map((x) => `<tr><td>${esc(x.seen)}</td><td>${x.stars}★</td><td dir="auto" style="text-align:left">${esc(x.name)}${x.note ? ` <small class="muted">${esc(x.note)}</small>` : ''}</td><td>${x.reported ? 'Yes' : 'No'}</td></tr>`).join('');
  const unnamed = lost.filter((x) => !listed.some((g) => g.seen === x.at)).map((x) => `<tr><td>${esc(x.at)}</td><td colspan="2">${esc(x.text)} (not identified)</td><td>Unknown</td></tr>`).join('');
  const lostRows = named + unnamed || '<tr><td colspan="4">None seen yet.</td></tr>';
  const others = (goneNames || []).filter((n) => !listed.some((x) => x.name === n));
  const goneChips = others.length ? `<p class="small">Other tracked reviewers who are not in the owner list (${others.length}). We cannot tell when they left or what stars they gave, so they are not counted above:</p><ul class="chips">${others.map((n) => `<li dir="auto">${esc(n)}</li>`).join('')}</ul>` : '';
  const hid = hiddenItems(state, rep);
  const hidRows = hid.map((x) => `<tr><td>${esc(x.showing)}</td><td>${esc(x.missing)}</td><td>${x.stars ? x.stars + '★' : '?'}</td><td dir="auto" style="text-align:left;white-space:normal;min-width:230px">${esc(x.name)}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td><td style="text-align:left;white-space:normal">${esc(x.status || (x.inOwner === false ? 'Not in the owner list' : 'Still in the owner list'))}</td></tr>`).join('');
  const back = cameBack(state);
  const backRows = back.map((x) => `<tr><td dir="auto" style="text-align:left">${esc(x.name)}</td><td>${esc(x.missing)}</td><td>${esc(x.back)}</td></tr>`).join('');
  const evs = state.events.filter((e) => /public search/.test(e)).slice(-12).reverse().map((e) => `<li dir="auto">${esc(e)}</li>`).join('');
  const hidCard = `<section class="hidden" style="grid-column:1/-1"><h2>Reviews that went hidden<b>${hid.length}</b></h2><p>Reviews that were visible in a public, signed-out search and are not any more. "Hidden" means the public total did not drop, so Google is probably holding the review back without deleting it. "Probably deleted" means the total dropped too. Reviews seen in the owner list comparison are in the table above.</p>${hid.length ? `<table class="mv"><tr><th>Last seen public</th><th>First missing</th><th>Stars</th><th style="text-align:left">Reviewer</th><th style="text-align:left">What it looks like</th></tr>${hidRows}</table>` : '<p class="small">None yet.</p>'}${back.length ? `<h3 style="margin:16px 0 6px;font-size:1rem">Came back (${back.length})</h3><table class="mv"><tr><th style="text-align:left">Reviewer</th><th>Went missing</th><th>Back</th></tr>${backRows}</table>` : ''}<p class="small" style="margin-top:14px">Every check looks up a few more tracked reviewers (the whole list is covered about once an hour) and notes who went missing or came back. A reviewer whose wording is too short to search, like Ali Salmeen, cannot be tracked this way.</p>${evs ? `<details><summary>Latest status changes</summary><ul class="list">${evs}</ul></details>` : ''}</section>`;
  const takenCard = `<section class="gone" style="grid-column:1/-1"><h2>Reviews that disappeared<b>${listed.length || lost.length}</b></h2><p>Every review we know left the page, not only the ones we reported. Google may have removed it, or the customer may have deleted it: this page cannot tell which. Names come from comparing the owner list on different days.</p><table class="mv"><tr><th>Seen</th><th>Stars</th><th style="text-align:left">Reviewer</th><th>We reported it?</th></tr>${lostRows}</table>${goneChips}</section>`;

  return `<div class="kpis">
${kpi('Change since ' + esc(first.at.split(',')[0]), sgn(avgNow - avgFirst, 3), `${avgFirst.toFixed(3)} → ${avgNow.toFixed(3)} (${esc(netDelta)})`, cls(avgNow - avgFirst))}
${big ? kpi('Biggest single move', sgn(big.after - big.before, 3), `${esc(big.at)}: ${esc(big.parts)}`, cls(big.after - big.before)) : ''}
${kpi('Reviews with 4 or 5 stars', share(nowS) + '%', `${share(first.stars)}% on ${esc(first.at.split(',')[0])}`)}
</div>
<div class="grid">
<section class="live" style="grid-column:1/-1"><h2>Average rating over time</h2><p>Each dot is a check where the star counts changed (or the first check of a day). The line is zoomed in, so small moves look big: the whole scale is only ${(hi - lo).toFixed(2)} of a star.</p>${chart}${legend}</section>
<section style="grid-column:1/-1"><h2>What moved the rating</h2><p>Every change in the star counts, newest first. A review added or removed changes the average a little: one new 5★ review adds only about +0.0006, so the average can look unchanged at three digits.</p><table class="mv"><tr><th>Seen at</th><th>What changed</th><th>Average</th><th>Effect</th></tr>${rows}</table></section>
${takenCard}
${hidCard}
${repCard}
<section class="live"><h2>What one review does</h2><p>At today's numbers (${num(n)} reviews, average ${avgNow.toFixed(3)}).</p><table class="mv">${one}</table>
${goals ? `<p style="margin-top:14px">How many more 5★ reviews, with no new low ones, to move the number Google shows (this assumes Google rounds 4.25 up to 4.3, which we have not confirmed):</p><table class="mv">${goals}</table>` : ''}</section>
</div>`;
}

// Averages and a plain-words line for each change the checker has seen.
const STAR_WORD = { 1: 'one-star', 2: 'two-star', 3: 'three-star', 4: 'four-star', 5: 'five-star' };
const avgStars = (s) => ['1', '2', '3', '4', '5'].reduce((a, k) => a + k * (s[k] || 0), 0) / ['1', '2', '3', '4', '5'].reduce((a, k) => a + (s[k] || 0), 0);
function describeChange(prev, cur) {
  const parts = [];
  for (const k of ['5', '4', '3', '2', '1']) {
    const d = (cur.stars[k] || 0) - (prev.stars[k] || 0);
    if (d) parts.push(`${Math.abs(d)} ${STAR_WORD[k]} ${d > 0 ? 'added' : 'gone'}`);
  }
  return parts.join(', ');
}

function render(state, rep, own) {
  const { total, stars } = state;
  const entries = Object.entries(state.watch || {});
  const pick = (f) => entries.filter(([, v]) => f(v)).map(([n]) => n);
  const showing = pick((v) => v.status === 'showing');
  // The owner list needs the owner's Google login, so it is read by hand and kept in owner.json.
  const gone = own && own.gone ? own.gone : pick((v) => v.status === 'gone');
  const hidden = pick((v) => v.status === 'hidden').filter((n) => !gone.includes(n));
  const fresh = ((own && own.newest) || state.owner && state.owner.newest || []).map((x) => `\u2068${x.name}\u2069 (${x.stars ? x.stars + '★, ' : ''}${x.when})`);
  const au = (own && own.audit) || state.audit;
  const ow = own || state.owner;
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  const average = ['1', '2', '3', '4', '5'].reduce((a, k) => a + k * stars[k], 0) / sum;
  const bars = ['5', '4', '3', '2', '1'].map((k) =>
    `<div class="bar"><span>${k} star</span><i><u style="width:${(stars[k] / sum * 100).toFixed(1)}%"></u></i><em>${num(stars[k])}</em></div>`).join('');
  const histAt = new Map(state.history.map((h, i) => [h.at, i]));
  const changes = state.events.filter((e) => e.includes('→')).slice(-20).reverse().map((e) => {
    const m = e.match(/^(.*?): ([\d,]+) → ([\d,]+)(?: \((.*)\))?$/);
    if (!m) return `<li dir="auto">${esc(e)}</li>`;
    const i = histAt.get(m[1]), cur = state.history[i], prev = i > 0 ? state.history[i - 1] : null;
    let more = '';
    if (cur && prev && cur.stars && prev.stars) {
      const a0 = avgStars(prev.stars), a1 = avgStars(cur.stars);
      more = `${describeChange(prev, cur)}. Average ${a0.toFixed(4)} → ${a1.toFixed(4)} (${a1 >= a0 ? '+' : '−'}${Math.abs(a1 - a0).toFixed(4)})`;
    }
    return `<li dir="auto"><b>${esc(m[1])}</b>: total ${m[2]} → ${m[3]}${m[4] ? ` (${esc(m[4])})` : ''}${more ? `<br><small>${esc(more)}</small>` : ''}</li>`;
  }).join('') || '<li>No change seen yet</li>';
  const hl = state.history;
  const noteFor = (i) => {
    const h = hl[i], p = hl[i - 1];
    if (!p) return 'First record';
    if (p.total === h.total && JSON.stringify(p.stars) === JSON.stringify(h.stars)) return 'No change (first check of the day)';
    if (p.stars && h.stars) return describeChange(p, h);
    const d = h.total - p.total;
    return `${d > 0 ? '+' : '−'}${Math.abs(d)} review${Math.abs(d) === 1 ? '' : 's'} (stars not recorded then)`;
  };
  const history = hl.map((h, i) => [h, i]).slice(-14).reverse().map(([h, i]) => `<tr><td>${esc(h.at)}<br><small class="muted">${esc(noteFor(i))}</small></td><td>${num(h.total)}</td>${
    ['5', '4', '3', '2', '1'].map((k) => `<td>${h.stars ? num(h.stars[k]) : '–'}</td>`).join('')}</tr>`).join('');
  const chips = (names) => `<ul class="chips">${names.map((n) => `<li dir="auto">${esc(n)}</li>`).join('') || '<li class="none">None</li>'}</ul>`;
  const panel = (cls, title, note, names) =>
    `<section class="${cls}"><h2>${title}<b>${names.length}</b></h2><p>${esc(note)}</p>${chips(names)}</section>`;
  const gap = ow ? ow.total - total : 0;
  const kpi = (label, value, sub) => `<div class="kpi"><span>${label}</span><strong>${value}</strong><small>${sub}</small></div>`;

  const explain = `<section class="note"><strong>What these mean</strong><ul class="how2">
<li><b>Your owner list</b> is the list inside your Google Business account. The public checker cannot open it (it needs your Google login), so it is read by hand and only changes when someone reads it. Last read: ${ow ? esc(ow.at) : 'never'}. Google's automatic access (the API) has not been approved yet.</li>
<li><b>Found by wording</b>: for each review that has enough words, the checker searches Google Maps the way any customer would (signed out) for a few of its own words. If that review appears under its writer's name, it is publicly visible. ${au ? `At the last full check (${esc(au.at)}), ${num(au.found)} of ${num(au.searchable)} were found.` : ''} "Not found" does not prove a review is hidden: common words match hundreds of reviews.</li>
<li><b>Not found by public search</b>: reviews we looked up by their wording and did not find. Rechecked about every 3 hours.</li>
<li><b>Gone</b>: reviews that were in the owner list before and are not now. Google may have removed them, or the customer may have deleted them. This page cannot tell which.</li>
<li><b>New</b>: the newest reviews in the owner list. <b>Showing publicly</b>: reviews found by that signed-out search.</li>
</ul></section>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="robots" content="noindex,nofollow">
<title>Workshop reviews</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f5f7;color:#141a2b;font:16px/1.45 'Segoe UI',system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:28px 18px 48px}
h1{margin:0;font-size:26px}
.top{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center;justify-content:space-between;margin-bottom:20px}
.top p{margin:2px 0 0;color:#5a6275;font-size:14px} a{color:#2b3a86}
button.btn{background:#2b3a86;color:#fff;border:0;font:inherit;font-weight:600;padding:10px 22px;border-radius:8px;cursor:pointer} button.btn[disabled]{opacity:.6;cursor:wait}
#msg{margin:8px 0 0;font-size:14px;color:#5a6275;text-align:right}
#setup{display:none;background:#fff;border-radius:10px;padding:14px 18px;margin:0 0 16px;border-left:5px solid #d08a12;font-size:14px}
#setup ol{margin:6px 0;padding-left:20px} #setup input{font:inherit;padding:6px 8px;width:min(420px,100%);margin-right:6px} #setup button{font:inherit;padding:6px 14px}
.kpis{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));margin-bottom:16px}
.kpi{background:#fff;border-radius:10px;padding:16px 18px;border-top:5px solid #2b3a86;display:flex;flex-direction:column}
.kpi span{color:#5a6275;font-size:14px} .kpi strong{font-size:38px;line-height:1.15} .kpi small{color:#5a6275;font-size:13px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));margin-bottom:16px;align-items:start}
section{background:#fff;border-radius:10px;padding:18px 20px;border-top:5px solid #9aa3b5}
.gone{border-color:#c0392b} .hidden{border-color:#d08a12} .new{border-color:#1e8a52} .live{border-color:#2b3a86}
h2{display:flex;justify-content:space-between;align-items:baseline;margin:0 0 6px;font-size:18px} h2 b{font-size:28px;line-height:1}
section p{margin:4px 0 12px;color:#5a6275;font-size:14px}
ul{margin:0;padding:0;list-style:none} .list li{padding:6px 0;border-top:1px solid #eceef2}
.chips{display:flex;flex-wrap:wrap;gap:6px} .chips li{background:#eef0f6;border-radius:999px;padding:3px 11px;font-size:14px} .chips li.none{background:none;padding:0;color:#5a6275}
.bar{display:flex;align-items:center;gap:10px;font-size:14px;margin:7px 0} .bar span{width:48px}
.bar i{flex:1;height:10px;background:#eceef2;border-radius:5px;overflow:hidden}
.bar u{display:block;height:100%;background:#2b3a86} .bar em{width:42px;text-align:right;font-style:normal}
table{width:100%;border-collapse:collapse;font-size:14px} td,th{padding:6px 0;border-top:1px solid #eceef2;text-align:right} th{border-top:0;font-weight:600;color:#5a6275;font-size:13px}
td:first-child,th:first-child{text-align:left}
td:not(:first-child),th:not(:first-child){padding-left:9px;white-space:nowrap} table.mv td:nth-child(2),table.mv th:nth-child(2){white-space:normal}
.note{background:#fff;border-radius:10px;padding:14px 18px;margin-bottom:16px;font-size:14px;color:#3a4256;border-left:5px solid #9aa3b5}
details summary{cursor:pointer;color:#2b3a86;font-weight:600;margin-top:2px}
.col{display:grid;gap:16px;align-content:start}
.how ul{margin:6px 0 0;padding-left:20px;list-style:disc} .how li{padding:2px 0}
.rep .big{font-size:28px;font-weight:700} .rep li{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid #eceef2}
.ok{color:#1e8a52;font-weight:600} .wait{color:#8a6a12;font-weight:600} .rep .small{font-size:13px;margin:12px 0 0}
details.admin{background:#fff;border-radius:10px;padding:12px 18px;margin-top:16px;border-left:5px solid #9aa3b5}
details.admin>summary{margin:0} .rep h2 b{font-size:22px;text-align:right}
details.admin .grid{margin-top:14px}
.tabr{position:absolute;opacity:0;pointer-events:none}
.tabbar{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 18px;padding:6px 0 4px}
.tabbar label{padding:11px 24px;border-radius:10px;background:#e1e4ed;color:#2b3a86;font-weight:600;cursor:pointer;
box-shadow:inset 0 2px 4px rgba(20,26,43,.14);transform:translateY(2px);
transition:transform .2s ease,box-shadow .2s ease,background-color .2s ease,color .2s ease}
.tabbar label:hover{background:#d3d8e7;transform:translateY(0)}
.tabbar label:active{transform:translateY(1px) scale(.98)}
#t1:checked~.tabbar label[for=t1],#t2:checked~.tabbar label[for=t2]{background:#2b3a86;color:#fff;transform:translateY(-4px);
box-shadow:0 10px 18px -6px rgba(43,58,134,.55),0 2px 4px rgba(20,26,43,.2)}
#t1:focus-visible~.tabbar label[for=t1],#t2:focus-visible~.tabbar label[for=t2]{outline:3px solid #d08a12;outline-offset:3px}
.pane{display:none} #t1:checked~#p1,#t2:checked~#p2{display:block;animation:rise .3s ease both}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.tabbar label,.pane{transition:none;animation:none!important}}
body{-webkit-user-select:none;user-select:none;caret-color:transparent} .chips,.chips li{-webkit-user-select:text;user-select:text}
.muted{color:#5a6275;font-size:12px} .how2{margin:6px 0 0;padding-left:20px;list-style:disc} .how2 li{padding:3px 0}
.nw{white-space:nowrap;padding-left:10px}.bad{color:#c0392b;font-weight:600} .big{font-size:24px;font-weight:700}
@media(max-width:600px){.bf{display:none} .chart text{font-size:21px} table.mv td:nth-child(2){padding-left:6px} .tabbar label{flex:1;text-align:center}} .kpi strong.ok,.kpi strong.bad{font-weight:700}
table.mv td:nth-child(2){text-align:left;padding-left:12px} table.mv th:nth-child(2){text-align:left;padding-left:12px}
.chart{width:100%;height:auto;display:block} .chart line{stroke:#e3e6ed} .chart text{fill:#5a6275;font-size:12px}
.chart path{fill:none;stroke:#2b3a86;stroke-width:2.5;stroke-linejoin:round} .chart circle{fill:#2b3a86} .chart circle.mk{fill:none;stroke:#1e8a52;stroke-width:2.5}
.ring{display:inline-block;width:12px;height:12px;border:2.5px solid #1e8a52;border-radius:50%;vertical-align:-2px}
section .small{font-size:13px;margin:10px 0 0}
</style></head><body><main>
<div class="top"><div><h1>Umar Mushtaq Auto Repairs: Google reviews</h1>
<p><a href="${URL}" target="_blank" rel="noopener">Open our listing on Google Maps</a> to see the reviews yourself.</p>
<p id="last">Last checked ${esc(state.lastCheck)} (Abu Dhabi time). Checked automatically about every 15 minutes while the workshop is open (Saturday to Thursday, 8:00 to 21:00), and every hour at other times.</p></div>
</div>
<div class="kpis">
${kpi('Total on Google', num(total), `Reviews on our <a href="${URL}" target="_blank" rel="noopener">Google Maps page</a>`)}
${kpi('Average rating', average.toFixed(2), `Google shows ${average.toFixed(1)} out of 5`)}
${rep ? kpi('Unfair reviews removed', `${rep.removed} of ${rep.sent}`, `Reported by us, removed by Google`) : ''}
${rep && rep.gone ? kpi('Reviews that disappeared', rep.gone.length, `${rep.gone.filter((x) => x.stars < 4).length} low-star and ${rep.gone.filter((x) => x.stars >= 4).length} five-star, since 13 Dec`) : ''}
${hiddenItems(state, rep).length ? kpi('Went hidden', hiddenItems(state, rep).length, `Were visible in public search, not any more${cameBack(state).length ? `. ${cameBack(state).length} came back` : ''}`) : ''}
</div>
<div class="tabs">
<input class="tabr" type="radio" name="tab" id="t1" checked aria-label="Overview">
<input class="tabr" type="radio" name="tab" id="t2" aria-label="Rating history">
<div class="tabbar"><label for="t1">Overview</label><label for="t2">Rating history</label></div>
<div class="pane" id="p1">
<section class="note how"><strong>How to read this page</strong><ul>
<li><b>Total on Google:</b> how many reviews customers can see on our Google Maps page.</li>
<li><b>Average rating:</b> our stars out of 5. It moves a little each time a review is added or removed.</li>
<li><b>Stars:</b> how many reviews we have at each star level.</li>
<li><b>Reviews we reported:</b> unfair reviews we asked Google to remove, and what Google decided.</li>
<li><b>Count over time</b> and <b>Changes seen:</b> when the numbers went up or down.</li>
<li><b>Rating history tab:</b> how each added or removed review moved our average.</li>
</ul></section>
<div class="grid">
<div class="col">
<section class="live"><h2>Stars</h2>${bars}</section>
${rep ? `<section class="new rep"><h2>Reviews we reported<b>${rep.removed} of ${rep.sent} removed</b></h2><p>On ${esc(rep.sentAt)} we reported ${rep.sent} low-star reviews that looked unfair (no real experience, or no details). Google checks each report and can take up to 3 days. Last update: ${esc(rep.at)}.</p><ul class="list">${rep.items.map((x) => `<li><span>${x.stars}★ review</span>${x.removed ? '<span class="ok">Removed by Google</span>' : '<span class="wait">Still showing</span>'}</li>`).join('')}</ul><p class="small">A removed review is good news: it stops pulling our average down. Google decides each case, so not every report is accepted.</p></section>` : ''}
</div>
<section><h2>Count over time</h2><table><tr><th>Time</th><th>Total</th><th>5★</th><th>4★</th><th>3★</th><th>2★</th><th>1★</th></tr>${history}</table></section>
<section class="live"><h2>Changes seen</h2><ul class="list">${changes}</ul></section>
</div>
<details class="admin"><summary>Owner details (technical, can be ignored)</summary>
<div class="kpis" style="margin-top:14px">
${ow ? kpi('Your owner list', num(ow.total), `${ow.stars ? num(ow.stars['5']) + ' five-star, ' : ''}read ${esc(ow.at)}${gap ? `. ${num(Math.abs(gap))} ${gap > 0 ? 'more' : 'fewer'} than the public count` : ''}`) : ''}
${au ? kpi('Found by wording', `${num(au.found)} of ${num(au.searchable)}`, `${num(au.notFound)} not found (${esc(au.at)})`) : ''}
</div>
${ow ? `<div class="note">Your owner list holds ${num(ow.total)} reviews and Google's public count is ${num(total)}. Google's public count can lag, or leave out a review it is holding back; this page cannot see which one.${au ? ` ${num(au.searchable)} reviews have enough wording to look up by their own text, and ${num(au.found)} of those were found by a signed-out search. The other ${num(ow.total - au.searchable)} are star-only or too short to search.` : ''}</div>` : ''}
${explain}
<div class="grid">
${panel('hidden', 'Not found by public search', `Looked up by their own wording and not found. Short wording like "very good garage" matches hundreds of reviews, so a miss is not proof a review is hidden${state.watchAtText ? ` (last look ${state.watchAtText})` : ''}. Rechecked about every 3 hours.`, hidden)}
${panel('gone', 'Gone', `Showing earlier; not in the owner list under that name${ow ? ` (${ow.at})` : ''}.`, gone)}
${panel('new', 'New', `Newest reviews in the owner list${ow ? ` (${ow.at})` : ''}.`, fresh)}
</div>
<section class="new"><h2>Showing publicly<b>${showing.length}</b></h2><p>Tracked reviews found by a signed-out search at the last look.</p><details><summary>Show the names</summary><div style="height:8px"></div>${chips(showing)}</details></section>
</details>
</div>
<div class="pane" id="p2">
${historyTab(state, rep, gone)}
</div>
</div>
</main>
</body></html>
`;
}

function git(...args) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  return execFileSync('git', ['-C', SITE, ...args], { env, windowsHide: true, timeout: 90000, stdio: 'pipe' }).toString();
}

function publish() {
  git('add', 'index.html');
  if (git('status', '--porcelain').trim()) git('commit', '--quiet', '-m', 'Update review counts');
  git('push', '--quiet', 'origin', 'main');
}

(async () => {
  const state = JSON.parse(fs.readFileSync(file('state.json'), 'utf8'));
  const watch = JSON.parse(fs.readFileSync(file('watch.json'), 'utf8')).map((w) => ({ name: w.name, words: w.words }));
  const at = now();
  // Name look-ups need a window; a Linux machine without a display can only do the totals.
  const hasScreen = process.platform !== 'linux' || !!process.env.DISPLAY;
  const namesDue = hasScreen && !process.argv.includes('--skip-names') &&
    true;
  const { total, stars, names } = await readListing(namesDue ? async (page, listing) => {
    const sum = Object.values(listing.stars).reduce((a, b) => a + b, 0);
    if (!listing.total || Object.keys(listing.stars).length !== 5 || Math.abs(sum - listing.total) > 3) return null;
    // Work through the list in slices, picking up where the last run stopped.
    const start = (state.watchCursor || 0) % watch.length;
    const order = [...watch.slice(start), ...watch.slice(0, start)];
    log(`looking up the tracked reviewers, starting at ${start + 1} of ${watch.length}`);
    const r = await checkNames(page, order, log, Date.now() + 6 * 60 * 1000);
    r.start = start;
    return r;
  } : null);
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  // Refuse a partial or odd read so the page never shows wrong numbers.
  if (!total || Object.keys(stars).length !== 5 || Math.abs(sum - total) > 3 || Math.abs(total - state.total) > 100) {
    throw new Error(`unreliable read: total=${total} stars=${JSON.stringify(stars)}`);
  }
  const diffs = ['5', '4', '3', '2', '1'].filter((k) => stars[k] !== state.stars[k])
    .map((k) => `${k} star ${stars[k] > state.stars[k] ? '+' : '−'}${Math.abs(stars[k] - state.stars[k])}`);
  const changed = total !== state.total || diffs.length;
  if (changed) state.events.push(`${at}: ${num(state.total)} → ${num(total)}${diffs.length ? ` (${diffs.join(', ')})` : ''}`);
  // One row when the numbers change, and one per day so a quiet day still shows.
  const last = state.history[state.history.length - 1];
  if (changed || !last || last.at.split(',')[0] !== at.split(',')[0]) state.history.push({ at, total, stars });
  if (names && names.stopped) log(`name check stopped early: ${names.stopped}`);
  if (names && Object.keys(names.found).length) {
    const nowShowing = [], came = [], hiddenNow = [], removedNow = [];
    for (const [name, isShowing] of Object.entries(names.found)) {
      const w = state.watch[name] || (state.watch[name] = { status: 'hidden', since: at });
      if (isShowing) {
        if (w.status !== 'showing') {
          if (w.wasShowing) { came.push(name); Object.assign(w, { backAt: at, backFrom: w.since }); delete w.wasShowing; }
          else nowShowing.push(name);
          Object.assign(w, { status: 'showing', since: at });
        }
        // Remember the public counts at the moment it was last seen, to tell a hidden review from a deleted one later.
        Object.assign(w, { seenTotal: total, seenStars: stars });
      } else if (w.status === 'showing') {
        const dropped = w.seenTotal && total < w.seenTotal;
        const kind = dropped ? 'removed' : 'hidden';
        (dropped ? removedNow : hiddenNow).push(name);
        Object.assign(w, { status: 'hidden', since: at, wasShowing: true, showingSince: state.watchAtText || w.since, kind, seenDrop: dropped ? w.seenTotal - total : 0 });
        delete w.backAt; delete w.backFrom;
      }
    }
    const list = (a) => a.length > 3 ? `${a.slice(0, 3).join(', ')} and ${a.length - 3} more` : a.join(', ');
    if (nowShowing.length) state.events.push(`${at}: found by public search: ${list(nowShowing)}`);
    if (came.length) state.events.push(`${at}: back in public search: ${list(came)}`);
    if (hiddenNow.length) state.events.push(`${at}: no longer found by public search, public total did not drop (hidden): ${list(hiddenNow)}`);
    if (removedNow.length) state.events.push(`${at}: no longer found by public search, public total dropped (probably deleted): ${list(removedNow)}`);
    const done = Object.keys(names.found).length;
    state.watchCursor = (names.start + done) % watch.length;
    state.watchAt = new Date().toISOString();
    state.watchAtText = at;
    log(`name check done: ${done} of ${watch.length} answered, next starts at ${state.watchCursor + 1}`);
  }
  Object.assign(state, { total, stars, lastCheck: at });
  if (!dryRun) git('pull', '--rebase', '--autostash', '--quiet');
  fs.writeFileSync(path.join(SITE, 'index.html'), render(state, JSON.parse(fs.readFileSync(file('reported.json'), 'utf8')), fs.existsSync(file('owner.json')) ? JSON.parse(fs.readFileSync(file('owner.json'), 'utf8')) : null));
  if (!dryRun) publish();
  fs.writeFileSync(file('state.json'), JSON.stringify(state, null, 1));
  log(`ok total=${total}${dryRun ? ' (not pushed)' : ''}`);
})().catch((err) => {
  log(`FAILED ${String(err.stderr || err.message || err).split('\n')[0].slice(0, 300)}`);
  process.exit(1);
});
