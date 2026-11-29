// Run against a served checkout or Cloudflare preview with Playwright on NODE_PATH.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const ready = page => page.waitForSelector('body:not(.loading):not(.load-failed)');
(async () => {
  const browser = await chromium.launch();
  try {
    // Desktop shows the introductory help and the full scoring formula.
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}?phase=2&teams=vtjeng`);
    await ready(page);
    assert.equal(await page.locator('#phase-note').isVisible(), false);
    assert.equal(await page.evaluate(() => !!(document.querySelector('#phase-two-notes').compareDocumentPosition(document.querySelector('.card')) & Node.DOCUMENT_POSITION_FOLLOWING)), true); // The notes precede the chart.
    const bubble = page.locator('#help-tooltip');
    for (const key of ['base', 'livesnap', 'undo', 'extension']) {
      const button = page.locator(`[data-component="${key}"]`);
      await button.hover();
      assert.equal(await bubble.isVisible(), true);
      assert.match(await bubble.textContent(), /25 points/);
      assert.equal(await bubble.locator('strong').textContent(), await button.getAttribute('data-tooltip-title'));
      assert.ok(await bubble.locator('strong').evaluate(el => Number(getComputedStyle(el).fontWeight) > Number(getComputedStyle(el.parentElement).fontWeight)));
      // A synthetic pointer event checks same-event visibility, without an auto-wait masking a delay.
      assert.equal(await button.evaluate(el => {
        el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        return !document.querySelector('#help-tooltip').hidden;
      }), true);
      await button.focus();
      assert.ok((await button.getAttribute('aria-describedby')).includes('help-tooltip'));
      await page.keyboard.press('Escape');
      assert.equal(await bubble.isVisible(), false);
    }
    // Formula and variable headers sit directly above their corresponding score columns.
    await page.locator('#standings').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#thead tr').first().locator('th.score-formula').allTextContents().then(a => a.join('|')), 'C×M/100|M');
    const composite = await page.locator('#thead button[data-key="composite-combined"]').boundingBox();
    const formula = await page.locator('#thead th.score-formula').first().boundingBox();
    assert.ok(composite.x >= formula.x && composite.x + composite.width <= formula.x + formula.width);
    const total = page.locator('tr[data-team="vtjeng"] [data-score="correctness-combined"]');
    const part = page.locator('tr[data-team="vtjeng"] [data-score="base-combined"]');
    assert.equal(await total.evaluate(el => getComputedStyle(el).fontWeight), await part.evaluate(el => getComputedStyle(el).fontWeight));
    const sorted = page.locator('#thead button[data-key="maintainability-combined"]');
    await sorted.hover();
    assert.match(await bubble.textContent(), /Maintainability/);
    await sorted.click();
    // Sorting replaces the button and restores focus; any open tooltip must describe the new button.
    if (await bubble.isVisible()) {
      assert.match(await bubble.textContent(), /Maintainability/);
      assert.ok((await page.locator('#thead button[data-key="maintainability-combined"]').getAttribute('aria-describedby')).includes('help-tooltip'));
    }
    // Native title attributes would reintroduce delayed duplicate tooltips.
    assert.equal(await page.locator('[title]').count(), 0);
    await page.setViewportSize({ width: 768, height: 900 }); // Tablet width must retain all score columns.
    assert.equal(await page.locator('.table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    // A narrow touch viewport checks explanations without hover and edge clamping.
    const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await touch.goto(`${base}?phase=2&teams=vtjeng`);
    await ready(touch);
    await touch.locator('[data-component="livesnap"]').tap();
    const touchBubble = touch.locator('#help-tooltip');
    assert.equal(await touchBubble.isVisible(), true);
    assert.match(await touchBubble.textContent(), /JSON/);
    const box = await touchBubble.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390); // The tooltip stays inside the phone viewport.
    await touch.locator('h1').tap();
    assert.equal(await touchBubble.isVisible(), false);
    await touch.close();
    assert.deepEqual(errors, []);
    console.log('Formula placement, neutral totals, introductory component help, instant pointer/focus/touch tooltips, dismissal, tablet fit, and viewport clamping passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
