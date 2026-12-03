/*
 * Pinrise — Google Maps Business Inspector (content script).
 *
 * Reads ONLY the DOM of the Google Maps tab the user is already looking at, when a single
 * place panel is open, and shows a small profile-completeness card inside that panel.
 * No network requests, no storage, no messaging, no data leaves the page.
 * Every lookup is wrapped so that a Maps markup change simply hides the card (fail silently).
 */
(() => {
  'use strict';
  if (window.__pinriseInspector) return;
  window.__pinriseInspector = true;

  const HOST_ID = 'pinrise-inspector-host';
  const SITE = 'https://pinrise.me';
  const UTM_SOURCE = 'chrome-extension'; // rewritten per store by tools/build.mjs
  const SITE_LANGS = ['es', 'de', 'it', 'pl', 'uk', 'ru']; // en lives at the root

  /* ---------------- i18n ---------------- */
  const t = (key, subs) => {
    try {
      return chrome.i18n.getMessage(key, subs) || key;
    } catch {
      return key; // extension context invalidated (after update/reload) — never throw
    }
  };
  const uiLang = () => {
    try {
      return (chrome.i18n.getUILanguage() || 'en').slice(0, 2).toLowerCase();
    } catch {
      return 'en';
    }
  };

  /* ---------------- small DOM helpers ---------------- */
  const $ = (sel, root = document) => {
    try {
      return root.querySelector(sel);
    } catch {
      return null;
    }
  };
  const $$ = (sel, root = document) => {
    try {
      return Array.from(root.querySelectorAll(sel));
    } catch {
      return [];
    }
  };
  /** first match from a list of selectors (most specific first, generic fallbacks last) */
  const pick = (root, sels) => {
    for (const s of sels) {
      const el = $(s, root);
      if (el) return el;
    }
    return null;
  };
  const text = (el) => (el && (el.textContent || '').replace(/\s+/g, ' ').trim()) || '';
  /** "1,234" / "1.234" / "1 234" / "1,2 K" → number */
  const toInt = (s) => {
    if (!s) return null;
    const m = String(s).match(/(\d[\d\s.,  ]*)\s*([kKкКтТ](?:ys|ис|\.)?)?/);
    if (!m) return null;
    let raw = m[1].replace(/[\s  ]/g, '');
    if (m[2]) {
      const n = parseFloat(raw.replace(',', '.'));
      return Number.isFinite(n) ? Math.round(n * 1000) : null;
    }
    raw = raw.replace(/[.,]/g, '');
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : null;
  };

  /* ---------------- reading the place panel ---------------- */
  const isPlaceUrl = () => /\/maps\/place\//.test(location.pathname) || /[?&]cid=/.test(location.search);

  /** The open place panel: role="main" whose aria-label equals the H1 business name. */
  function findPanel() {
    const mains = $$('div[role="main"][aria-label]');
    // a search-results list is also role=main; the place panel is the one that contains an H1
    for (let i = mains.length - 1; i >= 0; i--) {
      const m = mains[i];
      if (m.offsetParent === null && !m.getClientRects().length) continue; // hidden
      if ($('h1', m)) return m;
    }
    return null;
  }

  function readPlace(panel) {
    const h1 = pick(panel, ['h1.DUwDvf', 'h1[class]', 'h1']);
    const name = text(h1) || (panel.getAttribute('aria-label') || '').trim();
    if (!name) return null;

    // --- rating + review count. Classic block: div.F7nice → "4.6 (1,234)" ---
    let rating = null;
    let reviews = null;
    const ratingBox = pick(panel, ['div.F7nice', 'div.fontBodyMedium.dmRWX']);
    if (ratingBox) {
      const tx = text(ratingBox);
      const r = tx.match(/(\d)[.,](\d)/);
      if (r) rating = parseFloat(`${r[1]}.${r[2]}`);
      const c = tx.match(/\(([^)]+)\)/);
      if (c) reviews = toInt(c[1]);
    }
    // fallback via aria-labels: "4.6 stars" / "4,6 estrellas" (role=img) and "1,234 reviews"
    if (rating === null) {
      const img = $$('[role="img"][aria-label]', panel).find((e) => !e.closest('[data-review-id]') && /^\s*\d[.,]\d\s/.test(e.getAttribute('aria-label')));
      if (img) rating = parseFloat(img.getAttribute('aria-label').trim().replace(',', '.'));
    }
    if (reviews === null) {
      const rv = $$('[aria-label]', panel).find((e) => !e.closest('[data-review-id]') &&
        /^\s*[\d\s.,  ]+\s+(reviews?|reseñas?|rezension|bewertung|recension|opini|recenz|відгук|отзыв|avis|avalia)/i.test(e.getAttribute('aria-label')),
      );
      if (rv) reviews = toInt(rv.getAttribute('aria-label'));
    }
    if (rating !== null && !(rating >= 1 && rating <= 5)) rating = null;

    // --- primary category: the link-styled button right under the name ---
    const catEl = pick(panel, ['button.DkEaL', 'button[jsaction*="category"]', 'span.DkEaL']);
    const category = text(catEl) || null;

    // --- info rows: Maps tags them with stable data-item-id values ---
    const website = !!pick(panel, ['a[data-item-id="authority"]', 'a[data-tooltip][aria-label^="Website"]', 'a[aria-label*="ebsite" i]']);
    const phone = !!pick(panel, ['[data-item-id^="phone:"]', 'button[data-tooltip*="phone" i]', 'button[aria-label^="Phone" i]']);
    const address = !!pick(panel, ['[data-item-id="address"]', 'button[data-tooltip*="address" i]']);
    const hours = !!pick(panel, [
      '[data-item-id="oh"]',
      'div.t39EBf',
      'table.eK4R0e',
      '[jsaction*="openhours"]',
      '[jsaction*="open_hours"]',
      '[aria-label*="hours" i][role="button"]',
    ]);
    // "Own this business?" / claim link exists only for unclaimed profiles
    const unclaimed = !!pick(panel, ['a[data-item-id="merchant"]', '[data-item-id="merchant"]', 'a[href*="/local/business/setup"]', 'a[href*="business.google.com/create"]']);

    // --- photos: a count is only sometimes visible ("1,234 photos" on the photos button/tab) ---
    let photos = null;
    const photoRe = /(\d[\d\s.,  ]*[kKкК]?)\s*(photos?|fotos?|foto|fotografie|zdj|фото|світлин|images?)/i;
    for (const el of $$('button[aria-label], [role="tab"][aria-label], [role="img"][aria-label]', panel).slice(0, 300)) {
      if (el.closest('[data-review-id]')) continue; // reviewer stats ("12 reviews · 40 photos") are not the business
      const s = el.getAttribute('aria-label') || '';
      if (s.length > 60) continue;
      const m = s.match(photoRe);
      if (m) {
        photos = toInt(m[1]);
        break;
      }
    }

    return { name, rating, reviews, category, website, phone, address, hours, unclaimed, photos };
  }

  /* ---------------- scoring ---------------- */
  // weights sum to 100; unknown photo count is left out of the maximum instead of counted as 0
  function score(p) {
    let got = 0;
    let max = 0;
    const add = (w, pts) => {
      max += w;
      got += pts;
    };
    add(10, p.category ? 10 : 0);
    add(15, p.website ? 15 : 0);
    add(15, p.phone ? 15 : 0);
    add(15, p.hours ? 15 : 0);
    add(5, p.address ? 5 : 0);
    add(5, p.unclaimed ? 0 : 5);
    add(10, p.rating === null ? 0 : p.rating >= 4.5 ? 10 : p.rating >= 4.2 ? 7 : p.rating >= 4 ? 4 : 1);
    const rv = p.reviews || 0;
    add(15, rv >= 150 ? 15 : rv >= 50 ? 11 : rv >= 20 ? 7 : rv >= 5 ? 3 : 0);
    if (p.photos !== null) add(10, p.photos >= 50 ? 10 : p.photos >= 20 ? 7 : p.photos >= 8 ? 4 : 1);
    return Math.round((got / max) * 100);
  }

  function tips(p) {
    const out = [];
    if (p.unclaimed) out.push(t('tipClaim'));
    if (!p.category) out.push(t('tipCategory'));
    if (!p.website) out.push(t('tipWebsite'));
    if (!p.phone) out.push(t('tipPhone'));
    if (!p.hours) out.push(t('tipHours'));
    if ((p.reviews || 0) < 50) out.push(t('tipReviewsFew'));
    else if (p.rating !== null && p.rating < 4.3) out.push(t('tipRating'));
    if (p.photos !== null && p.photos < 20) out.push(t('tipPhotos'));
    if (!p.address) out.push(t('tipAddress'));
    if (out.length < 3) out.push(t('tipPosts'));
    if (out.length < 3) out.push(t('tipReplies'));
    return out.slice(0, 5);
  }

  function auditUrl(name) {
    const lang = uiLang();
    const base = SITE + (SITE_LANGS.includes(lang) ? `/${lang}/` : '/');
    const u = new URL(base);
    u.searchParams.set('q', name);
    u.searchParams.set('utm_source', UTM_SOURCE);
    u.searchParams.set('utm_medium', 'extension');
    u.searchParams.set('utm_campaign', 'maps-inspector');
    return u.toString();
  }

  /* ---------------- card UI (closed Shadow DOM, scoped styles) ---------------- */
  const CSS = `
:host{all:initial;display:block;margin:8px 16px 12px;contain:content}
*{box-sizing:border-box}
.card{font:13px/1.4 "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f;background:#fff;border:1px solid #e3e3e3;border-radius:14px;overflow:hidden;
  opacity:0;transform:translateY(6px);transition:opacity .35s ease,transform .35s cubic-bezier(.2,.8,.2,1)}
.card.in{opacity:1;transform:none}
.head{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:0;background:none;cursor:pointer;text-align:left;font:inherit;color:inherit}
.head:focus-visible{outline:2px solid #1a73e8;outline-offset:-2px;border-radius:14px}
.logo{width:22px;height:22px;flex:none;border-radius:6px}
.ttl{flex:1;min-width:0}
.ttl b{display:block;font-size:13px;font-weight:600}
.ttl small{display:block;color:#5f6368;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.score{flex:none;min-width:44px;text-align:center;font-weight:700;font-size:15px;padding:3px 8px;border-radius:999px;color:#fff}
.s-good{background:#188038}.s-ok{background:#e37400}.s-low{background:#c5221f}
.chev{flex:none;width:16px;height:16px;transition:transform .25s ease;color:#5f6368}
.open .chev{transform:rotate(180deg)}
.bar{height:4px;margin:0 12px;background:#eee;border-radius:4px;overflow:hidden}
.bar i{display:block;height:100%;width:100%;transform-origin:left;transform:scaleX(0);transition:transform .8s cubic-bezier(.2,.8,.2,1) .1s;border-radius:4px}
.in .bar i{transform:scaleX(var(--v))}
.body{display:none;padding:10px 12px 12px}
.open .body{display:block}
.open .body>*{animation:rise .3s ease both}
@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 10px}
dt{color:#5f6368}
dd{margin:0;text-align:right;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ok{color:#188038}.no{color:#c5221f}.na{color:#80868b;font-weight:400}
h4{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5f6368;font-weight:600}
ul{margin:0 0 12px;padding:0;list-style:none}
li{position:relative;padding:0 0 5px 16px}
li::before{content:"";position:absolute;left:3px;top:7px;width:6px;height:6px;border-radius:50%;background:#1a73e8}
.cta{display:block;text-align:center;text-decoration:none;font-weight:600;color:#fff;background:#1a73e8;border-radius:999px;padding:9px 12px;transition:transform .15s ease,opacity .15s ease}
.cta:hover{opacity:.92}.cta:active{transform:scale(.98)}
.note{margin:6px 0 0;color:#80868b;font-size:11px;text-align:center}
@media (prefers-reduced-motion:reduce){.card,.bar i,.chev,.cta{transition:none}.open .body>*{animation:none}}
`;

  /* DOM builders — no innerHTML anywhere: every value from the page goes in as a text node */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : String(k));
    return el;
  };
  const s = (tag, attrs, ...kids) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    for (const k of kids) el.append(k);
    return el;
  };
  /** Pinrise mark (same drawing as pinrise.me/favicon.svg), inline so no web_accessible_resources are needed */
  const logo = () =>
    s('svg', { class: 'logo', viewBox: '0 0 64 64', width: 22, height: 22, 'aria-hidden': 'true' },
      s('rect', { width: 64, height: 64, rx: 16, fill: '#16110e' }),
      s('g', { transform: 'translate(4.5 3) scale(.86)', fill: 'none', stroke: '#e84c1c', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
        s('path', { d: 'M38.5 11.8A17 17 0 0 0 13.2 31.9C15.5 41.5 24.7 51.3 30 57.5c5.3-6.2 14.5-16 16.8-25.6' }),
        s('path', { d: 'M18.5 36.5 25.5 29.5l6 4.5L48.5 17' }),
        s('path', { d: 'M55.5 10 46 11.4l8.1 8.1z', fill: '#e84c1c', 'stroke-width': 2 }),
      ),
    );
  const fmt = (n) => {
    try {
      return new Intl.NumberFormat(uiLang()).format(n);
    } catch {
      return String(n);
    }
  };

  let state = { sig: '', open: false };

  function render(host, p) {
    const sc = score(p);
    const cls = sc >= 75 ? 's-good' : sc >= 50 ? 's-ok' : 's-low';
    const label = sc >= 75 ? t('scoreGood') : sc >= 50 ? t('scoreOk') : t('scoreLow');
    const span = (c, txt) => h('span', { class: c }, txt);
    const yn = (v) => (v ? span('ok', t('present')) : span('no', t('missing')));
    const na = () => span('na', t('notVisible'));
    const ratingVal = p.rating !== null ? `${p.rating.toFixed(1).replace('.', fmt(1.5).charAt(1))} ★` : span('na', t('noRating'));
    const color = sc >= 75 ? '#188038' : sc >= 50 ? '#e37400' : '#c5221f';
    const row = (label, value, title) => [h('dt', null, label), h('dd', title ? { title } : null, value)];

    const head = h('button', { class: 'head', type: 'button', 'aria-expanded': String(state.open) },
      logo(),
      h('span', { class: 'ttl' }, h('b', null, t('cardTitle')), h('small', null, `${label} · ${t('scoreLabel')}`)),
      h('span', { class: `score ${cls}`, title: t('scoreLabel') }, String(sc)),
      s('svg', { class: 'chev', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { fill: 'currentColor', d: 'M7 10l5 5 5-5z' })),
    );
    const fill = h('i');
    fill.style.setProperty('--v', String(sc / 100));
    fill.style.background = color;
    const card = h('section', { class: `card${state.open ? ' open' : ''}`, 'aria-label': t('cardAria') },
      head,
      h('div', { class: 'bar', 'aria-hidden': 'true' }, fill),
      h('div', { class: 'body' },
        h('dl', null,
          row(t('rating'), ratingVal),
          row(t('reviews'), p.reviews !== null ? fmt(p.reviews) : p.rating === null ? '0' : na()),
          row(t('category'), p.category ? p.category : span('no', t('missing')), p.category || null),
          row(t('website'), yn(p.website)),
          row(t('phone'), yn(p.phone)),
          row(t('hours'), yn(p.hours)),
          row(t('photos'), p.photos !== null ? fmt(p.photos) : na()),
          row(t('claimed'), p.unclaimed ? span('no', t('claimedNo')) : span('ok', t('claimedYes'))),
        ),
        h('h4', null, t('tipsTitle')),
        h('ul', null, tips(p).map((x) => h('li', null, x))),
        h('a', { class: 'cta', href: auditUrl(p.name), target: '_blank', rel: 'noopener' }, t('ctaAudit')),
        h('p', { class: 'note' }, t('cardNote')),
      ),
    );

    const root = host.shadowRoot || host.__pinriseRoot;
    root.replaceChildren(h('style', null, CSS), card);

    head.addEventListener('click', (e) => {
      e.stopPropagation();
      state.open = !state.open;
      card.classList.toggle('open', state.open);
      head.setAttribute('aria-expanded', String(state.open));
    });
    // keep Maps' own keyboard shortcuts / pane handlers from reacting to clicks inside the card
    card.addEventListener('keydown', (e) => e.stopPropagation());
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('in')));
  }

  /** Where to put the card: right after the header block (name/rating/category), inside the panel. */
  function findAnchor(panel) {
    const h1 = $('h1', panel);
    if (!h1) return null;
    // climb from the H1 until the parent also contains the info rows / action buttons
    let node = h1;
    while (node.parentElement && node.parentElement !== panel) {
      const parent = node.parentElement;
      if ($('[data-item-id], [role="tablist"], button[data-value]', parent) && !$('[data-item-id], [role="tablist"], button[data-value]', node)) return node;
      node = parent;
    }
    return node !== h1 ? node : null;
  }

  function removeCard() {
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
    state.sig = '';
  }

  function update() {
    try {
      if (!isPlaceUrl()) return removeCard();
      const panel = findPanel();
      if (!panel) return removeCard();
      const p = readPlace(panel);
      if (!p) return removeCard();

      const sig = JSON.stringify(p);
      let host = document.getElementById(HOST_ID);
      const anchor = findAnchor(panel);
      if (!anchor) return removeCard();

      const placed = host && host.isConnected && host.previousElementSibling === anchor;
      if (placed && sig === state.sig) return; // nothing changed — avoid re-render loops

      if (state.sig && JSON.parse(state.sig).name !== p.name) state.open = false; // new place → collapsed
      if (!host) {
        host = document.createElement('div');
        host.id = HOST_ID;
        host.__pinriseRoot = host.attachShadow({ mode: 'closed' });
      }
      if (!placed) anchor.insertAdjacentElement('afterend', host);
      state.sig = sig;
      render(host, p);
    } catch {
      /* fail silently: Maps markup changed */
    }
  }

  /* ---------------- SPA awareness: debounced MutationObserver + URL polling fallback ---------------- */
  let timer = 0;
  // throttle rather than a resetting debounce: Maps mutates the DOM almost constantly while the
  // map moves, so a pure debounce could starve. Runs at most once per 450 ms.
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      update();
    }, 450);
  };
  let lastHref = location.href;
  const obs = new MutationObserver((muts) => {
    // ignore mutations caused by our own card
    for (const m of muts) {
      const tgt = m.target;
      if (tgt && tgt.id === HOST_ID) continue;
      schedule();
      return;
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      schedule();
    }
  }, 1000);
  schedule();
})();
