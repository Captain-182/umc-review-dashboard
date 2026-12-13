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
  const fresh = ((state.owner && state.owner.newest) || []).map((x) => `\u2068${x.name}\u2069 (${x.stars}★, ${x.when})`);
  const au = state.audit;
  const ow = state.owner;
  const sum = Object.values(stars).reduce((a, b) => a + b, 0);
  const average = ['1', '2', '3', '4', '5'].reduce((a, k) => a + k * stars[k], 0) / sum;
  const bars = ['5', '4', '3', '2', '1'].map((k) =>
    `<div class="bar"><span>${k} star</span><i><u style="width:${(stars[k] / sum * 100).toFixed(1)}%"></u></i><em>${num(stars[k])}</em></div>`).join('');
  const changes = state.events.slice(-12).reverse().map((e) => `<li dir="auto">${esc(e)}</li>`).join('') || '<li>No change seen yet</li>';
  const history = state.history.slice(-14).reverse().map((h) => `<tr><td>${esc(h.at)}</td><td>${num(h.total)}</td>${
    ['5', '4', '3', '2', '1'].map((k) => `<td>${h.stars ? num(h.stars[k]) : '–'}</td>`).join('')}</tr>`).join('');
  const chips = (names) => `<ul class="chips">${names.map((n) => `<li dir="auto">${esc(n)}</li>`).join('') || '<li class="none">None</li>'}</ul>`;
  const panel = (cls, title, note, names) =>
    `<section class="${cls}"><h2>${title}<b>${names.length}</b></h2><p>${esc(note)}</p>${chips(names)}</section>`;
  const gap = ow ? ow.total - total : 0;
  const kpi = (label, value, sub) => `<div class="kpi"><span>${label}</span><strong>${value}</strong><small>${sub}</small></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' https://api.github.com">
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
.note{background:#fff;border-radius:10px;padding:14px 18px;margin-bottom:16px;font-size:14px;color:#3a4256;border-left:5px solid #9aa3b5}
details summary{cursor:pointer;color:#2b3a86;font-weight:600;margin-top:2px}
</style></head><body><main>
<div class="top"><div><h1>Umar Mushtaq Auto Repairs: Google reviews</h1>
<p><a href="${URL}" target="_blank" rel="noopener">Open the listing on Google Maps</a> to see the reviews yourself.</p>
<p id="last">Last checked ${esc(state.lastCheck)} (Abu Dhabi time). Checked automatically about every 15 minutes, Saturday to Thursday, 8:00 to 21:00.</p></div>
<div><button class="btn" id="go" type="button">Check now</button><p id="msg"></p></div></div>
<div id="setup"><b>Set up Check now (once, on this device)</b>
<ol><li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub: new fine-grained token</a> (signed in as the repository owner).</li>
<li>Name it "dashboard". Repository access: <i>Only select repositories</i> &rarr; umc-review-dashboard. Permissions &rarr; Repository &rarr; <i>Actions: Read and write</i>. Create it and copy it.</li>
<li>Paste it here. It is saved only in this browser and never sent anywhere except GitHub.</li></ol>
<input id="tok" type="password" placeholder="Paste token" autocomplete="off"><button id="save" type="button">Save</button> <button id="forget" type="button">Forget saved token</button></div>
<div class="kpis">
${kpi('Total on Google', num(total), `Public count, read from <a href="${URL}" target="_blank" rel="noopener">Google Maps</a>`)}
${kpi('Average rating', average.toFixed(2), `Google shows ${average.toFixed(1)}`)}
${ow ? kpi('Your owner list', num(ow.total), `${num(ow.stars['5'])} five-star, read ${esc(ow.at)}${gap ? `. ${num(Math.abs(gap))} ${gap > 0 ? 'more' : 'fewer'} than the public count` : ''}`) : ''}
${au ? kpi('Found by wording', `${num(au.found)} of ${num(au.searchable)}`, `${num(au.notFound)} not found (${esc(au.at)})`) : ''}
</div>
<div class="grid">
<section class="live"><h2>Stars</h2>${bars}</section>
<section><h2>Count over time</h2><table><tr><th>Time</th><th>Total</th><th>5★</th><th>4★</th><th>3★</th><th>2★</th><th>1★</th></tr>${history}</table></section>
<section class="live"><h2>Changes seen</h2><ul class="list">${changes}</ul></section>
</div>
${ow ? `<div class="note">Your owner list holds ${num(ow.total)} reviews and Google's public count is ${num(total)}. Google's public count can lag, or leave out a review it is holding back; this page cannot see which one.${au ? ` ${num(au.searchable)} reviews have enough wording to look up by their own text, and ${num(au.found)} of those were found by a signed-out search. The other ${num(ow.total - au.searchable)} are star-only or too short to search.` : ''}</div>` : ''}
<div class="grid">
${panel('hidden', 'Not found by public search', `Looked up by their own wording and not found. Short wording like "very good garage" matches hundreds of reviews, so a miss is not proof a review is hidden${state.watchAtText ? ` (last look ${state.watchAtText})` : ''}. Rechecked about every 3 hours.`, hidden)}
${panel('gone', 'Gone', `Showing earlier; not in the owner list under that name${ow ? ` (${ow.at})` : ''}.`, gone)}
${panel('new', 'New', `Newest reviews in the owner list${ow ? ` (${ow.at})` : ''}.`, fresh)}
</div>
<section class="new"><h2>Showing publicly<b>${showing.length}</b></h2><p>Tracked reviews found by a signed-out search at the last look.</p><details><summary>Show the names</summary><div style="height:8px"></div>${chips(showing)}</details></section>
</main>
<script>
(function(){
var REPO='Captain-182/umc-review-dashboard',KEY='umc_gh_token',go=document.getElementById('go'),msg=document.getElementById('msg'),setup=document.getElementById('setup'),tok=document.getElementById('tok');
function say(t){msg.textContent=t}
function api(path,opt){opt=opt||{};var h={'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};var t=localStorage.getItem(KEY);if(opt.auth&&t)h.Authorization='Bearer '+t;return fetch('https://api.github.com/repos/'+REPO+path,{method:opt.method||'GET',headers:h,body:opt.body})}
function wait(ms){return new Promise(function(r){setTimeout(r,ms)})}
document.getElementById('save').onclick=function(){var v=tok.value.trim();if(v){localStorage.setItem(KEY,v);tok.value='';setup.style.display='none';say('Saved. Press Check now.')}};
document.getElementById('forget').onclick=function(){localStorage.removeItem(KEY);say('Token removed from this browser.')};
go.onclick=async function(){
 if(!localStorage.getItem(KEY)){setup.style.display='block';say('Set up once, then press Check now again.');return}
 go.disabled=true;say('Starting the check…');
 try{
  var since=Date.now()-5000;
  var r=await api('/actions/workflows/check-now.yml/dispatches',{method:'POST',auth:true,body:JSON.stringify({ref:'main',inputs:{names:'false'}})});
  if(r.status===401||r.status===403||r.status===404){if(r.status===401)localStorage.removeItem(KEY);setup.style.display='block';throw new Error('GitHub did not accept the token ('+r.status+'). Make a new one with Actions: Read and write.')}
  if(r.status!==204)throw new Error('GitHub answered '+r.status);
  say('Checking Google Maps… about a minute.');
  var done=false;
  for(var i=0;i<40&&!done;i++){await wait(6000);
   var q=await api('/actions/workflows/check-now.yml/runs?per_page=1');var j=await q.json();var run=j.workflow_runs&&j.workflow_runs[0];
   if(run&&Date.parse(run.created_at)>=since&&run.status==='completed'){done=true;if(run.conclusion!=='success')throw new Error('The check ended with: '+run.conclusion)}}
  if(!done)throw new Error('Still running; reload this page in a minute.');
  say('Done. Loading the new numbers…');await wait(25000);location.reload();
 }catch(e){say(e.message);go.disabled=false}
};
})();
</script></body></html>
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
    const nowShowing = [], notFound = [];
    for (const [name, isShowing] of Object.entries(names.found)) {
      const w = state.watch[name] || (state.watch[name] = { status: 'hidden', since: at });
      if (isShowing && w.status !== 'showing') { nowShowing.push(name); Object.assign(w, { status: 'showing', since: at }); }
      else if (!isShowing && w.status === 'showing') { notFound.push(name); Object.assign(w, { status: 'hidden', since: at }); }
    }
    const list = (a) => a.length > 3 ? `${a.slice(0, 3).join(', ')} and ${a.length - 3} more` : a.join(', ');
    if (nowShowing.length) state.events.push(`${at}: found by public search: ${list(nowShowing)}`);
    if (notFound.length) state.events.push(`${at}: no longer found by public search: ${list(notFound)}`);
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
