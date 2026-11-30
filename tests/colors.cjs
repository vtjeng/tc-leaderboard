// Run against a served checkout or production with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
const styles = page => page.locator('#tbody tr .key[aria-pressed="true"]').evaluateAll(buttons => Object.fromEntries(buttons.map(button => [
  button.closest('tr').dataset.team,
  { color: button.style.getPropertyValue('--c'), swatch: button.style.getPropertyValue('--swatch') },
])));
(async () => {
  const browser = await chromium.launch();
  try {
    // The real phase-two roster has twelve finalists, whose styles must stay distinct.
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}?phase=2&teams=`);
    await ready(page);
    const teams = await page.locator('#tbody tr').evaluateAll(rows => rows.map(row => row.dataset.team));
    assert.equal(teams.length, 12); // Phase two's fixed finalist roster.
    for (const team of teams) await page.locator(`tr[data-team="${team}"] .key`).click();
    const original = await styles(page);
    assert.equal(Object.keys(original).length, teams.length, 'every finalist can be highlighted at once');
    assert.equal(new Set(Object.values(original).map(s => s.swatch)).size, teams.length);
    for (const team of teams) {
      const legend = page.locator('#legend .chip').filter({ hasText: team }).locator('.linekey');
      assert.equal(await legend.evaluate(el => el.style.getPropertyValue('--swatch')), original[team].swatch);
    }
    assert.ok(Object.values(original).every(s => !s.swatch.includes('gradient')), 'every finalist has a solid colour');
    // Removing and re-adding a team cannot repaint any team.
    const key = page.locator(`tr[data-team="${teams.at(-1)}"] .key`);
    await key.click();
    await key.click();
    assert.deepEqual(await styles(page), original);
    const shared = page.url();
    await page.locator('label:has(#phase-one)').click();
    const phaseOne = await styles(page);
    for (const team of teams.filter(team => phaseOne[team])) assert.deepEqual(phaseOne[team], original[team]);
    await page.locator('label:has(#phase-two)').click();
    assert.deepEqual(await styles(page), original);
    // Reverse the query order: a shared link records selection, not colours.
    const reversed = new URL(shared);
    reversed.searchParams.set('teams', [...teams].reverse().join(','));
    await page.goto(reversed.href);
    await ready(page);
    assert.deepEqual(await styles(page), original);
    await page.reload();
    await ready(page);
    assert.deepEqual(await styles(page), original);
    // Both themes preserve distinct style identities while the CSS palette adapts.
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme });
      assert.deepEqual(await styles(page), original);
      const rendered = await page.locator('#tbody .key[aria-pressed="true"] .dot').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).backgroundColor));
      assert.equal(new Set(rendered).size, teams.length, 'the twelve actual colours are distinct in each theme');
      assert.ok(rendered.every(color => color !== 'rgba(0, 0, 0, 0)'));
    }
    // Synthetic scores exercise all twelve lines, since most real evaluations are pending.
    const times = ['2026-11-29T12:00:00Z', '2026-11-29T18:00:00Z']; // Two runs produce visible line segments.
    let extra = false;
    const csv = () => 'snapshot_ts,team,composite,rank_eligible\n' + times.flatMap((time, run) =>
      [...teams, ...(extra ? ['HistoricalTeam'] : [])].map((team, index) =>
        `${time},${team},${(run ? teams.length + Number(extra) - index : index + 1) * 5},true` // Five-point spacing separates lines; the second run reverses their ranking.
      ).reverse()).join('\n');
    await page.route('**/data/phase-two.csv', route => route.fulfill({ contentType: 'text/csv', body: csv() }));
    await page.goto(shared);
    await ready(page);
    assert.deepEqual(await styles(page), original, 'scores and source row order cannot change team styles');
    for (const team of teams) {
      const line = page.locator(`#svg path.line[data-team="${team}"]`);
      const mini = page.locator(`#mini path[data-team="${team}"]`);
      const stroke = await line.evaluate(el => el.style.stroke);
      const miniStroke = await mini.evaluate(el => el.style.stroke);
      if (original[team].swatch.includes('gradient')) {
        assert.match(stroke, /svg-series-/);
        assert.match(miniStroke, /mini-series-/);
      } else {
        assert.equal(stroke, original[team].color);
        assert.equal(miniStroke, original[team].color);
      }
    }
    // New data and an additional selection preserve the existing twelve styles.
    extra = true;
    const response = page.waitForResponse(r => r.url().endsWith('/data/phase-two.csv'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await response;
    await page.waitForSelector('tr[data-team="HistoricalTeam"]');
    await page.locator('tr[data-team="HistoricalTeam"] .key').click();
    const expanded = await styles(page);
    for (const team of teams) assert.deepEqual(expanded[team], original[team]);
    assert.equal(Object.keys(expanded).length, teams.length + 1, 'other teams remain selectable after the finalists');
    await page.reload();
    await ready(page);
    assert.deepEqual(await styles(page), expanded, 'name-based styles for other teams survive reloads too');
    await page.locator('#svg').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('End');
    assert.deepEqual(await styles(page), expanded);
    // Sample hover markers and colour keys on the same populated fixture.
    await page.locator('#svg').scrollIntoViewIfNeeded();
    const chart = await page.locator('#svg').boundingBox();
    await page.mouse.move(chart.x + chart.width * 0.8, chart.y + chart.height / 2); // Near the final run, away from axes.
    assert.equal(await page.locator('#tip .linekey').count(), Object.keys(expanded).length);
    for (const width of [1280, 768, 390]) { // Desktop, tablet, and phone.
      await page.setViewportSize({ width, height: 900 });
      // Wait for the chart's resize observer to finish before measuring the settled page.
      await page.waitForFunction(() => document.querySelector('#svg').getAttribute('width') === String(Math.max(280, document.querySelector('#chart').clientWidth)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    assert.deepEqual(errors, []);
    console.log('Real roster: twelve distinct, stable styles across selections, phases, link order, reloads, and themes. Fixture: lines, overview, hover keys, refresh, history, additional teams, and responsive layout passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
