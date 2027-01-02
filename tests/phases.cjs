// Run against a served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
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
    // A fresh visit opens on phase two, from the first paint: hold back D3 so
    // the page shows only its initial HTML.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const fresh = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await fresh.route('**/d3.min.js', async route => { await held; await route.continue(); });
    await fresh.goto(base, { waitUntil: 'commit' });
    await fresh.waitForSelector('#help-tooltip', { state: 'attached' });
    const phaseTwoShown = async () => {
      assert.equal(await fresh.locator('#chart-title').textContent(), 'Composite');
      assert.equal(await fresh.locator('#phase-two-notes').isVisible(), true);
      for (const id of ['#phase-one-summary', '#metric-options', '#phase-one-notes', '#pool-seg', '#display-seg']) {
        assert.equal(await fresh.locator(id).isVisible(), false, id);
      }
    };
    await phaseTwoShown();
    assert.equal(await fresh.locator('body.loading').count(), 1);
    release();
    await ready(fresh);
    await phaseTwoShown();
    assert.equal(await fresh.locator('#phase-two').isChecked(), true);
    assert.equal(new URL(fresh.url()).searchParams.has('phase'), false, 'the default phase stays out of links');
    await choose(fresh, '#phase-one');
    assert.equal(new URL(fresh.url()).searchParams.get('phase'), '1');
    await fresh.goto(base);
    await ready(fresh);
    assert.equal(await fresh.locator('#phase-one').isChecked(), true, 'a reader who chose phase one returns to it');
    await fresh.close();
    await page.goto(`${base}?phase=1&teams=vtjeng&metric=prng&pool=public&duration=7d`);
    await ready(page);
    // Desktop starts with the explanation visible; native disclosure keys retain focus and view.
    const about = page.locator('#leaderboard-about');
    const summary = about.locator('summary');
    const initialURL = page.url();
    assert.equal(await page.locator('label:has(#pool-combined) > span').innerText(), 'Combined');
    assert.equal(await about.getAttribute('open'), '');
    await summary.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.about-copy').isVisible(), false);
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.about-copy').isVisible(), true);
    assert.equal(await summary.evaluate(el => el === document.activeElement), true);
    assert.equal(page.url(), initialURL);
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
    // Each sum spans its total and the terms that contribute to it.
    const sums = page.locator('#thead th[scope="colgroup"]');
    assert.deepEqual(await sums.evaluateAll(els => els.map(el => [el.textContent, el.colSpan])), [
      ['M = Efficiency + Readability', 3],
      ['C = Base + Live + Undo + Ext.', 5],
    ]);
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
    // The first run credits assumed readability even though the raw evaluation is missing.
    assert.equal(await leader.locator('[data-score="maintainability-combined"]').textContent(), '71.83');
    await leader.locator('[data-score="diff-readability-combined"] button').hover();
    assert.match(await page.locator('#help-tooltip').textContent(), /Assumed/);
    for (const [metric, title, points] of [
      ['delta-efficiency', 'Delta Efficiency', '46.83'],
      ['diff-readability', 'Diff Readability', '25.00'],
    ]) {
      const score = `[data-score="${metric}-combined"]`;
      assert.equal(await leader.locator(score).textContent(), points);
      assert.equal(await missing.locator(score).textContent(), '—');
      const sort = page.getByRole('button', { name: `Sort by ${title}` });
      assert.equal(await sort.locator('.denom').textContent(), '/ 50'); // Each contributes half the total.
      await sort.click();
      await choose(page, `input[name="metric"][value="${metric}"]`);
      const shared = await browser.newPage();
      await shared.goto(page.url());
      await ready(shared);
      // A shared view restores both the sort and the chart's 50-point scale.
      assert.equal(await shared.locator('#thead [aria-sort="descending"] button').getAttribute('data-key'), `${metric}-combined`);
      assert.equal(await shared.locator('#chart-title').textContent(), title);
      assert.equal(await shared.locator('#svg text[text-anchor="end"]').last().textContent(), '50');
      if (metric === 'diff-readability') {
        // The first evaluated revision earned 37.75 of 50 for a raw 75.5 of 100.
        const evaluated = new URL(shared.url());
        evaluated.searchParams.set('as_of', '2026-12-02T16:02Z'); // Just after that run.
        await shared.goto(evaluated.href);
        await ready(shared);
        const readability = shared.locator(`#tbody tr[data-team="vtjeng"] ${score}`);
        assert.equal(await readability.textContent(), '37.75');
        assert.equal(await readability.locator('button').count(), 0); // Current scores need no provisional explanation.
        // The next revision retains those points until its own evaluation.
        await shared.locator('#standings').press('ArrowRight');
        assert.equal(await readability.textContent(), '37.75');
        await readability.locator('button').focus();
        assert.match(await shared.locator('#help-tooltip').textContent(), /Carried over/);
      }
      await shared.close();
    }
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
    // A fresh Pixel 7 visit starts compact, with every global switch on one row.
    const phone = await browser.newPage({ ...devices['Pixel 7'] });
    await phone.goto(`${base}?phase=1&teams=vtjeng`);
    await ready(phone);
    await phone.evaluate(() => document.fonts.ready);
    assert.equal(await phone.locator('.about-copy').isVisible(), false);
    assert.equal(await phone.locator('.updated').isVisible(), true);
    const titleBox = await phone.locator('h1').boundingBox();
    assert.ok(titleBox.y <= 24); // Compact top padding and toolbar padding, without an empty grid row.
    for (const width of [412, 390]) { // Pixel 7 and a slightly narrower phone.
      await phone.setViewportSize({ width, height: 839 }); // Pixel 7's portrait CSS height.
      const boxes = await phone.locator('.topbar .opts').evaluateAll(els => els.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      }));
      for (const box of boxes) {
        // Half a CSS pixel permits rounding without allowing a second row or clipping.
        assert.ok(Math.abs(box.y - boxes[0].y) <= 0.5);
        assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5);
      }
      for (let i = 1; i < boxes.length; i++) {
        const gap = boxes[i].x - (boxes[i - 1].x + boxes[i - 1].width);
        // Groups stay adjacent instead of distributing spare width between them.
        assert.ok(gap <= 5); // The intended 4px gap plus 1px for rounding.
      }
      const row = await phone.locator('.topbar-right').boundingBox();
      const available = await phone.locator('.topbar').evaluate(el => {
        const style = getComputedStyle(el);
        return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
      const last = boxes.at(-1);
      // Buttons occupy the row's spare width, with half a pixel for rounding at either edge.
      assert.ok(Math.abs(row.width - available) <= 0.5);
      assert.ok(Math.abs(boxes[0].x - row.x) <= 0.5);
      assert.ok(Math.abs(last.x + last.width - (row.x + row.width)) <= 0.5);
      assert.equal(await phone.locator('label:has(#pool-combined) > span').innerText(), 'Comb');
      assert.equal(await phone.getByRole('radio', { name: 'Combined', exact: true }).count(), 1);
      const aboutBox = await phone.locator('#leaderboard-about summary').boundingBox();
      // Toolbar padding plus the compact section gap leaves less than 20px before About.
      assert.ok(aboutBox.y - (boxes[0].y + boxes[0].height) <= 20);
    }
    for (const width of [540, 600]) { // Both widths have room for the row's 30rem cap plus page padding.
      await phone.setViewportSize({ width, height: 839 }); // Retain portrait height while widening the row.
      assert.ok(Math.abs((await phone.locator('.topbar-right').boundingBox()).width - 480) <= 0.5); // 30rem at the default 16px root size, allowing rounding.
    }
    await phone.locator('#leaderboard-about summary').tap();
    assert.equal(await phone.locator('#phase-one-summary').isVisible(), true);
    await phone.locator('label:has(#phase-two)').tap();
    assert.equal(await phone.locator('#phase-two-notes').isVisible(), true);
    await phone.locator('#leaderboard-about summary').tap();
    assert.equal(await phone.locator('.about-copy').isVisible(), false);
    await phone.setViewportSize({ width: 900, height: 412 }); // Rotation must preserve the reader's disclosure choice.
    assert.equal(await phone.locator('.about-copy').isVisible(), false);
    await phone.close();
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
