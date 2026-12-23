// A small stand-in for fortnite.com/item-shop. The markup (data-testid names, hidden "V-Bucks Price"
// labels, the panel around the Purchase button) and the ".data" encoding follow the real site.
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'pirate-shop-autoclaim.user.js'), 'utf8');
const ORIGIN = 'https://www.fortnite.com';

// Tampermonkey's GM_* functions, backed by localStorage so that both tabs share them
const GM = `
const __listeners = [];
const GM_getValue = (k, d) => { const v = localStorage.getItem('gm_' + k); return v === null ? d : JSON.parse(v); };
const GM_setValue = (k, v) => { const old = GM_getValue(k); localStorage.setItem('gm_' + k, JSON.stringify(v)); __listeners.forEach(([n, f]) => n === k && f(k, old, v, false)); };
const GM_addValueChangeListener = (k, f) => {
  __listeners.push([k, f]);
  addEventListener('storage', e => { if (e.key === 'gm_' + k) f(k, JSON.parse(e.oldValue), JSON.parse(e.newValue), true); });
};
const GM_openInTab = url => window.open(url, '_blank');
`;

// React Router's turbo-stream format: a flat table whose values point at each other by index,
// with negative indexes for constants such as null (-5) and undefined (-7)
function encode(root) {
  const table = [];
  const seen = new Map();
  const put = v => {
    if (v === undefined) return -7;
    if (v === null) return -5;
    if (seen.has(v)) return seen.get(v);
    const i = table.push(null) - 1;
    seen.set(v, i);
    if (Array.isArray(v)) table[i] = v.map(put);
    else if (typeof v === 'object') table[i] = Object.fromEntries(Object.entries(v).map(([k, x]) => ['_' + put(k), put(x)]));
    else table[i] = v;
    return i;
  };
  put(root);
  return JSON.stringify(table) + '\n';
}

const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

// item: { name, base, price = 0, type, owned, hidden (not in the shop data), page: {...} }
//   page.price / page.dialogPrice: what the item page / confirm dialog say, when different
//   page.noPrice: the page shows no price; page.lyrics: extra warning dialog first
function normalise(item, i) {
  const type = item.type || 'emote';
  const dir = { jamtrack: 'jam-tracks', dynamicbundle: 'offers' }[type] || type + 's';
  const urlName = `${slug(item.name)}-${(0xabc000 + i).toString(16)}`;
  return { base: 500, price: 0, page: {}, ...item, type, urlName, path: `/item-shop/${dir}/${urlName}`, offerId: `v2:/${i}` };
}

const priceBlock = (price, base) => `<div data-testid="vbuck-price"><span class="sr">${price < base ? 'Discounted ' : ''}V-Bucks Price</span>` +
  `<span data-testid="current-vbuck-price"><svg></svg>${price ? price.toLocaleString('en-US') : 'FREE'}</span>` +
  (price < base ? `<span class="sr">Original V-Bucks Price</span><s data-testid="original-price">${base.toLocaleString('en-US')}</s>` : '') + '</div>';

const html = body => `<!doctype html><html><head><style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style></head><body>${body}</body></html>`;

const tile = it => `<div data-testid="grid-catalog-item"><div data-testid="${it.type}-tile"><a href="${ORIGIN}${it.path}">
  <div>New!</div><div data-testid="item-title"><div>${esc(it.name)}</div></div>
  ${it.owned ? '<div>OWNED</div>' : priceBlock(it.price, it.base)}<img alt=""></a></div></div>`;

const homePage = shop => html(`<main id="main"><h1>Item Shop</h1><div>${shop.items.map(tile).join('')}</div></main>`);

function itemPage(shop, it) {
  const price = it.page.price ?? it.price;
  const panel = it.owned ? '<div>OWNED</div>'
    : `<div>${it.page.noPrice ? '' : priceBlock(price, it.base)}</div><div>${shop.signedOut
      ? `<a href="${ORIGIN}/item-shop/login?redirectTo=x">Sign in to Purchase</a>` : '<button id="buy">Purchase</button>'}</div>`;
  return html(`<main id="main"><div>
    <div><h1>${esc(it.name)}</h1>${it.page.noPrice || it.owned ? '' : priceBlock(price, it.base)}</div>
    <div id="panel">${panel}</div>
    <div data-testid="carousel"><p>${esc(it.name)}</p><p>Free</p></div></div></main>
  <script>
    const buy = document.getElementById('buy');
    const dialog = (text, label, next) => {
      const d = document.createElement('div');
      d.setAttribute('role', 'dialog');
      d.innerHTML = '<p>' + text + '</p><button>Cancel</button><button class="ok">' + label + '</button>';
      d.querySelector('.ok').onclick = () => { d.remove(); next(); };
      document.body.append(d);
    };
    const confirmBuy = () => dialog(${JSON.stringify(esc(it.page.dialogPrice ? `Buy ${it.name} for ${it.page.dialogPrice} V-Bucks?` : `Get ${it.name}?`))}, 'Confirm', () =>
      fetch('/__clicked', { method: 'POST', body: ${JSON.stringify(it.name)} }).then(() => { document.getElementById('panel').textContent = 'OWNED'; }));
    if (buy) buy.onclick = () => ${it.page.lyrics ? "dialog('This song has explicit lyrics.', 'Continue', confirmBuy)" : 'confirmBuy()'};
  </script>`);
}

const pricing = (it, price = it.price) => ({ basePrice: it.base, finalPrice: price, amountOff: it.base - price, currencyType: 'MtxCurrency' });
const ownership = it => (it.owned ? 'owned' : 'unowned');
// songs really do carry "sid_placeholder" template ids
const template = it => (it.type === 'jamtrack' ? 'SparksSong:sid_placeholder_978' : 'AthenaDance:eid_x');
const offerMainType = it => (it.type === 'dynamicbundle' ? 'Bundle' : 'MainItemType');

function dataFor(shop, pathname) {
  if (pathname === '/item-shop.data') {
    const sections = shop.items.filter(it => !it.hidden).map(it => ({
      offerId: it.offerId, title: it.name, assetType: it.type, offerMainType: offerMainType(it), primaryTemplateId: template(it),
      ownershipStatus: ownership(it), newUntil: null, ratingWarning: undefined, pricing: pricing(it),
    }));
    return { 'routes/item-shop._index': { data: { isLoggedIn: !shop.signedOut, templateTakeover: undefined, actionData: null, catalog: { sections } } } };
  }
  if (pathname.endsWith('/csrf-token.data')) return { 'routes/item-shop.resources.csrf-token': { data: { csrfToken: 'token' } } };
  if (pathname.endsWith('/get-profile.data')) return { 'routes/item-shop.resources.get-profile': { data: { vbucksWallet: { balance: shop.balance } } } };
  const it = shop.items.find(x => x.path + '.data' === pathname);
  // on item pages the offer itself has no name; it sits in item.forSale
  return it && { 'routes/item-shop.$assetType.$assetName': { data: { item: {
    title: it.name, assetType: it.type, offerMainType: offerMainType(it), ownershipStatus: ownership(it), urlName: it.urlName, ratingWarning: undefined,
    forSale: { offerId: it.offerId, pricing: pricing(it, it.page.dataPrice ?? it.price) },
  } } } };
}

// Runs the userscript against `shop` until it finishes. Returns what it did.
//   shopDown: the shop's own data can't be read; dataDown: no ".data" request works at all
//   cfg: overrides for the script's CFG; charges: V-Bucks the server takes per click
async function run(options) {
  const shop = { balance: 1000, ...options, items: options.items.map(normalise) };
  const clicked = [], posted = [];
  let script = SCRIPT;
  const cfg = { pageSettle: 100, scanDelay: 20, afterClickDelay: 60, itemTimeout: 2500, ownedSkipAfter: 300, priceTimeout: 600, ...options.cfg };
  for (const [k, v] of Object.entries(cfg)) {
    const next = script.replace(new RegExp(`(\\n    ${k}: )[^,]+,`), `$1${JSON.stringify(v)},`);
    if (next === script) throw new Error(`CFG.${k} not found in the script`);
    script = next;
  }

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const errors = [];
    await context.route('**/*', route => {
      const req = route.request();
      const { pathname, origin } = new URL(req.url());
      if (origin !== ORIGIN) return route.abort();
      if (pathname === '/__clicked') {
        clicked.push(req.postData());
        if (shop.charges) shop.balance -= shop.charges;
        return route.fulfill({ body: 'ok' });
      }
      if (pathname === '/item-shop/purchase.data') {
        const form = Object.fromEntries(new URLSearchParams(req.postData()));
        const it = shop.items.find(x => x.offerId === form.offerId);
        posted.push({ name: it.name, expected: form.expectedTotalPrice });
        const ok = it.price === 0;
        if (ok) it.owned = true;
        return route.fulfill({ body: encode({ data: ok ? { success: true, data: null } : { success: false, error: 'price mismatch' } }) });
      }
      if (pathname.endsWith('.data')) {
        const data = shop.dataDown || (shop.shopDown && pathname === '/item-shop.data') ? null : dataFor(shop, pathname);
        return data ? route.fulfill({ body: encode(data) }) : route.fulfill({ status: 503, body: 'unavailable' });
      }
      const it = shop.items.find(x => x.path === pathname);
      if (pathname !== '/item-shop' && !it) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: it ? itemPage(shop, it) : homePage(shop) });
    });
    context.on('weberror', e => errors.push(e.error().message));
    await context.addInitScript({ content: `addEventListener('DOMContentLoaded', () => {${GM}\n${script}\n});` });

    const page = await context.newPage();
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('gm_pso2_state')));
    await page.goto(ORIGIN + '/item-shop');
    await page.click('#pso-launch');
    await page.click('#pso-start');
    let s;
    const until = Date.now() + 45000;
    do {
      await page.waitForTimeout(100);
      s = await state();
    } while (!(s && ['done', 'stopped'].includes(s.phase)) && Date.now() < until);

    const status = Object.fromEntries(Object.values(s.items).map(i => [i.name, i.status]));
    return { phase: s.phase, mode: s.mode, notice: s.notice, balance: s.balance, log: s.log, status, clicked, posted, errors };
  } finally {
    await browser.close();
  }
}

module.exports = { run };
