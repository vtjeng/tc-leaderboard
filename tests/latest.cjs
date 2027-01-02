// Run against a served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
// A two-day historical gap must stay open; the last run improves six hours later.
const times = ['2026-10-01T00:00:00Z', '2026-10-03T00:00:00Z', '2026-10-03T06:00:00Z'];
// The present is more than a day after the final run, beyond the historical gap threshold.
const present = new Date('2026-10-05T06:00:00Z');
const scores = [70, 80, 90]; // Increasing scores make the final vertical improvement visible.
const rows = times.flatMap((time, i) => [
  `${time},Alpha,${scores[i]},0,100,0`, // A known final score should extend.
  `${time},Zero,0,0,100,0`, // Zero is also a known score.
  `${time},Missing,${i === times.length - 1 ? '' : 50},,100,0`, // A missing final score must not extend an older one.
]);
const csv = 'snapshot_ts,team,pub_points,held_points,pub_max_points,held_max_points\n' + rows.join('\n');
const geometry = page => page.locator('#svg path.line[data-team="Alpha"]').evaluate(path => {
  const endpoint = path.getPointAtLength(path.getTotalLength());
  const marker = document.querySelector('#svg circle');
  const clip = document.querySelector('#plot-clip rect');
  return {
    x: endpoint.x, y: endpoint.y,
    markerX: +marker.getAttribute('cx'), markerY: +marker.getAttribute('cy'),
    right: +clip.getAttribute('x') + +clip.getAttribute('width'),
    moves: (path.getAttribute('d').match(/M/g) || []).length,
  };
});
(async () => {
  const browser = await chromium.launch();
  try {
    // Desktop and phone share the same endpoint and hover behavior.
    for (const [phase, width] of [['1', 1280], ['1', 390], ['2', 1280], ['2', 390]]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } }); // Height leaves room to inspect the chart.
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install({ time: present });
      await page.clock.pauseAt(present);
      await page.route('**/data/leaderboard.csv', route => route.fulfill({ contentType: 'text/csv', body: csv }));
      await page.route('**/data/phase-two.csv', route => route.fulfill({
        contentType: 'text/csv',
        body: 'snapshot_ts,team,composite\n' + rows.map(row => row.split(',').slice(0, 3).join(',')).join('\n'),
      }));
      await page.goto(`${base}?phase=${phase}&teams=Alpha&duration=all&display=matched`);
      await ready(page);
      let g = await geometry(page);
      // SVG paths round to three decimal places; one hundredth of a pixel allows rounding only.
      const tolerance = 0.01;
      assert.ok(Math.abs(g.x - g.right) < tolerance, 'the latest score reaches the present at the right edge');
      assert.ok(Math.abs(g.y - g.markerY) < tolerance, 'the extension stays horizontal');
      // Phase one is over, so its lines end at the final run.
      if (phase === '1') assert.ok(Math.abs(g.x - g.markerX) < tolerance, 'phase one ends at its final run');
      else assert.ok(g.x > g.markerX, 'the actual latest run remains before the endpoint');
      assert.equal(g.moves, 2, 'the two-day historical gap remains a separate segment');
      const zero = page.locator('#svg path.line[data-team="Zero"]');
      assert.ok(Math.abs(await zero.evaluate(p => p.getPointAtLength(p.getTotalLength()).x) - g.right) < tolerance);
      const missing = page.locator('#svg path.line[data-team="Missing"]');
      assert.ok(await missing.evaluate(p => p.getPointAtLength(p.getTotalLength()).x) < g.markerX);
      const overview = await page.locator('#mini path[data-team="Alpha"]').evaluate(p => ({
        end: p.getPointAtLength(p.getTotalLength()).x,
        right: +document.querySelector('#mini').getAttribute('width') - 14, // The overview's existing right margin.
      }));
      assert.ok(Math.abs(overview.end - overview.right) < tolerance);
      await page.locator('#svg').scrollIntoViewIfNeeded();
      const box = await page.locator('#svg').boundingBox();
      const hoverX = box.x + (g.x + g.markerX) / 2; // Inspect halfway along the extension.
      const hoverY = box.y + g.y;
      await page.mouse.move(hoverX, hoverY);
      // The chart formats run times in Pacific time: 06:00 UTC is 23:00 PDT the prior day.
      assert.match(await page.locator('#tip .tip-time').textContent(), /Oct 2, 2026, 11:00 PM PDT/);
      await page.mouse.click(hoverX, hoverY);
      assert.equal(new URL(page.url()).searchParams.get('as_of'), null, 'the last real run keeps following new runs');
      assert.equal(await page.locator('#st-time').textContent(), await page.locator('#tip .tip-time').textContent());
      await page.locator('#svg').focus();
      await page.keyboard.press('Home');
      assert.equal(new URL(page.url()).searchParams.get('as_of'), '2026-10-01T00:00Z');
      await page.keyboard.press('End');
      const beforeRefresh = await geometry(page);
      const response = page.waitForResponse(r => r.url().endsWith('/data/leaderboard.csv'));
      await page.clock.fastForward(5 * 60 * 1000); // The existing refresh interval advances the present without a new run.
      await response;
      if (phase === '2') await page.waitForFunction(previous => +document.querySelector('#svg circle').getAttribute('cx') < previous, beforeRefresh.markerX);
      g = await geometry(page);
      assert.ok(Math.abs(g.x - g.right) < tolerance, 'unchanged data still advances the endpoint to the present');
      if (phase === '1') assert.deepEqual(g, beforeRefresh, 'time passing leaves phase one alone');
      assert.equal(await page.locator('#latest-run').getAttribute('datetime'), '2026-10-03T06:00:00.000Z');
      // Frozen historical windows retain their endpoint at the last displayed run.
      await page.goto(`${base}?phase=${phase}&teams=Alpha&duration=all&display=matched&utc_end=2026-10-03T06:00Z`);
      await ready(page);
      g = await geometry(page);
      assert.ok(Math.abs(g.x - g.markerX) < tolerance, 'a frozen window does not extend to today');
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Latest scores: extension to the present in phase two and to the final run in phase one, zero and missing values, historical gaps, overview, actual hover times, keyboard navigation, frozen windows, refreshes, both phases, and phone layout passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
