// Reads the workshop's public Google Maps listing (signed out) and updates the dashboard.
// Reads only: review total and number per star. Names are not available signed out.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright-core');

const URL = 'https://www.google.com/maps/place/Workshop+Umar+Mushtaq+Auto+Repairs+LLC/@24.378834,54.5142621,17z/data=!4m8!3m7!1s0x3e5e41292df09ee3:0xa0fa4c15565ad37a!8m2!3d24.378834!4d54.5142621!9m1!1b1!16s%2Fg%2F11b8_x9kn6?hl=en';
const file = (n) => path.join(__dirname, n);
const SITE = process.env.SITE_DIR || file('site');
const dryRun = process.argv.includes('--no-push');

const now = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
const log = (msg) => { console.log(msg); fs.appendFileSync(file('check.log'), `${new Date().toISOString()} ${msg}\n`); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => n.toLocaleString('en-US');

async function readListing() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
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
    return { total, stars };
  } finally {
    await browser.close();
  }
}

function render(state) {
  const { total, stars, full } = state;
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  const average = ['1', '2', '3', '4', '5'].reduce((a, k) => a + k * stars[k], 0) / sum;
  const bars = ['5', '4', '3', '2', '1'].map((k) =>
    `<div class="bar"><span>${k} star</span><i><u style="width:${(stars[k] / sum * 100).toFixed(1)}%"></u></i><em>${num(stars[k])}</em></div>`).join('');
  const changes = state.events.slice(-12).reverse().map((e) => `<li>${esc(e)}</li>`).join('') || '<li>No change seen yet</li>';
  const history = state.history.slice(-12).map((h) => `<tr><td>${esc(h.at)}</td><td>${num(h.total)}</td></tr>`).join('');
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
.gone{border-color:#c0392b} .new{border-color:#1e8a52} .old{border-color:#d08a12} .live{border-color:#2b3a86}
h2{display:flex;justify-content:space-between;margin:0 0 6px;font-size:18px} h2 b{font-size:30px;line-height:1}
section p{margin:4px 0 10px;color:#5a6275;font-size:14px}
ul{margin:0;padding:0;list-style:none} li{padding:5px 0;border-top:1px solid #eceef2;text-align:left}
.total{font-size:46px;font-weight:700;line-height:1.1}
.bar{display:flex;align-items:center;gap:10px;font-size:14px;margin:5px 0} .bar span{width:48px}
.bar i{flex:1;height:9px;background:#eceef2;border-radius:5px;overflow:hidden}
.bar u{display:block;height:100%;background:#2b3a86} .bar em{width:40px;text-align:right;font-style:normal}
table{width:100%;border-collapse:collapse} td{padding:5px 0;border-top:1px solid #eceef2} td+td{text-align:right}
</style></head><body><main>
<header><h1>Umar Mushtaq Auto Repairs: Google reviews</h1>
<p>Last checked ${esc(state.lastCheck)} (Abu Dhabi time). Totals are checked automatically about every 15 minutes, Saturday to Thursday, 8:00 to 21:00.</p></header>
<div class="grid">
<section class="live"><h2>Total on Google</h2><div class="total">${num(total)}</div><p>Average ${average.toFixed(1)} stars</p>${bars}</section>
<section class="live"><h2>Changes seen</h2><p>Net change between checks. A drop means a review is no longer counted.</p><ul>${changes}</ul></section>
<section><h2>Count over time</h2><table>${history}</table></section>
</div>
<header><p>Names below are from the last full check, ${esc(full.at)}. They are not checked automatically.</p></header>
<div class="grid">
${panel('gone', 'Gone', 'Were showing on 8 Dec, not found on 11 Dec.', full.gone)}
${panel('new', 'New', 'First seen on 11 Dec.', full.added)}
${panel('old', 'Missing from before', 'Not found when last searched on 8 Dec.', full.missing)}
</div>
<div class="grid">${panel('', 'Could not confirm', 'Never found by name or wording.', full.unsure)}</div>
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
  const { total, stars } = await readListing();
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  // Refuse a partial or odd read so the page never shows wrong numbers.
  if (!total || Object.keys(stars).length !== 5 || Math.abs(sum - total) > 3 || Math.abs(total - state.total) > 100) {
    throw new Error(`unreliable read: total=${total} stars=${JSON.stringify(stars)}`);
  }
  const at = now();
  const diffs = ['5', '4', '3', '2', '1'].filter((k) => stars[k] !== state.stars[k])
    .map((k) => `${k} star ${stars[k] > state.stars[k] ? '+' : '−'}${Math.abs(stars[k] - state.stars[k])}`);
  if (total !== state.total || diffs.length) {
    state.events.push(`${at}: ${num(state.total)} → ${num(total)}${diffs.length ? ` (${diffs.join(', ')})` : ''}`);
    state.history.push({ at, total });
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
