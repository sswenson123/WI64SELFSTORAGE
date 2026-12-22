const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, serve, openPage, minutesPass, plantSeptemberFile, ROOT } = require('./site.js');

const FACILITY = 'c621f5d9-15d0-4cc0-b26f-d4aa778139e7';
const PICKER = `https://rental-center.storedge.com/?companyId=ef2375f3-b212-4670-bbc0-be544f6614b6&facilityId=${FACILITY}#/move-in`;
const SIZES = [
  { key: '8x8', feed: '8x8', price: 55, id: '0f3b6d30-531f-4901-8a98-a14ef58a1df3' },
  { key: '10x14', feed: '14x10', price: 80, id: '951b3815-c2a5-4ac1-a065-044bdf3bff2f' },
  { key: '10x20', feed: '20x10', price: 95, id: '98a12a17-cf12-4b82-ad10-7f422008b278' },
  { key: '10x26', feed: '26x10', price: 130, id: '29b4eed9-88d4-4b3b-94e1-ecf06c352e13' },
];
// counts: { '10x14': 2 }; sizes not named are 0
function feedWith(counts = {}) {
  return Object.fromEntries(SIZES.map((s) => [s.id, {
    id: s.id, size: s.feed, price: s.price,
    available_units_count: s.key in counts ? counts[s.key] : 0,
  }]));
}

const read = (page) => page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, {
  bar: document.querySelector('.unit-avail-bar--' + key).textContent.trim(),
  price: document.querySelector('#unit-' + key + ' .unit-price').textContent,
  tablePrice: document.querySelector('[data-table-size="' + key + '"]').textContent,
  ctas: [...document.querySelectorAll('.unit-cta-' + key)].map((a) => ({ text: a.textContent, href: a.getAttribute('href') })),
}])), SIZES.map((s) => s.key));

function assertUnknown(unit, size) {
  assert.equal(unit.bar, 'Check current availability');
  assert.deepEqual(unit.ctas, [
    { text: 'Check Current Availability →', href: `${PICKER}/${FACILITY}/${size.id}` },
    { text: 'Check Online', href: `${PICKER}/${FACILITY}/${size.id}` },
  ]);
}
function assertFull(unit) {
  assert.equal(unit.bar, 'Currently full — join the waitlist');
  assert.deepEqual(unit.ctas.map((c) => c.text), ['Join the Waitlist →', 'Join the Waitlist →']);
}
function assertAvailable(unit, size, bar) {
  assert.equal(unit.bar, bar);
  assert.deepEqual(unit.ctas, [
    { text: 'Reserve This Unit →', href: `${PICKER}/${FACILITY}/${size.id}` },
    { text: 'Rent Now', href: `${PICKER}/${FACILITY}/${size.id}` },
  ]);
}

let browser, server;
test.before(async () => { browser = await chromium.launch(); server = await serve(); });
test.afterEach(() => Promise.all(browser.contexts().map((c) => c.close())));
test.after(async () => { await browser.close(); server.close(); });
const open = (reply, options, url = '/units') => {
  const feed = { reply };
  return openPage(browser, server, url, feed, options).then((page) => ({ page, feed }));
};

for (const [name, reply] of [
  ['request blocked', 'offline'],
  ['HTTP 500', 500],
  ['HTTP 503', 503],
  ['no answer', 'hang'],
  ['response is not JSON', '<html>Service Unavailable</html>'],
  ['JSON cut short', '{"a":{"size":"10x20","avail'],
  ['empty feed', {}],
]) {
  test(`failed request (${name}): no size is shown as available or full`, async () => {
    const { page } = await open(reply);
    const units = await read(page);
    for (const s of SIZES) {
      assertUnknown(units[s.key], s);
      assert.equal(units[s.key].price, '$' + s.price);
    }
    assert.match(await page.textContent('#price-updated'), reply === 'hang' ? /^$/ : /isn’t loading/);
    assert.deepEqual(page.errors, []);
  });
}

test('without JavaScript no size is shown as available or full', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/units`);
  assert.equal(await page.locator('.unit-avail-bar', { hasText: 'Check current availability' }).count(), 4);
  assert.equal(await page.getByText(/available now|currently full/i).count(), 0);
});

test('missing data: only the affected sizes are unknown', async () => {
  const reply = feedWith({ '10x26': 1 });
  delete reply[SIZES[0].id];                              // 8x8 not in the feed
  delete reply[SIZES[1].id].available_units_count;        // 10x14 has no count
  reply[SIZES[2].id].available_units_count = null;        // 10x20 count is null
  const { page } = await open(reply);
  const units = await read(page);
  assertUnknown(units['8x8'], SIZES[0]);
  assertUnknown(units['10x14'], SIZES[1]);
  assertUnknown(units['10x20'], SIZES[2]);
  assertAvailable(units['10x26'], SIZES[3], '1 unit available — move in today');
});

for (const count of ['3', -1, 1.5, true]) {
  test(`invalid count (${JSON.stringify(count)}) is unknown, and its valid price still shows`, async () => {
    const reply = feedWith({ '10x20': 1, '10x14': count });
    reply[SIZES[1].id].price = 85;
    const { page } = await open(reply);
    const units = await read(page);
    assertUnknown(units['10x14'], SIZES[1]);
    assert.equal(units['10x14'].price, '$85');
    assertAvailable(units['10x20'], SIZES[2], '1 unit available — move in today');
  });
}

test('a missing price keeps the price already on the page', async () => {
  const reply = feedWith();
  reply[SIZES[1].id].price = null;
  const { page } = await open(reply);
  assert.equal((await read(page))['10x14'].price, '$80');
});

test('all sizes full: every button opens the waitlist for its size', async () => {
  const { page } = await open(feedWith());
  const units = await read(page);
  for (const s of SIZES) {
    assertFull(units[s.key]);
    for (const cta of await page.locator('.unit-cta-' + s.key).all()) {
      await cta.click();
      assert.equal(await page.locator('#waitlist-modal').isVisible(), true);
      assert.equal(await page.locator('#waitlist-modal select[name="unit_size"]').inputValue(), s.key);
      await page.keyboard.press('Escape');
    }
  }
});

for (const s of SIZES) {
  test(`${s.key} open: its buttons go to its own storEDGE unit group, others stay on the waitlist`, async () => {
    const { page } = await open(feedWith({ [s.key]: 2 }));
    const units = await read(page);
    assertAvailable(units[s.key], s, '2 units available — move in today');
    for (const other of SIZES) if (other !== s) assertFull(units[other.key]);
  });
}

test('a size listed twice is only full when both listings are', async () => {
  const full = feedWith()[SIZES[2].id];
  const openGroup = { ...full, id: 'second-10x20', available_units_count: 1 };
  for (const pair of [[full, openGroup], [openGroup, full]]) {
    const { page } = await open(Object.fromEntries(pair.map((g) => [g.id, g])));
    assertAvailable((await read(page))['10x20'], { id: 'second-10x20' }, '1 unit available — move in today');
  }
});

test('mobile: each size has a visible, tappable button on its card', async () => {
  const { page } = await open(feedWith({ '10x20': 1 }), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const s of SIZES) {
    const cta = page.locator(`#unit-${s.key} .unit-cta-${s.key}`);
    assert.equal(await cta.isVisible(), true);
    const box = await cta.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `${s.key} button fits the screen`);
    if (s.key !== '10x20') {
      await cta.tap();
      assert.equal(await page.locator('#waitlist-modal').isVisible(), true);
      await page.keyboard.press('Escape');
    }
  }
});

test('stale data: an answer older than five minutes is dropped when re-reads fail', async () => {
  const { page, feed } = await open(feedWith({ '10x14': 1 }));
  assertAvailable((await read(page))['10x14'], SIZES[1], '1 unit available — move in today');
  feed.reply = 503;
  await minutesPass(page, 2);
  assertAvailable((await read(page))['10x14'], SIZES[1], '1 unit available — move in today');
  await minutesPass(page, 4);
  const units = await read(page);
  for (const s of SIZES) assertUnknown(units[s.key], s);
  feed.reply = feedWith();
  await minutesPass(page, 1);
  assertFull((await read(page))['10x14']);
});

test('a unit that sells while the page is open moves to the waitlist', async () => {
  const { page, feed } = await open(feedWith({ '10x14': 1 }));
  feed.reply = feedWith();
  await minutesPass(page, 1);
  const unit = (await read(page))['10x14'];
  assertFull(unit);
  assert.deepEqual(unit.ctas.map((c) => c.href), ['#', '#']);
});

test('a slow older answer cannot replace a newer one', async () => {
  let releaseOld;
  const { page, feed } = await open((route, headers) => { releaseOld = () => route.fulfill({ headers, json: feedWith({ '10x14': 1 }) }); });
  feed.reply = feedWith();
  await minutesPass(page, 1);
  assertFull((await read(page))['10x14']);
  await releaseOld();
  await page.waitForTimeout(150);
  assertFull((await read(page))['10x14']);
});

test('a September file cannot advertise units, whether the feed works or fails', async () => {
  for (const [reply, check] of [[feedWith(), assertFull], [503, assertUnknown]]) {
    const { page } = await open(reply);
    await plantSeptemberFile(page);
    const units = await read(page);
    for (const s of SIZES) check(units[s.key], s);
    assert.equal(page.fileReads, 0);
  }
});

test('if availability.js does not load, no size is shown as available or full', async () => {
  const { page } = await open(feedWith({ '10x14': 1 }));
  await page.route('**/js/availability.js', (route) => route.abort());
  await page.reload({ waitUntil: 'load' });
  const units = await read(page);
  for (const s of SIZES) assertUnknown(units[s.key], s);
});

test('mobile menu opens and Rent a Unit leads to /units', async () => {
  const { page } = await open(feedWith(), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, '/');
  await page.locator('.hamburger').tap();
  const link = page.locator('#mobileNav a', { hasText: 'Rent a Unit' });
  assert.equal(await link.isVisible(), true);
  await link.tap();
  await page.waitForURL('**/units');
});

test('no page or script uses the retired availability file', async () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'data/availability.json')), false);
  for (const f of ['units.html', 'index.html', 'js/availability.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /availability\.json/);
  }
});

test('homepage Rent and Reserve buttons lead to /units and work there', async () => {
  const { page } = await open(feedWith({ '10x20': 1 }), undefined, '/');
  const buttons = page.locator('a.btn', { hasText: /rent a unit|reserve/i });
  assert.equal(await buttons.count(), 5);
  for (const b of await buttons.all()) assert.equal(await b.getAttribute('href'), '/units');
  await page.locator('a.btn-lg', { hasText: 'Reserve Your Unit Today' }).click();
  await page.waitForURL('**/units');
  await page.waitForTimeout(250);
  assertAvailable((await read(page))['10x20'], SIZES[2], '1 unit available — move in today');
});

test('every other page keeps its direct storEDGE rental buttons', () => {
  const direct = {
    '10x20-storage-unit-new-richmond-wi.html': 3, 'boat-rv-storage-new-richmond-wi.html': 3, 'contact.html': 2,
    'drive-up-storage-new-richmond-wi.html': 3, 'faq.html': 3, 'self-storage-guide.html': 5,
    'storage-unit-prices-new-richmond-wi.html': 3, 'tenant-protection/index.html': 3, 'units.html': 3,
  };
  for (const [file, count] of Object.entries(direct)) {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const buttons = [...html.matchAll(/<a [^>]*class="btn [^>]*>/g)].filter(([tag]) => tag.includes(`href="${PICKER}"`));
    assert.equal(buttons.length, count, file);
  }
});

// Clicks one link without leaving the page and returns the GA4 events it sent.
async function eventsFrom(page, link) {
  await page.evaluate(() => {
    window.dataLayer.length = 0;
    window.addEventListener('click', (e) => e.preventDefault());
  });
  await link.click();
  return page.evaluate(() => window.dataLayer.filter((d) => d[0] === 'event').map((d) => d[1]));
}

test('tracking: homepage clicks to /units are not rent clicks', async () => {
  const { page } = await open(feedWith(), undefined, '/');
  const buttons = page.locator('a[href="/units"]:visible');
  assert.ok(await buttons.count() >= 4);
  for (const b of await buttons.all()) assert.deepEqual(await eventsFrom(page, b), []);
});

test('tracking: a storEDGE link sends one rent click, a waitlist button sends none', async () => {
  for (const reply of [feedWith({ '10x20': 1 }), 503]) {
    const { page } = await open(reply);
    for (const cta of await page.locator('.unit-cta-10x20').all()) assert.deepEqual(await eventsFrom(page, cta), ['rent_click']);
  }
  const { page } = await open(feedWith());
  for (const cta of await page.locator('.unit-cta-10x20').all()) {
    assert.deepEqual(await eventsFrom(page, cta), []);
    await page.keyboard.press('Escape');
  }
  const { page: contact } = await open(feedWith(), undefined, '/contact');
  assert.deepEqual(await eventsFrom(contact, contact.locator('a.btn:visible', { hasText: 'Rent a Unit' }).first()), ['rent_click']);
});
