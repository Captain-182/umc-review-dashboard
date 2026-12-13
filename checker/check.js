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

function render(state) {
  const { total, stars } = state;
  const entries = Object.entries(state.watch || {});
  const pick = (f) => entries.filter(([, v]) => f(v)).map(([n]) => n);
  const showing = pick((v) => v.status === 'showing');
  const gone = pick((v) => v.status === 'gone');
  const hidden = pick((v) => v.status === 'hidden');
  const fresh = ((state.owner && state.owner.newest) || []).map((x) => `${x.name} (${x.stars}★, ${x.when})`);
  const au = state.audit;
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  const average = ['1', '2', '3', '4', '5'].reduce((a, k) => a + k * stars[k], 0) / sum;
  const bars = ['5', '4', '3', '2', '1'].map((k) =>
    `<div class="bar"><span>${k} star</span><i><u style="width:${(stars[k] / sum * 100).toFixed(1)}%"></u></i><em>${num(stars[k])}</em></div>`).join('');
  const changes = state.events.slice(-20).reverse().map((e) => `<li dir="auto">${esc(e)}</li>`).join('') || '<li>No change seen yet</li>';
  const history = state.history.slice(-16).reverse().map((h) => `<tr><td>${esc(h.at)}</td><td>${num(h.total)}</td>${
    ['5', '4', '3', '2', '1'].map((k) => `<td>${h.stars ? num(h.stars[k]) : ''}</td>`).join('')}</tr>`).join('');
  const panel = (cls, title, note, names) =>
    `<section class="${cls}"><h2>${title}<b>${names.length}</b></h2><p>${esc(note)}</p><ul>${names.map((n) => `<li dir="auto">${esc(n)}</li>`).join('') || '<li>None</li>'}</ul></section>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="300">
<title>Workshop reviews</title>
<style>
body{margin:0;background:#f4f5f7;color:#141a2b;font:16px/1.45 'Segoe UI',system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:28px 18px 48px}
h1{margin:0;font-size:26px} header p{margin:2px 0 22px;color:#5a6275}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));margin-bottom:16px}
section{background:#fff;border-radius:10px;padding:18px 20px;border-top:5px solid #9aa3b5}
.gone{border-color:#c0392b} .hidden{border-color:#d08a12} .new{border-color:#1e8a52} .old{border-color:#d08a12} .live{border-color:#2b3a86}
h2{display:flex;justify-content:space-between;margin:0 0 6px;font-size:18px} h2 b{font-size:30px;line-height:1}
section p{margin:4px 0 10px;color:#5a6275;font-size:14px}
ul{margin:0;padding:0;list-style:none} li{padding:5px 0;border-top:1px solid #eceef2;text-align:left}
.total{font-size:46px;font-weight:700;line-height:1.1}
.bar{display:flex;align-items:center;gap:10px;font-size:14px;margin:5px 0} .bar span{width:48px}
.bar i{flex:1;height:9px;background:#eceef2;border-radius:5px;overflow:hidden}
.bar u{display:block;height:100%;background:#2b3a86} .bar em{width:40px;text-align:right;font-style:normal}
table{width:100%;border-collapse:collapse} td{padding:5px 0;border-top:1px solid #eceef2} td+td{text-align:right}
a.btn{display:inline-block;background:#2b3a86;color:#fff;text-decoration:none;font-weight:600;padding:8px 18px;border-radius:8px} .hint{color:#5a6275;font-size:14px;margin-left:8px}
th{font-weight:600;color:#5a6275;font-size:13px;text-align:right;padding-bottom:4px} th:first-child{text-align:left}
.wide{grid-column:1/-1} details summary{cursor:pointer;color:#2b3a86;margin-top:6px}
</style></head><body><main>
<header><h1>Umar Mushtaq Auto Repairs: Google reviews</h1>
<p>Last checked ${esc(state.lastCheck)} (Abu Dhabi time). Totals are checked automatically about every 15 minutes, Saturday to Thursday, 8:00 to 21:00.</p>
<p><a class="btn" href="https://github.com/Captain-182/umc-review-dashboard/actions/workflows/check-now.yml" target="_blank" rel="noopener">Check now</a> <span class="hint">Opens GitHub. Sign in as the owner, press <b>Run workflow</b>, and this page updates in about a minute.</span></p></header>
<div class="grid">
<section class="live"><h2>Total on Google</h2><div class="total">${num(total)}</div><p><b>${average.toFixed(2)}</b> out of 5 on average (Google shows ${average.toFixed(1)})</p>${state.owner && state.owner.total !== total ? `<p>Your owner list showed <b>${num(state.owner.total)}</b> reviews (${num(state.owner.stars['5'])} five-star) on ${esc(state.owner.at)}. Google counts ${num(total)} for the public, so ${num(Math.abs(state.owner.total - total))} ${state.owner.total > total ? 'is' : 'are'} not counted publicly.</p>` : ''}${bars}</section>
<section class="live"><h2>Changes seen</h2><p>Net change between checks. A drop means a review is no longer counted.</p><ul>${changes}</ul></section>
<section><h2>Count over time</h2><p>Newest first. A row is added when the numbers change, and once a day.</p><table><tr><th>Time</th><th>Total</th><th>5★</th><th>4★</th><th>3★</th><th>2★</th><th>1★</th></tr>${history}</table></section>
</div>
${au ? `<header><p><b>Full check, ${esc(au.at)}.</b> Your owner list holds ${num(au.total)} reviews. ${num(au.searchable)} of them have enough wording to look up on Google as the public sees it: ${num(au.found)} were found, ${num(au.notFound)} were not. The other ${num(au.total - au.searchable)} have no text, or too little, to look up (star-only ratings, one-word reviews).</p></header>` : ''}
<div class="grid">
${panel('hidden', 'In your list, not found by public search', `Searched by their own wording and not found. Short wording like "very good garage" matches hundreds of reviews, so a miss is not proof it is hidden${state.watchAtText ? ` (last look ${state.watchAtText})` : ''}. Rechecked automatically about every 3 hours.`, hidden)}
${panel('gone', 'Gone', `Not in your owner list under that name any more${state.owner ? ` (${state.owner.at})` : ''}. They were showing before.`, gone)}
${panel('new', 'New', `Reviews from about the last 2 weeks${state.owner ? `, from your owner list on ${state.owner.at}` : ''}.`, fresh)}
</div>
<div class="grid"><section class="new wide"><h2>Showing publicly<b>${showing.length}</b></h2><p>Tracked reviews found by public search at the last look.</p><details><summary>Show the names</summary><ul>${showing.map((n) => `<li dir="auto">${esc(n)}</li>`).join('')}</ul></details></section></div>
</main></body></html>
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
    (process.argv.includes('--names-now') || !state.watchAt || Date.now() - Date.parse(state.watchAt) > 170 * 60 * 1000);
  const { total, stars, names } = await readListing(namesDue ? async (page, listing) => {
    const sum = Object.values(listing.stars).reduce((a, b) => a + b, 0);
    if (!listing.total || Object.keys(listing.stars).length !== 5 || Math.abs(sum - listing.total) > 3) return null;
    // Work through the list in slices, picking up where the last run stopped.
    const start = (state.watchCursor || 0) % watch.length;
    const order = [...watch.slice(start), ...watch.slice(0, start)];
    log(`looking up the tracked reviewers, starting at ${start + 1} of ${watch.length}`);
    const r = await checkNames(page, order, log, Date.now() + 14 * 60 * 1000);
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
    for (const [name, isShowing] of Object.entries(names.found)) {
      const w = state.watch[name] || (state.watch[name] = { status: 'hidden', since: at });
      if (isShowing && w.status !== 'showing') {
        state.events.push(`${at}: ${name} ${w.status === 'gone' ? 'is back' : 'is showing publicly now'}`);
        Object.assign(w, { status: 'showing', since: at });
      } else if (!isShowing && w.status === 'showing') {
        state.events.push(`${at}: ${name} is no longer found by public search`);
        Object.assign(w, { status: 'hidden', since: at });
      }
    }
    const done = Object.keys(names.found).length;
    state.watchCursor = (names.start + done) % watch.length;
    state.watchAt = new Date().toISOString();
    state.watchAtText = at;
    log(`name check done: ${done} of ${watch.length} answered, next starts at ${state.watchCursor + 1}`);
  }
  Object.assign(state, { total, stars, lastCheck: at });
  if (!dryRun) git('pull', '--rebase', '--autostash', '--quiet');
  fs.writeFileSync(path.join(SITE, 'index.html'), render(state));
  if (!dryRun) publish();
  fs.writeFileSync(file('state.json'), JSON.stringify(state, null, 1));
  log(`ok total=${total}${dryRun ? ' (not pushed)' : ''}`);
})().catch((err) => {
  log(`FAILED ${String(err.stderr || err.message || err).split('\n')[0].slice(0, 300)}`);
  process.exit(1);
});
