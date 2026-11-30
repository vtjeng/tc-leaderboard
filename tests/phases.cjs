// Run against a served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
const choose = (page, selector) => page.locator(`label:has(${selector})`).click();
(async () => {
  const browser = await chromium.launch();
  try {
    // Desktop first; mobile below checks that the larger metric group wraps.
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}?teams=vtjeng&metric=prng&pool=public&duration=7d`);
    await ready(page);
    await page.locator('#fit-highlighted').click();
    const phaseOne = new URL(page.url()).search;
    await choose(page, '#phase-two');
    assert.equal(await page.locator('#chart-title').textContent(), 'Composite');
    assert.equal(await page.locator('#pool-seg').isVisible(), false);
    assert.equal(await page.locator('#display-seg').isVisible(), false);
    assert.equal(await page.locator('#tbody tr').first().getAttribute('data-team'), 'vtjeng');
    // Both phases have four introductory rows, and inactive content is inert.
    assert.equal(await page.locator('#phase-one-summary > li').count(), 4);
    assert.equal(await page.locator('#phase-two-notes > li').count(), 4);
    const sumHeader = page.locator('#thead th[scope="colgroup"]');
    assert.equal(await sumHeader.textContent(), 'C = Base + Live + Undo + Ext.');
    // The total and four terms share one column group.
    assert.equal(await sumHeader.getAttribute('colspan'), '5');
    // Pin the first published run so future data refreshes do not change expectations.
    await page.locator('#range').click();
    await page.locator('label:has(input[name="range"][value="all"])').click();
    await page.keyboard.press('Escape');
    await page.locator('#standings').focus();
    await page.keyboard.press('Home');
    // These rounded values come from the first published phase-two run.
    const leader = page.locator('#tbody tr[data-team="vtjeng"]');
    assert.equal(await leader.locator('[data-score="composite-combined"]').textContent(), '60.98');
    assert.equal(await leader.locator('[aria-label="Provisional"]').textContent(), 'Prov.');
    const missing = page.locator('#tbody tr[data-team="asriniva"]');
    assert.equal(await missing.locator('[data-score="composite-combined"]').textContent(), '—');
    assert.equal(await missing.locator('.rank').textContent(), '');
    // Select a different metric and sort, then restore both phases' settings.
    await choose(page, 'input[name="metric"][value="livesnap"]');
    await page.locator('#thead button[data-key="correctness-combined"]').click();
    const phaseTwo = new URL(page.url()).search;
    await choose(page, '#phase-one');
    assert.equal(new URL(page.url()).search, phaseOne);
    // Standard radio keyboard navigation switches phase and retains focus.
    await page.locator('#phase-one').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(new URL(page.url()).search, phaseTwo);
    assert.equal(await page.locator('#phase-two').evaluate(el => el === document.activeElement), true);
    const linked = await browser.newPage();
    await linked.goto(page.url());
    await ready(linked);
    assert.equal(await linked.locator('#chart-title').textContent(), 'Livesnap');
    assert.equal(await linked.locator('#phase-two').isChecked(), true);
    await linked.close();
    await page.goto(base);
    await ready(page);
    assert.equal(await page.locator('#phase-two').isChecked(), true, 'bare visits restore the saved phase');
    // Widths bracket the metric group's wrap and include a narrow phone.
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      // Compare control positions at the same scroll position in both phases.
      await page.evaluate(() => scrollTo(0, 0));
      await page.evaluate(() => document.fonts.ready);
      const graphPosition = await page.locator('#svg').boundingBox();
      const yAxisPosition = await page.locator('#l-y-axis').boundingBox();
      const phasePosition = await page.locator('label:has(#phase-two)').boundingBox();
      await choose(page, '#phase-one');
      assert.deepEqual(await page.locator('label:has(#phase-two)').boundingBox(), phasePosition);
      // Half a CSS pixel permits subpixel rounding while catching a shifted row.
      assert.ok(Math.abs((await page.locator('#svg').boundingBox()).y - graphPosition.y) <= 0.5);
      assert.equal(await page.locator('#phase-two-notes').evaluate(el => el.inert), true);
      assert.deepEqual(await page.locator('#l-y-axis').boundingBox(), yAxisPosition);
      await choose(page, '#phase-two');
      assert.deepEqual(await page.locator('label:has(#phase-two)').boundingBox(), phasePosition);
      // Tablet and desktop should show every column; phones retain native scrolling.
      if (width >= 768) assert.equal(await page.locator('.table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    }
    // No runs is an explicit state, and switching back must still work.
    await page.route('**/data/phase-two.csv', route => route.fulfill({ contentType: 'text/csv', body: 'snapshot_ts,team\n' }));
    await page.reload();
    await ready(page);
    assert.match(await page.locator('#phase-note').textContent(), /no scoring runs/);
    await choose(page, '#phase-one');
    assert.equal(await page.locator('#standings').isVisible(), true);
    await choose(page, '#phase-two');
    assert.equal(await page.locator('#standings').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('Phases: real scores, missing evaluations, settings, links, saved phase, keyboard, responsive layout, and empty history passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
