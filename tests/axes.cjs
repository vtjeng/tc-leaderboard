// Run against a served checkout with the local Playwright dependency installed.
// Axis text stays whole and apart, and plots finite, for every metric and scale.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
const METRICS = {
  1: ['points', 'prng', 'sessions', 'anim', 'startup', 'permove'],
  2: ['composite', 'maintainability', 'delta-efficiency', 'diff-readability', 'correctness', 'base', 'livesnap', 'undo', 'extension'],
};
// Problems with the text of one plot's axes, and with its shapes.
const problems = (page, plot) => page.evaluate(selector => {
  const svg = document.querySelector(selector);
  const frame = svg.getBoundingClientRect();
  const texts = [...svg.querySelectorAll(selector === '#svg' ? 'text' : '.axes text')]
    .filter(t => getComputedStyle(t).visibility === 'visible')
    .map(t => ({ name: t.textContent, r: t.getBoundingClientRect() }));
  const found = [];
  for (const { name, r } of texts) if (r.left < frame.left - 0.5 || r.right > frame.right + 0.5) found.push(`cut: ${name}`); // Half a pixel for rounding.
  texts.forEach((a, i) => texts.slice(i + 1).forEach(b => {
    // Line boxes are taller than digits, so 4px of vertical overlap is clear space.
    if (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top + 4 < b.r.bottom && b.r.top + 4 < a.r.bottom) found.push(`overlap: ${a.name} and ${b.name}`);
  }));
  if ([...svg.querySelectorAll('path, text, line')].some(el => [...el.attributes].some(({ value }) => /NaN|Infinity/.test(value)))) found.push('not finite');
  return found;
}, plot);

(async () => {
  const browser = await chromium.launch();
  try {
    await Promise.all([1280, 320].flatMap(width => ['log', 'linear'].map(async scale => {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const check = async (plot, label) => assert.deepEqual(await problems(page, plot), [], `${label}, ${scale}, ${width}px`);
      for (const [view, metrics] of [['phase=1&display=matched', METRICS[1]], ['phase=1&display=remaining', METRICS[1]], ['phase=2', METRICS[2]]]) {
        // A short window ends with scores close to the maximum, which need the longest labels.
        await page.goto(`${base}?${view}&teams=vtjeng&duration=7d&scale=${scale}`);
        await ready(page);
        await page.evaluate(() => document.fonts.ready);
        for (const metric of metrics) {
          await page.locator(`label:has(input[name="metric"][value="${metric}"])`).click();
          await check('#svg', `${view} ${metric}`);
          await page.locator('#fit-highlighted').click();
          await check('#svg', `${view} ${metric}, fitted`);
        }
        await page.locator('label:has(#plot-scatter)').click();
        for (const metric of metrics) {
          await page.locator('#x-axis').selectOption(metric);
          await check('#scatter', `${view} ${metric} across`);
          await page.locator('#zoom-fit').click();
          await check('#scatter', `${view} ${metric} across, fitted`);
          await page.locator('#zoom-in').click();
          await page.locator('#zoom-in').click();
          await check('#scatter', `${view} ${metric} across, zoomed`);
        }
      }
      await page.close();
    })));

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    // asriniva's speed estimate is -0.0082 ms in every run of this window.
    await page.goto(`${base}?phase=1&metric=permove&teams=asriniva&duration=36h&utc_end=2026-11-14T02:14Z`);
    await ready(page);
    await page.locator('#fit-highlighted').click();
    assert.deepEqual(await problems(page, '#svg'), [], 'fitting to a negative estimate');
    const [lo, hi] = (await page.evaluate(() => new URLSearchParams(location.search).get('y_range'))).split(',').map(Number);
    assert.ok(lo === 0 && hi > 0, `${lo}, ${hi}`);

    // Distances below the maximum need it in view; without it, ticks are scores.
    await page.goto(`${base}?phase=1&display=matched&teams=vtjeng&duration=7d`);
    await ready(page);
    const ticks = () => page.locator('#svg text[text-anchor="end"]').allTextContents();
    assert.ok((await ticks()).includes('24,531') && (await ticks()).includes('−10'));
    await page.locator('#fit-highlighted').click(); // vtjeng is at 24,529 throughout.
    assert.ok((await ticks()).includes('24,529') && !(await ticks()).some(t => t.startsWith('−')), (await ticks()).join());

    // Four teams share the origin here. The highlighted one is on top: pointing
    // names it, and says who is under it; clicking removes it.
    await page.goto(`${base}?phase=1&plot=scatter&x_axis=sessions&y_axis=points&teams=Teoman21`);
    await ready(page);
    await page.locator('#scatter').evaluate(el => el.scrollIntoView({ block: 'center' }));
    const dot = await page.locator('#scatter .team-dot[data-team="Teoman21"] circle').boundingBox();
    const spot = [dot.x + dot.width / 2, dot.y + dot.height / 2];
    await page.mouse.move(...spot);
    assert.match(await page.locator('#scatter-tip').innerText(), /Teoman21[\s\S]*Same spot: asriniva, jrqc, serteal/);
    await page.mouse.click(...spot);
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('teams')), '');

    // The log scale explains itself to pointer and keyboard.
    const help = page.locator('#help-tooltip');
    await page.locator('label:has(#scale-log)').hover();
    assert.match(await help.innerText(), /maximum/);
    await page.mouse.move(5, 5);
    await help.waitFor({ state: 'hidden' });
    await page.locator('#scale-linear').focus();
    await page.keyboard.press('ArrowRight');
    assert.match(await help.innerText(), /maximum/);
    console.log('Axes: whole, separate and finite labels for every metric on both scales, negative estimates, coincident teams, and the log explanation passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
