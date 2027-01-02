// Run against a locally served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8765/';
const range = page => new URL(page.url()).searchParams.get('y_range');
const ticks = page => page.locator('#svg text[text-anchor="end"]').allTextContents();
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');

(async () => {
  const browser = await chromium.launch();
  try {
    // Desktop has room for all control groups in one row.
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // vtjeng has changing, nonzero scores; a week gives the overview room to pan.
    await page.goto(`${base}?phase=1&teams=vtjeng&duration=7d`);
    await ready(page);
    const fit = page.locator('#fit-highlighted');
    const reset = page.locator('#reset-y');
    const frame = await page.locator('#svg').boundingBox();
    const overview = await page.locator('#mini').innerHTML();
    await fit.focus();
    await fit.press('Enter');
    const fitted = range(page);
    assert.ok(fitted, 'fit records fixed bounds');
    assert.ok(fitted.split(',').map(Number).every(Number.isFinite));
    assert.equal(await fit.evaluate(el => el === document.activeElement), true);
    assert.deepEqual(await page.locator('#svg').boundingBox(), frame, 'fit preserves the chart frame');
    assert.equal(await page.locator('#mini').innerHTML(), overview, 'fit leaves the overview unchanged');
    const fittedTicks = await ticks(page);
    const beforePan = await page.locator('#chart-sub').textContent();
    // The phase controls and explanation can put the overview below the fold.
    await page.locator('#mini').scrollIntoViewIfNeeded();
    const selection = await page.locator('#mini .selection').boundingBox();
    // Drag by a quarter of the overview width, well past the click threshold.
    const mini = await page.locator('#mini').boundingBox();
    const startX = selection.x + selection.width / 2;
    const startY = selection.y + selection.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - mini.width / 4, startY, { steps: 8 });
    assert.deepEqual(await ticks(page), fittedTicks, 'scale holds during the drag');
    await page.mouse.up();
    assert.notEqual(await page.locator('#chart-sub').textContent(), beforePan);
    assert.equal(range(page), fitted);
    assert.deepEqual(await ticks(page), fittedTicks, 'scale holds after the drag');

    // Verify the fixed scale survives selection, hovering, and a viewport resize.
    await page.locator('#legend button').first().click();
    assert.equal(range(page), fitted);
    assert.equal(await fit.getAttribute('aria-disabled'), 'true');
    await fit.click({ force: true });
    assert.equal(range(page), fitted, 'empty selection cannot replace the bounds');
    await page.locator('#tbody tr').first().click();
    assert.equal(range(page), fitted);
    const plot = await page.locator('#svg').boundingBox();
    await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height / 2);
    assert.equal(range(page), fitted);
    assert.ok(await page.locator('#svg [clip-path="url(#plot-clip)"] .hover').count());
    assert.equal(await page.locator('#svg path.line:not([clip-path])').evaluateAll(paths =>
      paths.every(path => path.closest('[clip-path="url(#plot-clip)"]') != null)), true);
    // Short and tall phones, narrow phones, landscape, and intermediate widths.
    for (const [width, height] of [[390, 664], [390, 844], [320, 568], [844, 390], [640, 800], [900, 800]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => document.querySelector('#svg').getAttribute('width') ===
        String(Math.max(200, document.querySelector('#chart').clientWidth)));
      assert.equal(range(page), fitted);
      assert.deepEqual(await ticks(page), fittedTicks);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    const shared = page.url();
    await page.reload();
    await ready(page);
    assert.equal(range(page), fitted, 'reload preserves fixed bounds');
    await page.goto(base);
    await ready(page);
    assert.equal(range(page), fitted, 'bare URL restores saved bounds');
    const fresh = await browser.newPage();
    await fresh.goto(shared);
    await ready(fresh);
    assert.equal(range(fresh), fitted, 'shared link works without local storage');
    await fresh.close();

    await fit.click();
    assert.notEqual(range(page), fitted, 'refit uses the new window and highlights');
    await reset.focus();
    await reset.press('Space');
    assert.equal(range(page), null);
    assert.equal(await reset.evaluate(el => el === document.activeElement), true);
    await fit.click();
    await page.locator('label:has(#metric-prng)').click();
    assert.equal(range(page), null, 'metric changes reset the scale');
    await fit.click();
    await page.locator('label:has(#pool-pub)').click();
    assert.equal(range(page), null, 'pool changes reset the scale');

    // Log scale: the default. Zero stays on it, each power of ten gets
    // the same room, and fixed bounds survive a change of scale.
    const scaled = name => page.locator(`label:has(#scale-${name})`).click();
    const param = key => page.evaluate(k => new URLSearchParams(location.search).get(k), key);
    await page.goto(`${base}?phase=1&teams=vtjeng&duration=all`);
    await ready(page);
    assert.equal(await page.locator('#scale-log').isChecked(), true);
    assert.equal(await param('scale'), null, 'the default stays out of the link');
    const labels = () => page.locator('#svg text[text-anchor="end"]').evaluateAll(els => Object.fromEntries(els.map(el => [el.textContent, +el.getAttribute('y')])));
    const log = await labels();
    assert.deepEqual(Object.keys(log).sort(), ['0', '1', '10', '100', '10k', '1k']);
    const decade = log['1k'] - log['10k'];
    assert.ok(Math.abs(log['100'] - log['1k'] - decade) < decade * 0.02, 'equal room per power of ten'); // The linear start bends 100 by under 2%.
    const box = await page.locator('.card').boundingBox();
    await scaled('linear');
    assert.equal(await param('scale'), 'linear');
    assert.deepEqual(await page.locator('.card').boundingBox(), box, 'a change of scale moves nothing else');
    const linear = await labels();
    assert.ok(Math.abs((linear['0'] - linear['10k']) / (linear['0'] - linear['5k']) - 2) < 0.001);
    await fit.click();
    const bounds = await param('y_range');
    await scaled('log');
    assert.equal(await param('y_range'), bounds);
    await reset.click();
    // Every metric has a readable log axis, and Fit keeps its teams in view.
    for (const metric of ['points', 'prng', 'sessions', 'anim', 'startup', 'permove']) {
      await page.locator(`label:has(#metric-${metric})`).click();
      for (const act of ['automatic', 'fitted']) {
        if (act === 'fitted') await fit.click();
        const ys = Object.values(await labels());
        assert.ok(ys.length >= 3 && ys.every(Number.isFinite), `${metric}, ${act}: ${ys.length} ticks`);
        assert.equal(await page.locator('#svg path.line').evaluateAll(els => els.some(el => /NaN|Infinity/.test(el.getAttribute('d')))), false);
      }
    }
    // Matched scores are spaced by what is left to the maximum: Remaining, upside down.
    const show = name => page.locator(`label:has(#display-${name})`).click();
    await page.goto(`${base}?phase=1&teams=vtjeng`);
    await ready(page);
    const rect = await page.locator('#plot-clip rect').evaluate(el => +el.getAttribute('y') * 2 + +el.getAttribute('height'));
    await page.locator('label:has(#metric-prng)').click(); // Its maximum is 100% in every run, so the mirror is exact.
    const leftTicks = await labels();
    await show('matched');
    assert.equal(await page.locator('#scale-log').isChecked(), true);
    assert.deepEqual(Object.keys(await labels()).sort(), ['0%', '100%', '90%', '99%', '99.9%', '99.99%']);
    // A tenth of a pixel allows for rounding.
    const mirrored = Object.fromEntries([['100%', '0%'], ['99.9%', '0.1%'], ['99%', '1%'], ['90%', '10%'], ['0%', '100%']].map(([a, b]) => [a, leftTicks[b]]));
    const now = await labels();
    for (const [name, y] of Object.entries(mirrored)) assert.ok(Math.abs(now[name] + y - rect) < 0.1, `${name}: ${now[name]} mirrors ${y}`);
    const end = await page.locator('#svg circle').first().evaluate(el => +el.getAttribute('cy'));
    await show('remaining');
    assert.ok(Math.abs(await page.locator('#svg circle').first().evaluate(el => +el.getAttribute('cy')) + end - rect) < 0.1);
    await show('matched');
    await page.locator('label:has(#metric-points)').click();
    assert.deepEqual(Object.keys(await labels()).sort(), ['0', '24,531', '−1', '−10', '−100', '−10k', '−1k'].sort());
    for (const metric of ['points', 'prng', 'sessions', 'anim', 'startup', 'permove']) {
      await page.locator(`label:has(#metric-${metric})`).click();
      await fit.click();
      const [lo, hi] = (await param('y_range')).split(',').map(Number);
      assert.ok(lo >= 0 && hi > lo, `${metric}: ${lo}, ${hi}`);
      assert.ok(Object.keys(await labels()).length >= 3, `${metric}: matched and fitted`);
      const shownAt = await page.locator('#svg circle').count();
      assert.equal(shownAt, 1, `${metric}: the highlighted team stays in view`);
    }
    // Each phase keeps its own scale, log until changed.
    await page.locator('label:has(#phase-two)').click();
    assert.equal(await page.locator('#scale-log').isChecked(), true);
    await scaled('linear');
    await page.locator('label:has(#phase-one)').click();
    assert.equal(await page.locator('#scale-log').isChecked(), true);

    // Invalid bounds must not produce a broken or reversed axis.
    for (const invalid of ['10,10', '20,10', ',10', 'NaN,10', '0,Infinity']) {
      await page.goto(`${base}?phase=1&teams=vtjeng&y_range=${invalid}`);
      await ready(page);
      assert.equal(range(page), null);
    }
    assert.deepEqual(errors, []);
    console.log('Real CSV: fixed scaling, drag, selection, resize, keyboard, persistence, reset, log scale and invalid links passed.');

    // Two runs after the scoring cutoff: flat, zero, missing, and bounded percentage data.
    const context = await browser.newContext();
    const edge = await context.newPage();
    const edgeErrors = [];
    edge.on('pageerror', error => edgeErrors.push(error.message));
    let releaseData;
    const dataReady = new Promise(resolve => { releaseData = resolve; });
    const csv = 'snapshot_ts,team,pub_points,held_points,pub_rng_pct,pub_max_points,held_max_points\n' +
      ['2026-10-01T00:00:00Z', '2026-10-01T06:00:00Z'].flatMap(t => [
        `${t},flat,100,0,100,100,0`, // Positive flat line and PRNG at its upper bound.
        `${t},zero,0,0,0,100,0`, // Zero needs a non-degenerate domain.
        `${t},missing,,,,,`, // Known team without any usable metric values.
      ]).join('\n');
    await edge.route('**/data/leaderboard.csv', async route => {
      await dataReady;
      await route.fulfill({ contentType: 'text/csv', body: csv });
    });
    await edge.goto(`${base}?phase=1&teams=flat`);
    assert.equal(await edge.locator('#fit-highlighted').isDisabled(), true, 'fit waits for data');
    releaseData();
    await ready(edge);
    for (const team of ['flat', 'zero']) {
      await edge.goto(`${base}?phase=1&teams=${team}`);
      await ready(edge);
      await edge.locator('#fit-highlighted').click();
      const [lo, hi] = range(edge).split(',').map(Number);
      assert.ok(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo);
      await edge.locator('label:has(#metric-prng)').click();
      await edge.locator('#fit-highlighted').click();
      const percent = range(edge).split(',').map(Number);
      assert.ok(percent[0] >= 0 && percent[1] <= 100 && percent[0] < percent[1]); // PRNG's natural bounds.
    }
    await edge.goto(`${base}?phase=1&teams=missing`);
    await ready(edge);
    assert.equal(await edge.locator('#fit-highlighted').getAttribute('aria-disabled'), 'true');
    await edge.locator('#fit-highlighted').click({ force: true });
    assert.equal(range(edge), null);
    assert.deepEqual(edgeErrors, []);
    await context.close();
    console.log('Intercepted CSV: delayed loading, flat, zero, missing and percentage edge cases passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
