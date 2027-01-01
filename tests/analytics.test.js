/** Which outside measuring scripts the pages ask for. Nothing here reaches Google, Microsoft or storEDGE. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { serve } = require('./site');

const ROOT = path.join(__dirname, '..');
const pages = [...fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')), 'tenant-protection/index.html']
  .filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').includes('site-footer'));
let server; let browser;
before(async () => { server = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); server.close(); });

test('every page loads Google Analytics and Clarity once each and links to the page that says so', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal(pages.length, 11);
  for (const file of pages) {
    const page = await browser.newPage(); const asked = []; const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route((u) => u.origin !== origin, (route) => { asked.push(route.request().url()); return route.abort(); });
    await page.goto(`${origin}/${file.replace(/(index)?\.html$/, '')}`);
    const scripts = asked.filter((u) => /googletagmanager|clarity/.test(u)).sort();
    assert.deepEqual(scripts, ['https://www.clarity.ms/tag/102e5gzeydn', 'https://www.googletagmanager.com/gtag/js?id=G-7ZQ001PLRR'], file);
    assert.equal(await page.locator('.footer-bottom a[href="/privacy"]').count(), 1, file);
    assert.deepEqual(errors, [], file);
    await page.close();
  }
});
