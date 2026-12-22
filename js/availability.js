/**
 * WI 64 Self Storage — live pricing & availability for /units.
 *
 * Reads storEDGE's unit-groups API in the browser. Each size is in one of
 * three states:
 *   available  the feed gives a count above 0  → rent link for that size
 *   full       the feed gives a count of 0     → waitlist
 *   unknown    anything else                   → the markup shipped in units.html
 *
 * Unknown covers a failed request, a size missing from the feed and a count
 * that isn't a number. It is never shown as available or full.
 */
(function () {
  var FACILITY = 'c621f5d9-15d0-4cc0-b26f-d4aa778139e7';
  var BASE = 'https://rental-center.storedge.com/';
  var API_URL = BASE + 'v1/facilities/' + FACILITY + '/unit-groups';
  var RENT_URL = BASE + '?companyId=ef2375f3-b212-4670-bbc0-be544f6614b6&facilityId=' + FACILITY +
    '#/move-in/' + FACILITY + '/';
  var KEYS = ['8x8', '10x14', '10x20', '10x26'];
  var REFRESH_MS = 60 * 1000;      // re-read while the page is being looked at
  var STALE_MS = 5 * 60 * 1000;    // after this without a good read, stop trusting it
  var lastGood = 0;                // when the answer on screen was asked for

  // storEDGE writes dimensions in either order ("20x10"); this site uses "10x20".
  function keyFor(size) {
    var n = (String(size).match(/\d+/g) || []).map(Number).slice(0, 2);
    n.sort(function (a, b) { return a - b; });
    var key = n.join('x');
    return KEYS.indexOf(key) > -1 ? key : null;
  }

  var shipped = {};
  KEYS.forEach(function (key) {
    var bar = document.querySelector('.unit-avail-bar--' + key);
    shipped[key] = {
      bar: bar,
      barClass: bar.className,
      barHtml: bar.innerHTML,
      ctas: [].map.call(document.querySelectorAll('.unit-cta-' + key), function (el) {
        return { el: el, href: el.getAttribute('href'), text: el.textContent };
      })
    };
  });
  var stamp = document.getElementById('price-updated');

  function setCtas(key, fn) {
    shipped[key].ctas.forEach(function (c) {
      var next = fn(c);
      c.el.textContent = next.text;
      c.el.setAttribute('href', next.href);
      c.el.onclick = next.onclick || null;
    });
  }

  function showUnknown(key) {
    var s = shipped[key];
    s.bar.className = s.barClass;
    s.bar.innerHTML = s.barHtml;
    setCtas(key, function (c) { return c; });
  }

  function showAvailable(key, group) {
    var count = group.available_units_count;
    var bar = shipped[key].bar;
    bar.className = 'unit-avail-bar unit-avail-bar--' + key + ' avail-badge avail-yes avail';
    bar.textContent = count + (count === 1 ? ' unit' : ' units') + ' available — move in today';
    setCtas(key, function (c) {
      return {
        text: c.el.classList.contains('btn-sm') ? 'Rent Now' : 'Reserve This Unit →',
        href: RENT_URL + group.id
      };
    });
  }

  function showFull(key) {
    var bar = shipped[key].bar;
    var join = function (e) { e.preventDefault(); window.openWaitlist(key); };
    bar.className = 'unit-avail-bar unit-avail-bar--' + key + ' avail-badge avail-no waitlist';
    bar.textContent = 'Currently full — join the waitlist';
    setCtas(key, function () { return { text: 'Join the Waitlist →', href: '#', onclick: join }; });
  }

  function showPrice(key, price) {
    if (typeof price !== 'number' || !(price > 0)) return;
    document.querySelector('#unit-' + key + ' .unit-price').textContent = '$' + price;
    document.querySelector('[data-table-size="' + key + '"]').textContent = '$' + price;
  }

  function isKnown(group) {
    return !!group && !!group.id && Number.isInteger(group.available_units_count) && group.available_units_count >= 0;
  }

  function apply(groups, asked) {
    if (!KEYS.some(function (key) { return isKnown(groups[key]); })) return fail();
    KEYS.forEach(function (key) {
      var group = groups[key];
      if (group) showPrice(key, group.price);
      if (!isKnown(group)) showUnknown(key);
      else if (group.available_units_count === 0) showFull(key);
      else showAvailable(key, group);
    });
    lastGood = asked;
    stamp.textContent = 'Prices & availability checked ' +
      new Date(asked).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // A single failed re-read keeps a result that is still recent.
  function fail() {
    if (Date.now() - lastGood < STALE_MS) return;
    KEYS.forEach(showUnknown);
    stamp.textContent = 'Live availability isn’t loading. Check online or call (651) 327-0146.';
  }

  function load() {
    var asked = Date.now();
    return fetch(API_URL, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('storEDGE returned ' + r.status);
        return r.json();
      })
      .then(function (raw) {
        var groups = {};
        Object.keys(raw || {}).forEach(function (id) {
          var key = raw[id] && keyFor(raw[id].size);
          // If a size is ever listed twice, it is only full when every listing is.
          if (key && (!groups[key] || groups[key].available_units_count === 0 || raw[id].available_units_count > 0)) groups[key] = raw[id];
        });
        // Requests can finish out of order. Never replace a newer answer with an
        // older one, or show an answer that took too long to arrive.
        if (asked < lastGood || Date.now() - asked >= STALE_MS) return;
        apply(groups, asked);
      })
      .catch(function (err) {
        console.warn('Availability not loaded:', err.message);
        fail();
      });
  }

  function refresh() {
    if (document.hidden) return;
    if (lastGood && Date.now() - lastGood >= STALE_MS) fail();
    load();
  }

  load();
  setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', function (e) { if (e.persisted) refresh(); });
})();
