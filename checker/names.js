// Looks up each tracked reviewer in the public Maps review search (signed out) and says who is showing.
// Every lookup is bracketed by a control search whose answer is known, so a frozen search box
// cannot pass for "not found".
const CONTROLS = [['ZAC', 'Ahmed Bakry'], ['camry 2016', 'Kazi Masum']];

async function cards(page) {
  return page.$$eval('div[data-review-id][aria-label]', (ds) => [...new Set(ds.map((d) => d.getAttribute('aria-label').trim()))]);
}

async function search(page, q) {
  const input = () => page.locator('input:not([role="combobox"])').filter({ visible: true }).first();
  if (!(await input().count())) {
    await page.locator('button[aria-label="Search reviews"]').first().click();
    await page.waitForTimeout(1500);
  }
  if (!(await input().count())) return null;
  await input().fill(q);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3800);
  return cards(page);
}

// watch: [{ name, words: [] }]. Returns { found: {name: true|false}, stopped: string|null }
async function checkNames(page, watch, log, deadline) {
  const found = {};
  let turn = 0;
  const control = async () => {
    const [q, who] = CONTROLS[turn++ % 2];
    let c = await search(page, q);
    if (!c || !c.includes(who)) { await page.waitForTimeout(3500); c = await cards(page); }
    return c.includes(who) ? c : null;
  };
  for (const { name, words } of watch) {
    if (Date.now() > deadline) return { found, stopped: 'time ran out' };
    let ok = false;
    for (const q of [...words, name]) {
      const c = await control();
      if (!c) return { found, stopped: `search box froze before ${name}` };
      const r = await search(page, q);
      if (r && r.some((n) => n.toLowerCase() === name.toLowerCase())) { ok = true; break; }
      if (!r || r.join('|') === c.join('|')) {
        if (!(await control())) return { found, stopped: `search box froze at ${name}` };
      }
    }
    found[name] = ok;
    log(`  ${name}: ${ok ? 'showing' : 'not found'}`);
  }
  if (!(await control()) || !(await control())) {
    // the last answers cannot be trusted: drop the not-found ones
    for (const k of Object.keys(found)) if (!found[k]) delete found[k];
    return { found, stopped: 'search stalled at the end, not-found answers dropped' };
  }
  return { found, stopped: null };
}

module.exports = { checkNames };
