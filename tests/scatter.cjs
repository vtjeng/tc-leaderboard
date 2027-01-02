// Run against a served checkout with the local Playwright dependency installed.
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
// Read in the page: Playwright's own page.url() trails history.replaceState.
const param = (page, key) => page.evaluate(k => new URLSearchParams(location.search).get(k), key);
// Four runs, eight hours apart. Alpha improves steadily; Beta enters in the
// second run, so it has no dot in the first; Gamma never has both scores.
const csv = `snapshot_ts,team,composite,rank_eligible,correctness,maintainability,code_delta
2026-12-01T00:00:00Z,Alpha,32,true,40,80,30
2026-12-01T00:00:00Z,Gamma,,false,60,,20
2026-12-01T08:00:00Z,Alpha,42,true,60,70,30
2026-12-01T08:00:00Z,Beta,42.5,true,85,50,10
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
const scatter = `${base}?phase=2&plot=scatter&scale=linear`; // Linear positions are simple fractions.
const toggle = (page, plot) => page.locator(`label:has(#plot-${plot})`).click();
// Page positions of everything around the plots, which should never move.
const layout = page => page.evaluate(() => Object.fromEntries(['.card', '.card-head', '[aria-label="Plot"]', '.controls', '.seg-range', '#legend', '#plots', '#mini-wrap', '#player', '#standings', '.st-nav', '#thead']
  .map(sel => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return [sel, [r.x, r.y + scrollY, r.width, r.height].map(v => Math.round(v * 10) / 10)]; // Tenths of a pixel allow subpixel rounding only.
  })));
const zoomed = async page => +(await page.locator('#zoom-status').textContent()).match(/[\d.]+/)[0];
const inside = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const labelsOverlap = page => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('#scatter .team-dot text')].filter(t => getComputedStyle(t).visibility === 'visible').map(t => t.getBoundingClientRect());
  // Line boxes are taller than the glyphs, so 4px of vertical overlap is clear space.
  return boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right && b.left < a.right && a.top + 4 < b.bottom && b.top + 4 < a.bottom));
});

const axisText = page => page.locator('#scatter .axes text').evaluateAll(els => els.every(el => {
  const [r, svg] = [el, el.ownerSVGElement].map(e => e.getBoundingClientRect());
  return r.left >= svg.left && r.right <= svg.right && r.top >= svg.top && r.bottom <= svg.bottom;
}));

(async () => {
  const browser = await chromium.launch();
  try {
    // The served history: official axes, a square plot, legible labels, and a
    // frame that stays put when plots, axes, zoom, highlights and runs change.
    // 1120px is the narrowest width with full metric names.
    await Promise.all([1280, 1120, 900, 640, 390, 320].map(async width => {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.goto(`${base}?phase=2`);
      await ready(page);
      await page.evaluate(() => document.fonts.ready);
      await settled(page);
      assert.equal(await page.locator('#plot-time').isChecked(), true, 'the stepped chart comes first');
      const line = await layout(page);
      let before = line;
      const still = async label => assert.deepEqual(await layout(page), before, `${label} at ${width}px`);
      // The player is the one part that moves: from the standings to the
      // overview's place. Where it had its own row, on phones, the table closes up.
      const moving = width < 672 ? ['.st-nav', '#thead'] : ['.st-nav'];
      const fixed = boxes => Object.fromEntries(Object.entries(boxes).filter(([sel]) => !moving.includes(sel)).map(([sel, b]) => [sel, sel === '#standings' ? b.slice(0, 3) : b]));
      assert.equal(await page.locator('#mini').isVisible(), true);
      assert.equal(await page.locator('#st-scrub').isVisible(), false);
      assert.equal(await page.locator('#standings #st-play').isVisible(), true);
      await toggle(page, 'scatter');
      assert.deepEqual(fixed(await layout(page)), fixed(line), `switching plots at ${width}px`);
      assert.equal(await page.locator('#mini').isVisible(), false, 'the overview belongs to the stepped chart');
      assert.equal(await page.locator('#st-scrub').isVisible(), true);
      assert.equal(await page.locator('#player #st-play').isVisible(), true);
      assert.equal(await page.locator('#st-play').count(), 1, 'one player');
      const slot = await page.locator('#player').boundingBox();
      const parts = await page.locator('#player :is(button, input, b)').evaluateAll(els => els.map(el => el.getBoundingClientRect()).filter(r => r.width).map(r => [r.left, r.right, r.top, r.bottom]));
      assert.ok(parts.every(([l, r, t, b]) => l >= slot.x - 0.5 && r <= slot.x + slot.width + 0.5 && t >= slot.y - 0.5 && b <= slot.y + slot.height + 0.5), `the player fits its slot at ${width}px`); // Half a pixel for rounding.
      before = await layout(page);
      // One row of controls from tablet width up; 60px is less than two rows.
      if (width >= 900) assert.ok(before['.controls'][3] < 60, `controls fit one row at ${width}px`);
      const p = await plot(page);
      assert.ok(Math.abs(p.width - p.height) < 0.01, `square at ${width}px: ${p.width} × ${p.height}`);
      assert.equal(await inside(page), true, `no sideways page scroll at ${width}px`);
      assert.equal(await labelsOverlap(page), false, `labels are clear of each other at ${width}px`);
      assert.deepEqual([await page.locator('#x-axis').inputValue(), await page.locator('#y-axis').inputValue()], ['correctness', 'maintainability']);
      assert.equal(await param(page, 'x_axis'), null, 'default axes stay out of the link');
      assert.equal(await param(page, 'plot'), 'scatter');
      assert.ok(await axisText(page), `axis text is whole at ${width}px`);
      await page.locator('#zoom-fit').click();
      await still('zooming');
      await page.locator('#y-axis').selectOption('diff-readability');
      await still('changing an axis');
      await page.locator('label:has(#scale-linear)').click();
      await still('changing the scale');
      await page.locator('label:has(#trails-hide)').click();
      await still('hiding trails');
      for (let i = 0; i < 4; i += 1) await page.locator('#tbody .key[aria-pressed="false"]').first().click(); // Enough to overflow the legend.
      await page.evaluate(() => scrollTo(0, 0));
      await still('highlighting more teams');
      await page.locator('#st-scrub').focus();
      await page.keyboard.press('Home');
      // These runs include one-digit ranks, provisional statuses and longer dates.
      for (let i = 0; i < 25; i += 1) {
        await page.keyboard.press('ArrowRight');
        await still(`run ${i + 2}`);
      }
      await toggle(page, 'time');
      before = line;
      await still('switching back');
      // The longest tick, 24,531, is at the right edge here.
      await page.goto(`${base}?phase=1&plot=scatter&display=matched`);
      await ready(page);
      assert.ok(await axisText(page), `phase one's axis text is whole at ${width}px`);
      await page.close();
    }));

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/phase-two.csv', route => route.fulfill({ contentType: 'text/csv', body: csv }));
    await page.goto(`${scatter}&teams=Alpha&duration=all`);
    await ready(page);
    // Alpha's lowest correctness is 40 and the lowest maintainability is 50,
    // so the axes start at 25 and 50.
    let p = await plot(page);
    near(p.dots.Alpha, [1, 0.8], 'last run, Alpha at 100, 90');
    near(p.dots.Beta, [(90 - 25) / 75, 0.2], 'last run, Beta at 90, 60');
    assert.equal(p.dots.Gamma, undefined, 'a team without both scores has no dot');
    assert.equal(await page.locator('#chart-sub').textContent(), '2 of 3 teams have both scores');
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
    // A trail tapers over its whole length, late in the window or early, so it
    // never looks uniform: each band is thinner and fainter than the newer one.
    const tapers = async label => {
      const bands = await page.locator('#scatter .trails path[data-team="Alpha"]').evaluateAll(els => els
        .map(el => [...['data-band', 'stroke-width', 'stroke-opacity'].map(k => +el.getAttribute(k)), el.getTotalLength()]).sort((a, b) => a[0] - b[0]));
      assert.equal(bands.length, 24, label);
      assert.ok(bands.every((b, i) => !i || (b[1] < bands[i - 1][1] && b[2] < bands[i - 1][2])), `${label}: ${JSON.stringify(bands)}`);
      assert.ok(bands.every(b => Math.abs(b[3] - bands[0][3]) < 0.1), `${label}: equal lengths`); // Path measuring is approximate.
      assert.ok(bands[0][1] >= 4 * bands[23][1] && bands[0][2] >= 4 * bands[23][2], `${label}: a visible difference`);
    };
    await tapers('last run');
    await page.locator('#st-first').click();
    await page.locator('#st-next').click();
    await settled(page);
    await tapers('second run');
    await page.locator('#st-last').click();
    await settled(page);
    const trailed = () => page.locator('#scatter .trails path').evaluateAll(els => [...new Set(els.map(el => el.dataset.team))].sort());
    assert.deepEqual(await trailed(), ['Alpha'], 'only highlighted teams have trails');

    // Trails can be hidden, also for a team under the pointer; links keep that.
    await page.locator('label:has(#trails-hide)').click();
    assert.deepEqual(await trailed(), []);
    await page.locator('#scatter .team-dot[data-team="Beta"] circle').hover();
    assert.equal(await page.locator('#scatter-tip').isVisible(), true);
    assert.deepEqual(await trailed(), [], 'pointing shows no trail either');
    await page.locator('#st-prev').click();
    await settled(page);
    assert.deepEqual(await trailed(), [], 'nor does a change of run');
    assert.equal(await param(page, 'trails'), 'hide');
    await page.reload();
    await ready(page);
    assert.deepEqual(await trailed(), []);
    await page.locator('#trails-hide').focus();
    await page.keyboard.press('ArrowLeft'); // To Show, by keyboard.
    assert.deepEqual(await trailed(), ['Alpha']);
    assert.equal(await param(page, 'trails'), null);
    await page.locator('#st-last').click();
    await settled(page);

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
    assert.equal(await param(page, 'as_of'), null);
    await page.locator('#st-play').click();
    const track = await scrub.boundingBox(); // After the click, which can scroll the page.
    await page.mouse.move(track.x + track.width / 3, track.y + track.height / 2); // A third of the way is the second of four runs.
    await page.mouse.down();
    await page.mouse.up();
    assert.equal(await scrub.inputValue(), '1');
    assert.equal(await param(page, 'as_of'), '2026-12-01T08:00Z');
    assert.equal(await page.locator('#st-play').getAttribute('aria-pressed'), 'false', 'the slider pauses playback');
    await settled(page);

    // Pointing at a grey team names it and shows its trail; clicking toggles it.
    await page.locator('#st-next').click(); // Beta's second run, so it has a trail.
    await settled(page);
    await page.locator('#scatter').evaluate(el => el.scrollIntoView({ block: 'center' })); // Raw mouse moves need it on screen.
    const at = async team => {
      const b = await page.locator(`#scatter .team-dot[data-team="${team}"] circle`).boundingBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };
    await page.mouse.move(...await at('Beta'));
    assert.match(await page.locator('#scatter-tip').innerText(), /Beta[\s\S]*90\.00[\s\S]*50\.00[\s\S]*Click to highlight/);
    assert.deepEqual(await trailed(), ['Alpha', 'Beta']);
    assert.equal(await param(page, 'teams'), 'Alpha', 'hovering selects nothing');
    await page.mouse.click(...await at('Beta'));
    assert.equal(await param(page, 'teams'), 'Alpha,Beta');
    assert.equal(await page.locator('tr[data-team="Beta"] .key').getAttribute('aria-pressed'), 'true');
    await page.mouse.click(...await at('Beta'));
    assert.equal(await param(page, 'teams'), 'Alpha');
    await page.mouse.move(5, 5);
    assert.equal(await page.locator('#scatter-tip').isHidden(), true);

    // Zoom: plain scrolling moves the page; Ctrl + scroll zooms about the pointer.
    const spot = await at('Alpha');
    await page.mouse.move(...spot);
    const scrolled = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, 40);
    await page.waitForFunction(y => scrollY !== y, scrolled);
    assert.equal(await zoomed(page), 1);
    await page.mouse.wheel(0, -40);
    await page.waitForFunction(y => scrollY === y, scrolled);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -50);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => document.querySelector('#scatter').classList.contains('is-zoomed'));
    assert.ok(await zoomed(page) > 1);
    // Mouse positions are whole pixels, which 2× can turn into one pixel of drift.
    (await at('Alpha')).forEach((v, i) => assert.ok(Math.abs(v - spot[i]) <= 1, 'the team under the pointer stays there'));
    // Dragging pans, without selecting a team or the page's text.
    await page.mouse.down();
    await page.mouse.move(spot[0] + 20, spot[1] + 15, { steps: 4 });
    await page.mouse.up();
    (await at('Alpha')).forEach((v, i) => assert.ok(Math.abs(v - spot[i] - [20, 15][i]) <= 1, 'the plot follows the drag'));
    assert.equal(await param(page, 'teams'), 'Alpha', 'a drag is not a click');
    // A return from the other plot keeps the zoom.
    const held = await zoomed(page);
    await toggle(page, 'time');
    await toggle(page, 'scatter');
    assert.equal(await zoomed(page), held);
    // Leaving mid-glide stops the dots; page errors are checked at the end.
    await page.evaluate(() => { document.querySelector('#st-prev').click(); document.querySelector('#plot-time').click(); });
    await settled(page);
    await toggle(page, 'scatter');
    await page.locator('#zoom-reset').click();
    assert.equal(await zoomed(page), 1);
    // The same by keyboard; arrows alone still step through runs.
    await page.locator('#scatter').focus();
    await page.keyboard.press('+');
    await page.keyboard.press('+');
    assert.equal(await zoomed(page), 2.3, 'two steps of 1.5');
    const was = (await plot(page)).ticks.join();
    await page.keyboard.press('Shift+ArrowLeft');
    assert.notEqual((await plot(page)).ticks.join(), was, 'Shift + arrow pans');
    await page.keyboard.press('-');
    assert.equal(await zoomed(page), 1.5);
    await page.keyboard.press('0');
    assert.equal(await zoomed(page), 1);
    await page.keyboard.press('Home');
    assert.equal(await scrub.inputValue(), '0');
    await page.keyboard.press('ArrowRight');
    assert.equal(await scrub.inputValue(), '1');
    await settled(page);
    // Fit centres the highlighted team and says how many teams it leaves out.
    await page.locator('#zoom-fit').click();
    assert.ok(await zoomed(page) > 2);
    near((await plot(page)).dots.Alpha.map(v => Math.round(v * 10) / 10), [0.5, 0.5], 'Alpha is central');
    assert.equal(await page.locator('#chart-sub').textContent(), '1 of 2 teams in view');
    assert.equal(await page.locator('#scatter .team-dot[data-team="Beta"]').isVisible(), false);

    // Axes: new metrics start unzoomed, a clash swaps, and links restore.
    await page.locator('#x-axis').selectOption('maintainability');
    assert.equal(await page.locator('#y-axis').inputValue(), 'correctness', 'choosing the other axis swaps them');
    assert.equal(await zoomed(page), 1);
    near((await plot(page)).dots.Alpha, [0.4, (60 - 25) / 75], 'swapped axes at once');
    await page.locator('#y-axis').selectOption('delta-efficiency'); // Out of 50, so its quarters are 12.5 wide.
    near((await plot(page)).dots.Alpha, [0.4, 0.6], 'Alpha at 70, 30 of 50');
    assert.deepEqual([await param(page, 'x_axis'), await param(page, 'y_axis')], ['maintainability', 'delta-efficiency']);
    // Both axes follow the scale switch.
    await page.locator('#zoom-in').click();
    await page.locator('label:has(#scale-log)').click();
    assert.equal(await zoomed(page), 1, 'new bounds start unzoomed');
    const logged = await plot(page);
    assert.ok(logged.dots.Alpha[0] < 0.4 && logged.dots.Alpha[1] < 0.6 && logged.dots.Alpha.every(v => v > 0), 'a log scale makes room near the maximum');
    assert.equal(await param(page, 'scale'), null, 'log is the default');
    await page.locator('#zoom-fit').click();
    assert.ok((await plot(page)).ticks.length >= 6, 'zoomed log axes keep their ticks'); // Two titles, and two ticks an axis.
    await page.locator('label:has(#scale-linear)').click();
    const shared = await page.evaluate(() => location.href);
    await page.locator('label:has(#phase-one)').click();
    assert.deepEqual([await page.locator('#x-axis').inputValue(), await page.locator('#y-axis').inputValue()], ['points', 'permove']);
    assert.equal(await page.locator('#plot-scatter').isChecked(), true, 'switching phase keeps the plot');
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
    await page.goto(`${scatter}&x_axis=toString&y_axis=points`);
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
    await touch.goto(`${scatter}&teams=Alpha&duration=all`);
    await ready(touch);
    await touch.locator('#scatter').scrollIntoViewIfNeeded();
    await touch.locator('#scatter .team-dot[data-team="Beta"] circle').tap({ force: true });
    assert.equal(await param(touch, 'teams'), 'Alpha,Beta');
    assert.equal(await touch.locator('#scatter-tip').isVisible(), true);
    assert.equal(await inside(touch), true);
    await touch.locator('#chart-title').tap();
    assert.equal(await touch.locator('#scatter-tip').isVisible(), false);
    // Two fingers zoom; one finger then pans, and lifting it selects nothing.
    await touch.locator('#scatter').evaluate(el => el.scrollIntoView({ block: 'center' }));
    const frame = await touch.locator('#scatter').boundingBox();
    const [cx, cy] = [frame.x + frame.width * 0.6, frame.y + frame.height * 0.4];
    const client = await phone.newCDPSession(touch);
    const fingers = (type, ...points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await fingers('touchStart', [cx - 20, cy], [cx + 20, cy]);
    for (const d of [30, 40]) await fingers('touchMove', [cx - d, cy], [cx + d, cy]);
    await fingers('touchEnd');
    assert.ok(Math.abs(await zoomed(touch) - 2) < 0.3, 'fingers twice as far apart zoom about 2×');
    const teamsBefore = await param(touch, 'teams');
    const ticksBefore = (await plot(touch)).ticks.join();
    const scrollBefore = await touch.evaluate(() => scrollY);
    await fingers('touchStart', [cx, cy]);
    for (const d of [15, 40]) await fingers('touchMove', [cx - d, cy - d]);
    await fingers('touchEnd');
    assert.notEqual((await plot(touch)).ticks.join(), ticksBefore);
    assert.equal(await param(touch, 'teams'), teamsBefore);
    assert.equal(await touch.evaluate(() => scrollY), scrollBefore, 'panning does not scroll the page');
    assert.ok((await touch.locator('#st-scrub').boundingBox()).height >= 44);
    await phone.close();
    console.log('Scatter: official axes, square and motionless frame, plot switch, one player shared with the table, slider, fading trails, highlighting, zoom, axis choices, links, reduced motion, touch, and responsive layout passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
