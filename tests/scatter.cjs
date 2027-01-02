// Run against a served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
const param = (page, key) => new URL(page.url()).searchParams.get(key);
// Four runs, eight hours apart. Alpha improves steadily; Beta enters in the
// second run, so it has no dot in the first; Gamma never has both scores.
const csv = `snapshot_ts,team,composite,rank_eligible,correctness,maintainability,code_delta
2026-12-01T00:00:00Z,Alpha,32,true,40,80,30
2026-12-01T00:00:00Z,Gamma,,false,60,,20
2026-12-01T08:00:00Z,Alpha,42,true,60,70,30
2026-12-01T08:00:00Z,Beta,45,true,90,50,10
2026-12-01T08:00:00Z,Gamma,,false,60,,20
2026-12-01T16:00:00Z,Alpha,64,true,80,80,40
2026-12-01T16:00:00Z,Beta,45,true,90,50,10
2026-12-01T16:00:00Z,Gamma,,false,60,,20
2026-12-02T00:00:00Z,Alpha,90,true,100,90,45
2026-12-02T00:00:00Z,Beta,54,true,90,60,15
2026-12-02T00:00:00Z,Gamma,,false,60,,20`;
// Positions as fractions of the plot, read from the outermost gridlines.
const plot = page => page.evaluate(() => {
  const lines = [...document.querySelectorAll('#scatter .axes line')].map(l => ['x1', 'y1', 'x2', 'y2'].map(k => +l.getAttribute(k)));
  const xs = lines.flatMap(l => [l[0], l[2]]);
  const ys = lines.flatMap(l => [l[1], l[3]]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const dots = {};
  for (const el of document.querySelectorAll('#scatter .team-dot')) {
    const [x, y] = el.getAttribute('transform').match(/-?[\d.]+/g).map(Number);
    dots[el.dataset.team] = [(x - x0) / (x1 - x0), (y1 - y) / (y1 - y0)];
  }
  return { width: x1 - x0, height: y1 - y0, dots, ticks: [...document.querySelectorAll('#scatter .axes text')].map(t => t.textContent) };
});
const settled = page => page.waitForTimeout(450); // Longer than the 360 ms movement.
const near = (actual, expected, label) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 0.001, `${label}: ${actual} vs ${expected}`)); // Rounding only.
const inside = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const labelsOverlap = page => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('#scatter .team-dot text')].filter(t => getComputedStyle(t).visibility === 'visible').map(t => t.getBoundingClientRect());
  // Line boxes are taller than the glyphs, so 4px of vertical overlap is clear space.
  return boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right && b.left < a.right && a.top + 4 < b.bottom && b.top + 4 < a.bottom));
});

(async () => {
  const browser = await chromium.launch();
  try {
    // The served history: official axes, a square plot, and legible labels.
    for (const width of [1280, 896, 895, 640, 390, 320]) { // 56rem is the side-by-side breakpoint.
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.goto(`${base}?phase=2`);
      await ready(page);
      await settled(page);
      const p = await plot(page);
      assert.ok(Math.abs(p.width - p.height) < 0.01, `square at ${width}px: ${p.width} × ${p.height}`);
      const box = await page.locator('#scatter').boundingBox();
      assert.ok(Math.abs(box.width - +await page.locator('#scatter').getAttribute('width')) < 1, `drawn at its own size at ${width}px`);
      assert.equal(await inside(page), true, `no sideways page scroll at ${width}px`);
      assert.equal(await labelsOverlap(page), false, `labels are clear of each other at ${width}px`);
      assert.deepEqual([await page.locator('#x-axis').inputValue(), await page.locator('#y-axis').inputValue()], ['correctness', 'maintainability']);
      assert.equal(param(page, 'x_axis'), null, 'default axes stay out of the link');
      await page.close();
    }

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/phase-two.csv', route => route.fulfill({ contentType: 'text/csv', body: csv }));
    await page.goto(`${base}?phase=2&teams=Alpha&duration=all`);
    await ready(page);
    // Alpha's lowest correctness is 40 and the lowest maintainability is 50,
    // so the axes start at 25 and 50.
    let p = await plot(page);
    near(p.dots.Alpha, [1, 0.8], 'last run, Alpha at 100, 90');
    near(p.dots.Beta, [(90 - 25) / 75, 0.2], 'last run, Beta at 90, 60');
    assert.equal(p.dots.Gamma, undefined, 'a team without both scores has no dot');
    assert.equal(await page.locator('#scatter-sub').textContent(), '2 of 3 teams have both scores in this run.');
    const { ticks } = p;

    // The player moves the plot, slider and table together, on a fixed frame.
    await page.locator('#st-first').click();
    await settled(page);
    p = await plot(page);
    near(p.dots.Alpha, [0.2, 0.6], 'first run, Alpha at 40, 80');
    assert.equal(p.dots.Beta, undefined, 'Beta has not entered yet');
    assert.deepEqual(p.ticks, ticks, 'the axes hold still');
    assert.equal(await page.locator('#st-scrub').inputValue(), '0');
    await page.locator('#st-play').click();
    await page.waitForFunction(() => document.querySelector('#st-scrub').value === '1');
    const mid = await plot(page);
    assert.equal(await page.locator('[data-team="Alpha"] [data-score="correctness-combined"]').textContent(), '60.00', 'the table is at the same run');
    assert.ok(mid.dots.Alpha[0] < (60 - 25) / 75, 'the dot glides to its new place');
    await page.waitForFunction(() => document.querySelector('#st-scrub').value === '3' && document.querySelector('#st-play').getAttribute('aria-pressed') === 'false');
    await settled(page);
    near((await plot(page)).dots.Alpha, [1, 0.8], 'playback ends at the last run');
    const trail = page.locator('#scatter .trails path[data-team="Alpha"]');
    assert.equal((await trail.getAttribute('d')).match(/[ML]/g).length, 4, 'the trail passes through all four runs');
    assert.equal(await page.locator('#scatter .trails path').count(), 1, 'only highlighted teams have trails');

    // The slider by keyboard and by pointer; Escape returns to the last run.
    const scrub = page.locator('#st-scrub');
    await scrub.focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await scrub.inputValue(), '2', 'one press is one run');
    assert.match(await scrub.getAttribute('aria-valuetext'), /2026/);
    await page.keyboard.press('Home');
    assert.equal(await scrub.inputValue(), '0');
    await page.keyboard.press('Escape');
    assert.equal(await scrub.inputValue(), '3');
    assert.equal(param(page, 'as_of'), null);
    await page.locator('#st-play').click();
    const track = await scrub.boundingBox(); // After the click, which can scroll the page.
    await page.mouse.move(track.x + track.width / 3, track.y + track.height / 2); // A third of the way is the second of four runs.
    await page.mouse.down();
    await page.mouse.up();
    assert.equal(await scrub.inputValue(), '1');
    assert.equal(param(page, 'as_of'), '2026-12-01T08:00Z');
    assert.equal(await page.locator('#st-play').getAttribute('aria-pressed'), 'false', 'the slider pauses playback');
    await settled(page);

    // Pointing at a grey team names it and shows its trail; clicking toggles it.
    await page.locator('#scatter').evaluate(el => el.scrollIntoView({ block: 'center' })); // Raw mouse moves need it on screen.
    const at = async team => {
      const b = await page.locator(`#scatter .team-dot[data-team="${team}"] circle`).boundingBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };
    await page.mouse.move(...await at('Beta'));
    assert.match(await page.locator('#scatter-tip').innerText(), /Beta[\s\S]*90\.00[\s\S]*50\.00[\s\S]*Click to highlight/);
    assert.equal(await page.locator('#scatter .trails path').count(), 2);
    assert.equal(param(page, 'teams'), 'Alpha', 'hovering selects nothing');
    await page.mouse.click(...await at('Beta'));
    assert.equal(param(page, 'teams'), 'Alpha,Beta');
    assert.equal(await page.locator('tr[data-team="Beta"] .key').getAttribute('aria-pressed'), 'true');
    await page.mouse.click(...await at('Beta'));
    assert.equal(param(page, 'teams'), 'Alpha');
    await page.mouse.move(5, 5);
    assert.equal(await page.locator('#scatter-tip').isHidden(), true);

    // Axes: arrow keys stay with the list, a clash swaps, and links restore.
    await page.locator('#x-axis').focus();
    const run = await scrub.inputValue();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await scrub.inputValue(), run, 'arrows in an axis list do not step runs');
    await page.locator('#x-axis').selectOption('maintainability');
    assert.equal(await page.locator('#y-axis').inputValue(), 'correctness', 'choosing the other axis swaps them');
    near((await plot(page)).dots.Alpha, [0.4, (60 - 25) / 75], 'swapped axes at once');
    await page.locator('#y-axis').selectOption('delta-efficiency'); // Out of 50, so its quarters are 12.5 wide.
    near((await plot(page)).dots.Alpha, [0.4, 0.6], 'Alpha at 70, 30 of 50');
    assert.deepEqual([param(page, 'x_axis'), param(page, 'y_axis')], ['maintainability', 'delta-efficiency']);
    const shared = page.url();
    await page.locator('label:has(#phase-one)').click();
    assert.deepEqual([await page.locator('#x-axis').inputValue(), await page.locator('#y-axis').inputValue()], ['points', 'permove']);
    assert.equal(await page.locator('#x-axis option:checked').textContent(), 'Points remaining');
    await page.locator('label:has(#display-matched)').click();
    assert.equal(await page.locator('#x-axis option:checked').textContent(), 'Points');
    await page.locator('label:has(#phase-two)').click();
    assert.equal(await page.locator('#y-axis').inputValue(), 'delta-efficiency', 'each phase keeps its axes');
    await page.goto(base);
    await ready(page);
    assert.equal(await page.locator('#x-axis').inputValue(), 'maintainability', 'a bare address restores the saved axes');
    await page.goto(shared);
    await ready(page);
    assert.equal(await page.locator('#y-axis').inputValue(), 'delta-efficiency');
    await page.goto(`${base}?phase=2&x_axis=toString&y_axis=points`);
    await ready(page);
    assert.deepEqual([await page.locator('#x-axis').inputValue(), await page.locator('#y-axis').inputValue()], ['correctness', 'maintainability'], 'unknown and other-phase metrics fall back');

    // Reduced motion places dots at once.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('#st-first').click();
    near((await plot(page)).dots.Alpha, [0.2, 0.6], 'no glide');
    assert.deepEqual(errors, []);
    await context.close();

    // Touch: a tap names and toggles a team; a tap elsewhere closes the tooltip.
    const phone = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
    const touch = await phone.newPage();
    await touch.route('**/data/phase-two.csv', route => route.fulfill({ contentType: 'text/csv', body: csv }));
    await touch.goto(`${base}?phase=2&teams=Alpha&duration=all`);
    await ready(touch);
    await touch.locator('#scatter').scrollIntoViewIfNeeded();
    await touch.locator('#scatter .team-dot[data-team="Beta"] circle').tap({ force: true });
    assert.equal(param(touch, 'teams'), 'Alpha,Beta');
    assert.equal(await touch.locator('#scatter-tip').isVisible(), true);
    assert.equal(await inside(touch), true);
    await touch.locator('#scatter-title').tap();
    assert.equal(await touch.locator('#scatter-tip').isVisible(), false);
    assert.ok((await touch.locator('#st-scrub').boundingBox()).height >= 44);
    await phone.close();
    console.log('Scatter: official axes, square frame, shared player, slider, trails, highlighting, axis choices, links, reduced motion, touch, and responsive layout passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
