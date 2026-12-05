// ==UserScript==
// @name         Fortnite Pirate Shop Auto-Claim
// @namespace    mrhakans.pirateshop
// @version      2.1
// @description  Claims every FREE item in the Item Shop while Pirate Shop Access is active. Live dashboard on the Item Shop, work happens in a background tab.
// @homepageURL  https://github.com/MrHakan/fortnite-pirate-shop-autoclaim
// @updateURL    https://raw.githubusercontent.com/MrHakan/fortnite-pirate-shop-autoclaim/main/pirate-shop-autoclaim.user.js
// @downloadURL  https://raw.githubusercontent.com/MrHakan/fortnite-pirate-shop-autoclaim/main/pirate-shop-autoclaim.user.js
// @match        https://www.fortnite.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @noframes
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ================= SETTINGS =================
  const CFG = {
    claimTexts: ['purchase', 'claim', 'get for free', 'get free', 'buy now', 'buy', 'free', 'get'],
    confirmTexts: ['continue', 'proceed', 'confirm', 'purchase', 'claim', 'buy', 'yes', 'ok'],
    blockTexts: ['gift', 'wishlist', 'share', 'v-bucks', 'get fortnite', 'view offer', 'about', 'cancel', 'close', 'refund'],
    scanStep: 1.5,         // scroll step while scanning (x screen height)
    scanDelay: 220,        // wait between scroll steps (ms)
    scanStuckSteps: 3,     // how many "no movement" steps = bottom reached
    pageSettle: 1200,      // wait after a page loads (ms)
    ownedSkipAfter: 3500,  // item page shows OWNED and no button → skip after (ms)
    itemTimeout: 15000,    // max wait for the purchase button (ms)
    confirmTimeout: 14000, // max time for dialogs + verification after clicking (ms)
    afterClickDelay: 900,  // wait after each dialog click (ms)
    workerTabActive: false,// true = worker tab opens in foreground (use if background tab stalls)
    tickSound: true,       // default for the "only sound when finished" toggle (true = blip on every claim)
  };
  // ============================================

  const KEY = 'pso2_state';
  const ACTIVE = ['scanning', 'scanning-categories', 'claiming'];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = u => {
    try {
      const p = new URL(u, location.origin).pathname.toLowerCase();
      return p.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/, '').replace(/\/+$/, '');
    } catch { return ''; }
  };
  const isItemUrl = u => /^\/item-shop\/[^/]+\/[^/]+/.test(norm(u));
  const isShopHome = () => norm(location.href) === '/item-shop';
  const onUrl = u => !!u && norm(location.href) === norm(u);
  const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  // ---------- shared state (synced between tabs) ----------
  const fresh = () => ({
    runId: Date.now(), phase: 'idle', items: {}, order: [], categories: [], catIndex: 0,
    queue: [], current: null, total: 0, processed: 0, claimStart: 0, navTries: 0,
    startedAt: 0, finishedAt: 0, log: [],
  });
  const load = () => GM_getValue(KEY, null) || fresh();
  const save = s => GM_setValue(KEY, s);
  const update = fn => { const s = load(); fn(s); save(s); return s; };
  const addLog = (s, m) => { console.log('[PirateShop]', m); s.log.push(m); s.log = s.log.slice(-40); };

  // ---------- page parsing ----------
  function cardOf(a) {
    let el = a;
    for (let i = 0; i < 6 && el.parentElement; i++) {
      const p = el.parentElement;
      const n = new Set([...p.querySelectorAll('a[href*="/item-shop/"]')].filter(x => isItemUrl(x.href)).map(x => norm(x.href))).size;
      if (n > 1) break;
      el = p;
    }
    return el;
  }

  function parseCards() {
    const out = [];
    document.querySelectorAll('a[href*="/item-shop/"]').forEach(a => {
      if (!isItemUrl(a.href) || a.closest('#pso-ov')) return;
      const card = cardOf(a);
      const text = (card.innerText || '').trim();
      const lines = text.split('\n').map(x => x.trim()).filter(Boolean);
      const up = text.toUpperCase();
      const status = /\bOWNED\b/.test(up) ? 'owned' : /\bFREE\b/.test(up) ? 'free' : 'other';
      // skip labels like "V-Bucks Price", prices, badges when picking the item name
      const junk = l => /^(OWNED|FREE|JAM TRACK|NEW|LEAVING SOON)$/i.test(l) || /v-?bucks|price/i.test(l) || /^[\d.,\s%-]+$/.test(l);
      const si = lines.findIndex(l => /^(OWNED|FREE)$/i.test(l));
      let picked = '';
      for (let j = (si >= 0 ? si : lines.length) - 1; j >= 0; j--) { if (!junk(lines[j])) { picked = lines[j]; break; } }
      const img = card.querySelector('img');
      const name = picked || (img && img.alt) || a.getAttribute('aria-label') || 'Item';
      const src = img ? (img.currentSrc || img.src || img.getAttribute('data-src') || '') : '';
      out.push({ url: a.href.split('#')[0], name, img: src.startsWith('data:') ? '' : src, status });
    });
    return out;
  }

  function findViewAll() {
    return [...document.querySelectorAll('a')]
      .filter(a => /^view all$/i.test((a.innerText || '').trim()) && a.href && /^\/item-shop\//.test(norm(a.href)) && !isItemUrl(a.href))
      .map(a => a.href.split('#')[0]);
  }

  function mergeItems(s, cards) {
    for (const c of cards) {
      const k = norm(c.url);
      const ex = s.items[k];
      if (!ex) { s.items[k] = { ...c, key: k }; s.order.push(k); continue; }
      if (!ex.img && c.img) ex.img = c.img;
      if (ex.status === 'other' && c.status !== 'other') ex.status = c.status;
      if (ex.status === 'free' && c.status === 'owned') ex.status = 'owned';
    }
  }

  async function scrollCollect(onCards, onViewAll) {
    window.scrollTo(0, 0);
    await sleep(300);
    let stuck = 0, lastY = -1;
    while (stuck < CFG.scanStuckSteps) {
      if (load().phase === 'stopped') return;
      onCards(parseCards());
      if (onViewAll) onViewAll(findViewAll());
      window.scrollBy(0, Math.round(innerHeight * CFG.scanStep));
      await sleep(CFG.scanDelay);
      stuck = Math.abs(scrollY - lastY) < 2 ? stuck + 1 : 0;
      lastY = scrollY;
    }
    onCards(parseCards());
    if (onViewAll) onViewAll(findViewAll());
    window.scrollTo(0, 0);
  }

  function buildQueue(s) {
    s.queue = s.order.filter(k => s.items[k].status === 'free');
    s.total = s.queue.length;
    s.processed = 0;
    s.claimStart = Date.now();
    addLog(s, `Scan complete: ${s.order.length} items found, ${s.total} to claim.`);
  }

  // ---------- buttons ----------
  function buttons(root = document) {
    return [...root.querySelectorAll('button, [role="button"], a[role="button"]')]
      .filter(b => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.closest('#pso-ov, #pso-worker'));
  }
  const btnText = b => (b.innerText || b.getAttribute('aria-label') || '').trim().toLowerCase();
  function findButton(texts, root = document) {
    const els = buttons(root);
    for (const want of texts) {
      for (const b of els) {
        const t = btnText(b);
        if (!t || CFG.blockTexts.some(x => t.includes(x))) continue;
        if (t === want || (want.length > 3 && t.includes(want))) return b;
      }
    }
    return null;
  }
  const openDialogs = () => [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="alertdialog"]')].filter(visible);
  const pageOwned = () => /\bOWNED\b/i.test(((document.querySelector('main') || document.body).innerText || '').slice(0, 1500));

  // =====================================================
  //                     WORKER TAB
  // =====================================================
  if (location.hash === '#pso-worker') sessionStorage.setItem('pso_worker', '1');
  const IS_WORKER = sessionStorage.getItem('pso_worker') === '1';

  function quitWorker() {
    sessionStorage.removeItem('pso_worker');
    try { window.close(); } catch { /* ignore */ }
  }

  const targetUrl = s => {
    if (s.phase === 'scanning-categories') return s.categories[s.catIndex] || null;
    if (s.phase === 'claiming') { const k = s.queue[0]; return k ? s.items[k].url : null; }
    return null;
  };

  function finishItem(key, status, msg) {
    update(s => {
      if (s.items[key]) s.items[key].status = status;
      s.queue = s.queue.filter(k => k !== key);
      s.current = null; s.navTries = 0; s.processed++;
      addLog(s, `${msg}: ${s.items[key] ? s.items[key].name : key}`);
    });
  }

  function skipCurrent(msg) {
    update(s => {
      if (s.phase === 'scanning-categories') { addLog(s, `${msg}: ${s.categories[s.catIndex]}`); s.catIndex++; }
      else if (s.phase === 'claiming' && s.queue.length) {
        const k = s.queue.shift(); s.items[k].status = 'failed'; s.processed++;
        addLog(s, `${msg}: ${s.items[k].name}`);
      }
      s.navTries = 0;
    });
  }

  function advance() {
    let s = load();
    if (s.phase === 'stopped' || !ACTIVE.includes(s.phase)) return quitWorker();
    if (s.phase === 'scanning-categories' && s.catIndex >= s.categories.length) {
      s = update(st => { st.phase = 'claiming'; buildQueue(st); });
    }
    if (s.phase === 'claiming' && !s.queue.length) {
      update(st => { st.phase = 'done'; st.finishedAt = Date.now(); st.current = null; addLog(st, 'All done!'); });
      return quitWorker();
    }
    const t = targetUrl(s);
    if (onUrl(t)) location.reload(); else location.href = t;
  }

  async function scanCategory() {
    const before = load().order.length;
    await scrollCollect(cards => update(st => mergeItems(st, cards)));
    update(st => {
      addLog(st, `"View All" page ${st.catIndex + 1}/${st.categories.length}: +${st.order.length - before} new items`);
      st.catIndex++;
    });
  }

  async function claimCurrent() {
    const s0 = load();
    const key = s0.queue[0];
    const stopped = () => load().phase === 'stopped';
    update(s => {
      s.current = key; s.items[key].status = 'claiming';
      const og = document.querySelector('meta[property="og:image"]');
      if (og && og.content && !s.items[key].img) s.items[key].img = og.content;
    });

    // 1) find the purchase button
    const t0 = Date.now();
    let btn = null;
    while (Date.now() - t0 < CFG.itemTimeout) {
      if (stopped()) return;
      btn = findButton(CFG.claimTexts);
      if (btn) break;
      if (Date.now() - t0 > CFG.ownedSkipAfter && pageOwned()) return finishItem(key, 'owned', 'Already owned');
      await sleep(300);
    }
    if (!btn) {
      const seen = buttons().map(b => (b.innerText || '').trim()).filter(Boolean).slice(0, 8).join(' / ');
      return finishItem(key, 'failed', `No purchase button [${seen}]`);
    }
    const firstText = btnText(btn);
    btn.click();
    await sleep(CFG.afterClickDelay);

    // 2) click through dialogs (lyrics warning, confirm...) and verify
    let clicks = 0, lastAction = Date.now();
    const t1 = Date.now();
    while (Date.now() - t1 < CFG.confirmTimeout) {
      if (stopped()) return;
      const dlg = openDialogs();
      const root = dlg[dlg.length - 1];
      let conf = (root && findButton(CFG.confirmTexts, root)) || findButton(['continue', 'proceed', 'confirm']);
      if (conf === btn) conf = null;
      if (conf && clicks < 6) {
        conf.click(); clicks++; lastAction = Date.now();
        await sleep(CFG.afterClickDelay);
        continue;
      }
      if (!dlg.length && pageOwned()) return finishItem(key, 'claimed', 'Claimed');
      const btnGone = !document.contains(btn) || !visible(btn) || btnText(btn) !== firstText;
      if (!dlg.length && btnGone && Date.now() - lastAction > 1500) return finishItem(key, 'claimed', 'Claimed');
      await sleep(300);
    }
    finishItem(key, 'unverified', 'Could not verify');
  }

  async function workerLoop() {
    await sleep(CFG.pageSettle);
    const s = load();
    if (!ACTIVE.includes(s.phase)) return quitWorker();
    const target = targetUrl(s);
    if (!target) return advance();
    if (!onUrl(target)) {
      if (s.navTries >= 2) { skipCurrent('Could not open page'); return advance(); }
      update(st => { st.navTries++; });
      location.href = target;
      return;
    }
    update(st => { st.navTries = 0; });
    if (s.phase === 'scanning-categories') await scanCategory();
    else await claimCurrent();
    advance();
  }

  if (IS_WORKER) {
    const b = document.createElement('div');
    b.id = 'pso-worker';
    b.textContent = '☠ Pirate Auto-Claim worker tab: keep this tab open, watch progress on the Item Shop tab';
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#ffe14d;color:#1b1240;font:700 13px system-ui;padding:8px;text-align:center';
    document.body.appendChild(b);
    workerLoop().catch(e => update(s => addLog(s, 'Worker error: ' + e.message)));
    return;
  }

  // =====================================================
  //                  DASHBOARD (Item Shop)
  // =====================================================
  const CSS = `
  #pso-launch{position:fixed;right:22px;bottom:22px;z-index:2147483645;display:flex;align-items:center;gap:8px;padding:12px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.18);
    background:linear-gradient(135deg,#6d3cff,#2a1470);color:#fff;font:800 14px system-ui,sans-serif;letter-spacing:.3px;cursor:pointer;box-shadow:0 10px 30px rgba(60,20,160,.55);
    transition:transform .25s cubic-bezier(.2,1.4,.4,1),box-shadow .25s}
  #pso-launch:hover{transform:translateY(-3px) scale(1.04);box-shadow:0 16px 40px rgba(90,40,220,.7)}
  #pso-launch .lp{width:8px;height:8px;border-radius:50%;background:#59ff9c;box-shadow:0 0 10px #59ff9c;animation:psoBlink 1.2s infinite}
  #pso-ov{position:fixed;inset:0;z-index:2147483646;display:none;align-items:center;justify-content:center;background:rgba(10,4,30,.42);
    backdrop-filter:blur(16px) saturate(1.3);-webkit-backdrop-filter:blur(16px) saturate(1.3);opacity:0;transition:opacity .35s ease;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  #pso-ov.show{opacity:1}
  #pso-card{position:relative;width:min(920px,92vw);height:min(680px,88vh);border-radius:30px;overflow:hidden;color:#fff;display:flex;flex-direction:column;
    background:linear-gradient(160deg,rgba(58,30,140,.94),rgba(20,10,52,.96) 60%);border:1px solid rgba(255,255,255,.13);
    box-shadow:0 40px 100px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.1);transform:translateY(30px) scale(.93);opacity:0;
    transition:transform .6s cubic-bezier(.2,1.3,.3,1),opacity .4s ease}
  #pso-ov.show #pso-card{transform:none;opacity:1}
  .pso-glow{position:absolute;width:520px;height:520px;border-radius:50%;top:-260px;right:-160px;background:radial-gradient(circle,rgba(140,90,255,.45),transparent 65%);pointer-events:none;animation:psoFloat 8s ease-in-out infinite}
  .pso-head{display:flex;align-items:center;justify-content:space-between;padding:22px 26px 8px;position:relative}
  .pso-brand{display:flex;gap:14px;align-items:center}
  .pso-logo{width:46px;height:46px;border-radius:14px;display:grid;place-items:center;font-size:24px;background:linear-gradient(135deg,#ffe14d,#ff9d2e);color:#2a1470;box-shadow:0 6px 20px rgba(255,200,60,.4)}
  .pso-title{font-weight:900;font-size:19px;letter-spacing:.6px;font-style:italic}
  .pso-phase{display:flex;align-items:center;gap:8px;font-size:13px;opacity:.8;margin-top:3px}
  .pso-dot{width:8px;height:8px;border-radius:50%;background:#8a86a8}
  .pso-dot.run{background:#59ff9c;box-shadow:0 0 10px #59ff9c;animation:psoBlink 1.1s infinite}
  .pso-dot.done{background:#ffe14d;box-shadow:0 0 10px #ffe14d}
  .pso-actions{display:flex;gap:10px;align-items:center}
  .pso-btn{border:0;border-radius:12px;padding:10px 18px;font:800 13px system-ui;letter-spacing:.4px;cursor:pointer;color:#fff;background:rgba(255,255,255,.1);transition:transform .2s cubic-bezier(.2,1.4,.4,1),background .2s}
  .pso-btn:hover{transform:translateY(-2px);background:rgba(255,255,255,.18)}
  .pso-btn.pri{background:linear-gradient(135deg,#ffe14d,#ffb92e);color:#2a1470;box-shadow:0 6px 18px rgba(255,200,60,.35)}
  .pso-btn.pri:hover{background:linear-gradient(135deg,#fff07a,#ffc94d)}
  .pso-icon{width:38px;height:38px;border-radius:12px;border:0;background:rgba(255,255,255,.08);color:#fff;font-size:15px;cursor:pointer;transition:background .2s,transform .2s}
  .pso-icon:hover{background:rgba(255,255,255,.18);transform:rotate(90deg)}
  .pso-hero{display:flex;gap:28px;align-items:center;padding:12px 26px 18px;position:relative}
  .pso-count{min-width:230px}
  .pso-numrow{display:flex;align-items:baseline;gap:10px}
  #pso-num{font-size:68px;font-weight:900;font-style:italic;line-height:1;background:linear-gradient(180deg,#fff,#c9b8ff);-webkit-background-clip:text;background-clip:text;color:transparent;display:inline-block}
  #pso-num.bump{animation:psoBump .5s cubic-bezier(.2,1.6,.4,1)}
  .pso-of{font-size:26px;font-weight:800;opacity:.55;font-style:italic}
  .pso-lbl{font-size:12px;font-weight:800;letter-spacing:2.5px;opacity:.6;margin-top:4px}
  .pso-right{flex:1}
  .pso-bar{height:14px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden;position:relative}
  .pso-bar i{position:absolute;inset:0 auto 0 0;width:0;border-radius:99px;background:linear-gradient(90deg,#59ff9c,#3fd6ff,#a67bff);background-size:200% 100%;
    transition:width .8s cubic-bezier(.2,1,.3,1);animation:psoShimmer 2.2s linear infinite;box-shadow:0 0 18px rgba(89,255,156,.45)}
  .pso-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  .pso-chip{padding:7px 12px;border-radius:11px;background:rgba(255,255,255,.07);font-size:12px;font-weight:700;display:flex;gap:6px;align-items:center}
  .pso-chip b{font-size:13px}
  .pso-chip .c{width:7px;height:7px;border-radius:50%}
  .pso-tabs{display:flex;gap:6px;padding:0 26px 10px}
  .pso-tabs button{border:0;background:transparent;color:#fff;opacity:.55;font:800 12px system-ui;letter-spacing:1px;padding:7px 12px;border-radius:9px;cursor:pointer;transition:opacity .2s,background .2s}
  .pso-tabs button.on{opacity:1;background:rgba(255,255,255,.1)}
  #pso-grid{flex:1;overflow:auto;padding:4px 26px 18px;display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:10px;align-content:start;scroll-behavior:smooth}
  #pso-grid::-webkit-scrollbar{width:8px}#pso-grid::-webkit-scrollbar-thumb{background:rgba(255,255,255,.15);border-radius:9px}
  #pso-grid.f-claim .s-owned,#pso-grid.f-claim .s-other{display:none}
  .pso-empty{grid-column:1/-1;text-align:center;padding:60px 0;opacity:.55;font-weight:700}
  .pso-tile{position:relative;aspect-ratio:1;border-radius:16px;overflow:hidden;background:rgba(255,255,255,.07);animation:psoIn .5s cubic-bezier(.2,1.5,.4,1) both;transition:transform .25s,box-shadow .3s}
  .pso-tile:hover{transform:translateY(-3px)}
  .pso-tile img{width:100%;height:100%;object-fit:cover;display:block;transition:filter .5s,transform .5s}
  .pso-tile .ph{position:absolute;inset:0;display:grid;place-items:center;font-weight:900;font-size:22px;opacity:.5}
  .pso-tile .nm{position:absolute;left:0;right:0;bottom:0;padding:16px 7px 6px;font-size:10px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:linear-gradient(transparent,rgba(0,0,0,.85))}
  .pso-tile.s-free img{filter:brightness(.8) saturate(.85)}
  .pso-tile.s-owned img,.pso-tile.s-other img{filter:grayscale(1) brightness(.4)}
  .pso-tile.s-claiming{animation:psoPulse 1s ease-in-out infinite;z-index:1}
  .pso-tile.s-claiming img{transform:scale(1.08);filter:none}
  .pso-tile.s-claimed img{filter:none}
  .pso-tile.s-claimed::after,.pso-tile.s-failed::after,.pso-tile.s-unverified::after{position:absolute;top:6px;right:6px;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;
    font:900 13px system-ui;color:#0c2a18;animation:psoPop .5s cubic-bezier(.2,1.8,.4,1) both}
  .pso-tile.s-claimed::after{content:'✓';background:#59ff9c;box-shadow:0 0 14px #59ff9c}
  .pso-tile.s-failed::after{content:'!';background:#ff5a7a;color:#fff}
  .pso-tile.s-unverified::after{content:'?';background:#ffb92e}
  .pso-tile.s-owned .nm::before{content:'OWNED · ';color:#59ff9c}
  .pso-foot{padding:12px 26px;border-top:1px solid rgba(255,255,255,.07);font-size:12px;opacity:.75;display:flex;gap:10px;align-items:center;min-height:20px}
  .pso-snd{margin-left:auto;flex-shrink:0;display:flex;align-items:center;gap:8px;border:0;background:rgba(255,255,255,.08);color:#fff;font:700 12px system-ui;padding:6px 10px 6px 12px;border-radius:99px;cursor:pointer;transition:background .2s}
  .pso-snd:hover{background:rgba(255,255,255,.16)}
  .pso-sw{width:30px;height:17px;border-radius:99px;background:rgba(255,255,255,.2);position:relative;transition:background .25s}
  .pso-sw::after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:#fff;transition:transform .3s cubic-bezier(.2,1.5,.4,1)}
  .pso-snd.on .pso-sw{background:#59ff9c}
  .pso-snd.on .pso-sw::after{transform:translateX(13px)}
  .pso-foot{opacity:1}.pso-foot #pso-log{opacity:.75}
  #pso-log{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:psoFade .4s ease}
  .pso-conf{position:absolute;width:9px;height:14px;border-radius:2px;top:40%;left:50%;pointer-events:none;z-index:5}
  @keyframes psoIn{from{opacity:0;transform:translateY(12px) scale(.6)}to{opacity:1;transform:none}}
  @keyframes psoPop{from{transform:scale(0) rotate(-90deg)}to{transform:scale(1) rotate(0)}}
  @keyframes psoPulse{0%,100%{box-shadow:0 0 0 2px #ffe14d,0 0 14px rgba(255,225,77,.5)}50%{box-shadow:0 0 0 3px #ffe14d,0 0 30px rgba(255,225,77,.9)}}
  @keyframes psoBump{0%{transform:scale(1)}40%{transform:scale(1.18)}100%{transform:scale(1)}}
  @keyframes psoShimmer{from{background-position:0 0}to{background-position:-200% 0}}
  @keyframes psoBlink{50%{opacity:.35}}
  @keyframes psoFloat{50%{transform:translate(-40px,30px)}}
  @keyframes psoFade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
  `;

  let ui = null, workerTab = null, actx = null;
  const tiles = new Map();
  let shownNum = 0, targetNum = 0, numRaf = 0, lastClaimed = -1;

  function ensureAudio() {
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* ignore */ }
  }
  function tone(freq, start, dur, type = 'triangle', vol = 0.2) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    o.connect(g).connect(actx.destination);
    o.start(start); o.stop(start + dur + 0.05);
  }
  function playTick() {
    if (GM_getValue('pso_finish_only', !CFG.tickSound)) return;
    ensureAudio(); if (!actx) return;
    const t = actx.currentTime + 0.01;
    tone(1318.5, t, 0.12, 'sine', 0.06); tone(1760, t + 0.05, 0.14, 'sine', 0.05);
  }
  function playDone() {
    ensureAudio(); if (!actx) return;
    const t = actx.currentTime + 0.05;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, t + i * 0.11, 0.45, 'triangle', 0.2));
    [1046.5, 1318.5, 1567.98].forEach(f => tone(f, t + 0.5, 1.6, 'sine', 0.12));
  }

  function confetti() {
    const colors = ['#ffe14d', '#59ff9c', '#3fd6ff', '#a67bff', '#ff6fb1'];
    for (let i = 0; i < 90; i++) {
      const p = document.createElement('div');
      p.className = 'pso-conf';
      p.style.background = colors[i % colors.length];
      ui.card.appendChild(p);
      const ang = Math.random() * Math.PI * 2, dist = 180 + Math.random() * 360;
      const x = Math.cos(ang) * dist, y = Math.sin(ang) * dist * 0.7 - 120;
      p.animate([
        { transform: 'translate(-50%,-50%) rotate(0) scale(1)', opacity: 1 },
        { transform: `translate(${x}px,${y}px) rotate(${Math.random() * 720}deg) scale(.9)`, opacity: 1, offset: 0.6 },
        { transform: `translate(${x * 1.1}px,${y + 260}px) rotate(${Math.random() * 1080}deg) scale(.6)`, opacity: 0 },
      ], { duration: 1600 + Math.random() * 900, easing: 'cubic-bezier(.15,.8,.3,1)' }).onfinish = () => p.remove();
    }
  }

  function buildUI() {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    const launch = document.createElement('button');
    launch.id = 'pso-launch';
    launch.innerHTML = '<span class="lp" style="display:none"></span><span class="lt">☠ Auto-Claim</span>';
    launch.onclick = openDash;
    document.body.appendChild(launch);

    const ov = document.createElement('div');
    ov.id = 'pso-ov';
    ov.innerHTML = `
      <div id="pso-card">
        <div class="pso-glow"></div>
        <div class="pso-head">
          <div class="pso-brand">
            <div class="pso-logo">☠</div>
            <div><div class="pso-title">PIRATE SHOP AUTO-CLAIM</div>
              <div class="pso-phase"><span class="pso-dot"></span><span id="pso-phase">Ready</span></div></div>
          </div>
          <div class="pso-actions">
            <button class="pso-btn pri" id="pso-start">Start</button>
            <button class="pso-btn" id="pso-stop">Stop</button>
            <button class="pso-icon" id="pso-x" title="Minimize">✕</button>
          </div>
        </div>
        <div class="pso-hero">
          <div class="pso-count">
            <div class="pso-numrow"><span id="pso-num">0</span><span class="pso-of">/ <span id="pso-total">0</span></span></div>
            <div class="pso-lbl">ITEMS CLAIMED</div>
          </div>
          <div class="pso-right">
            <div class="pso-bar"><i id="pso-fill"></i></div>
            <div class="pso-chips">
              <div class="pso-chip"><span class="c" style="background:#c9b8ff"></span>Found <b id="pc-found">0</b></div>
              <div class="pso-chip"><span class="c" style="background:#ffe14d"></span>Remaining <b id="pc-left">0</b></div>
              <div class="pso-chip"><span class="c" style="background:#59ff9c"></span>Already owned <b id="pc-owned">0</b></div>
              <div class="pso-chip"><span class="c" style="background:#ff5a7a"></span>Failed <b id="pc-fail">0</b></div>
              <div class="pso-chip"><span class="c" style="background:#3fd6ff"></span>ETA <b id="pc-eta">–</b></div>
            </div>
          </div>
        </div>
        <div class="pso-tabs"><button data-f="claim" class="on">TO CLAIM</button><button data-f="all">ALL ITEMS</button></div>
        <div id="pso-grid" class="f-claim"><div class="pso-empty">Press Start to scan the Item Shop.</div></div>
        <div class="pso-foot"><span id="pso-log">Waiting…</span>
          <button class="pso-snd" id="pso-snd" title="Mute the per-item blip and only play the finish sound">🔔 Only sound when finished <span class="pso-sw"></span></button></div>
      </div>`;
    document.body.appendChild(ov);

    const $ = id => ov.querySelector('#' + id);
    ui = {
      ov, launch, card: $('pso-card'), grid: $('pso-grid'), num: $('pso-num'), total: $('pso-total'), fill: $('pso-fill'),
      phase: $('pso-phase'), dot: ov.querySelector('.pso-dot'), log: $('pso-log'), start: $('pso-start'), stop: $('pso-stop'),
      found: $('pc-found'), left: $('pc-left'), owned: $('pc-owned'), fail: $('pc-fail'), eta: $('pc-eta'),
      empty: ov.querySelector('.pso-empty'), runId: null,
    };
    ui.start.onclick = start;
    const snd = $('pso-snd');
    const syncSnd = () => snd.classList.toggle('on', GM_getValue('pso_finish_only', !CFG.tickSound));
    snd.onclick = () => { GM_setValue('pso_finish_only', !GM_getValue('pso_finish_only', !CFG.tickSound)); syncSnd(); };
    syncSnd();
    ui.stop.onclick = stop;
    $('pso-x').onclick = closeDash;
    ov.addEventListener('click', e => { if (e.target === ov) closeDash(); });
    ov.querySelectorAll('.pso-tabs button').forEach(b => b.onclick = () => {
      ov.querySelectorAll('.pso-tabs button').forEach(x => x.classList.toggle('on', x === b));
      ui.grid.className = b.dataset.f === 'claim' ? 'f-claim' : '';
      render(load());
    });
  }

  function openDash() {
    ensureAudio();
    ui.ov.style.display = 'flex';
    requestAnimationFrame(() => requestAnimationFrame(() => ui.ov.classList.add('show')));
    ui.launch.style.display = 'none';
    render(load());
  }
  function closeDash() {
    ui.ov.classList.remove('show');
    setTimeout(() => { ui.ov.style.display = 'none'; ui.launch.style.display = isShopHome() ? '' : 'none'; }, 380);
  }

  function animateNum(n) {
    if (n === targetNum) return;
    targetNum = n;
    ui.num.classList.remove('bump'); void ui.num.offsetWidth; ui.num.classList.add('bump');
    cancelAnimationFrame(numRaf);
    const from = shownNum, t0 = performance.now(), d = 700;
    const step = now => {
      const p = Math.min(1, (now - t0) / d), e = 1 - Math.pow(1 - p, 3);
      shownNum = Math.round(from + (n - from) * e);
      ui.num.textContent = shownNum;
      if (p < 1) numRaf = requestAnimationFrame(step);
    };
    numRaf = requestAnimationFrame(step);
  }

  function fmtEta(ms) {
    if (!isFinite(ms) || ms <= 0) return '–';
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  }

  const PHASE_TEXT = {
    idle: 'Ready', scanning: 'Scanning Item Shop', 'scanning-categories': 'Scanning "View All" pages',
    claiming: 'Claiming items', done: 'All done!', stopped: 'Stopped',
  };

  function render(s) {
    if (!ui) return;
    if (ui.runId !== s.runId) {
      ui.runId = s.runId; tiles.clear();
      ui.grid.querySelectorAll('.pso-tile').forEach(t => t.remove());
      shownNum = 0; targetNum = 0; ui.num.textContent = '0'; lastClaimed = -1;
    }
    let newCount = 0;
    for (const k of s.order) {
      const it = s.items[k];
      let t = tiles.get(k);
      if (!t) {
        t = document.createElement('div');
        t.title = it.name;
        t.innerHTML = `<div class="ph">${(it.name || '?').slice(0, 1)}</div><img loading="lazy" referrerpolicy="no-referrer" alt=""><div class="nm"></div>`;
        t.querySelector('.nm').textContent = it.name;
        t.style.animationDelay = `${Math.min(newCount++, 20) * 30}ms`;
        ui.grid.appendChild(t);
        tiles.set(k, t);
      }
      const img = t.querySelector('img');
      if (it.img && img.getAttribute('src') !== it.img) { img.onload = () => { const ph = t.querySelector('.ph'); if (ph) ph.remove(); }; img.src = it.img; }
      const cls = 'pso-tile s-' + it.status;
      if (t.className !== cls) {
        t.className = cls;
        if (it.status === 'claiming') t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }

    const items = s.order.map(k => s.items[k]);
    const cnt = st => items.filter(i => i.status === st).length;
    const claimed = cnt('claimed');
    const toClaim = items.filter(i => ['free', 'claiming', 'claimed', 'failed', 'unverified'].includes(i.status)).length;
    const total = s.total || toClaim;
    ui.total.textContent = total;
    animateNum(claimed);
    if (lastClaimed >= 0 && claimed > lastClaimed) playTick();
    lastClaimed = claimed;
    ui.fill.style.width = (total ? (claimed / total) * 100 : 0) + '%';
    ui.found.textContent = items.length;
    ui.owned.textContent = cnt('owned');
    ui.fail.textContent = cnt('failed') + cnt('unverified');
    const left = s.phase === 'claiming' ? s.queue.length : cnt('free');
    ui.left.textContent = left;
    ui.eta.textContent = s.phase === 'claiming' && s.processed > 0 ? fmtEta(((Date.now() - s.claimStart) / s.processed) * left) : '–';

    const running = ACTIVE.includes(s.phase);
    ui.phase.textContent = PHASE_TEXT[s.phase] || s.phase;
    ui.dot.className = 'pso-dot' + (running ? ' run' : s.phase === 'done' ? ' done' : '');
    ui.start.style.display = running ? 'none' : '';
    ui.start.textContent = s.phase === 'idle' ? 'Start' : 'Run again';
    ui.stop.style.display = running ? '' : 'none';

    const anyVisible = [...tiles.values()].some(t => t.offsetParent !== null);
    ui.empty.style.display = anyVisible ? 'none' : '';
    ui.empty.textContent = running ? 'Looking for items…' : s.phase === 'done' ? 'Nothing left to claim 🎉' : 'Press Start to scan the Item Shop.';

    const last = s.log[s.log.length - 1] || 'Waiting…';
    if (ui.log.textContent !== last) {
      ui.log.textContent = last;
      ui.log.style.animation = 'none'; void ui.log.offsetWidth; ui.log.style.animation = '';
    }

    const lt = ui.launch.querySelector('.lt'), lp = ui.launch.querySelector('.lp');
    lp.style.display = running ? '' : 'none';
    lt.textContent = running ? `☠ ${claimed} / ${total}` : '☠ Auto-Claim';
  }

  async function start() {
    if (!isShopHome()) { location.href = '/item-shop'; return; }
    ensureAudio();
    const s = fresh();
    s.phase = 'scanning'; s.startedAt = Date.now();
    addLog(s, 'Scanning the Item Shop…');
    save(s);
    const cats = new Set();
    await scrollCollect(
      cards => update(st => mergeItems(st, cards)),
      links => links.forEach(l => { if (norm(l) !== norm(location.href)) cats.add(l); }),
    );
    if (load().phase === 'stopped') return;
    const st = update(x => {
      x.categories = [...cats]; x.catIndex = 0;
      addLog(x, `Main shop: ${x.order.length} items. ${x.categories.length} "View All" page(s) to scan next.`);
      if (x.categories.length) x.phase = 'scanning-categories';
      else { x.phase = 'claiming'; buildQueue(x); }
    });
    if (st.phase === 'claiming' && !st.queue.length) {
      update(x => { x.phase = 'done'; x.finishedAt = Date.now(); addLog(x, 'Nothing to claim, you own everything!'); });
      return;
    }
    const url = st.phase === 'scanning-categories' ? st.categories[0] : st.items[st.queue[0]].url;
    workerTab = GM_openInTab(url.split('#')[0] + '#pso-worker', { active: CFG.workerTabActive, insert: true, setParent: true });
  }

  function stop() {
    update(s => { s.phase = 'stopped'; addLog(s, 'Stopped by user.'); });
    closeWorker();
  }
  function closeWorker() {
    try { if (workerTab && !workerTab.closed) workerTab.close(); } catch { /* ignore */ }
    workerTab = null;
  }

  buildUI();
  {
    const s = load();
    if (s.phase === 'scanning') update(x => { x.phase = 'stopped'; addLog(x, 'Scan was interrupted (page reloaded).'); });
    if (isShopHome() && ACTIVE.includes(load().phase)) openDash();
    render(load());
  }

  GM_addValueChangeListener(KEY, (_n, oldV, newV) => {
    if (!newV) return;
    render(newV);
    if (newV.phase === 'done' && (!oldV || oldV.phase !== 'done')) {
      closeWorker();
      if (ui.ov.style.display !== 'flex') openDash();
      setTimeout(() => { playDone(); confetti(); }, 300);
    }
    if (newV.phase === 'stopped') closeWorker();
  });

  // SPA navigation: only show the launcher on the Item Shop home page
  setInterval(() => {
    if (ui.ov.style.display !== 'flex') ui.launch.style.display = isShopHome() ? '' : 'none';
    if (ui.ov.style.display === 'flex' && ACTIVE.includes(load().phase)) render(load()); // keeps ETA fresh
  }, 1000);
})();
