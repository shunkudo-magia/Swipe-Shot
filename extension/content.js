// Injected on demand. Draws the selection overlay, scrolls the page (or an inner
// scroll panel) frame by frame, and hides fixed/sticky bars after the first frame.
(() => {
  if (window.__swipeShotLoaded) return;
  window.__swipeShotLoaded = true;

  let host = null, root = null, progress = null;
  let target = window;
  let stopFlag = false, selecting = false, capturing = false;
  let hidden = [], hiddenSet = new WeakSet();
  let savedBehavior = [];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif}
    .ov{position:fixed;inset:0;cursor:crosshair;pointer-events:auto;background:rgba(10,20,15,.38)}
    .ov.drag{background:transparent}
    .box{position:fixed;border:2px solid #4cc28f;box-shadow:0 0 0 200vmax rgba(10,20,15,.45);pointer-events:none}
    .box span{position:absolute;right:0;bottom:-26px;background:#1f7a55;color:#fff;font-size:12px;padding:2px 8px;border-radius:6px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .tip{position:fixed;left:50%;top:18px;transform:translateX(-50%);background:#101a15;color:#eaf3ee;border-radius:14px;padding:10px 16px;font-size:13px;line-height:1.55;max-width:min(560px,calc(100vw - 32px));box-shadow:0 8px 30px rgba(0,0,0,.35);pointer-events:none;text-align:center}
    .tip b{color:#7fe0b4}
    .tip small{display:block;color:#9fb3a8;font-size:11.5px;margin-top:2px}
    .pill{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;background:#101a15;color:#eaf3ee;border-radius:999px;padding:8px 8px 8px 16px;font-size:13px;box-shadow:0 8px 30px rgba(0,0,0,.35);pointer-events:auto}
    .pill i{width:9px;height:9px;border-radius:50%;background:#ff7a5c;animation:b 1s infinite alternate}
    .pill button{all:unset;cursor:pointer;background:#4cc28f;color:#06140d;font-weight:700;border-radius:999px;padding:6px 14px;font-size:12.5px}
    .pill button:focus-visible{outline:2px solid #fff;outline-offset:2px}
    .pill small{color:#9fb3a8}
    .toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#101a15;color:#eaf3ee;border-radius:12px;padding:10px 16px;font-size:13px;max-width:min(560px,calc(100vw - 32px));box-shadow:0 8px 30px rgba(0,0,0,.35)}
    .toast.err{border:1px solid #ff7a5c}
    @keyframes b{to{opacity:.3}}
    @media (prefers-reduced-motion:reduce){.pill i{animation:none}}
  `;

  function mount() {
    if (host) return;
    host = document.createElement('swipe-shot-ui');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block';
    root = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = CSS;
    root.appendChild(st);
    document.documentElement.appendChild(host);
  }
  function unmount() {
    if (host) host.remove();
    host = root = progress = null;
  }
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  /* ---------- selection ---------- */
  function select(mode) {
    mount();
    stopFlag = false; selecting = true;
    const ov = el('div', 'ov');
    const box = el('div', 'box'); box.hidden = true;
    const size = el('span'); box.appendChild(size);
    const tip = el('div', 'tip');
    const head = el('b', null, mode === 'scroll' ? 'スクロール撮影' : '範囲撮影');
    tip.append(head, document.createTextNode(mode === 'scroll'
      ? '：撮りたい列をドラッグ。選んだ幅のまま、下へ自動スクロールしながら撮ります'
      : '：撮りたい範囲をドラッグ'));
    tip.appendChild(el('small', null, 'クリックだけならその枠全体 ・ Esc でキャンセル'));
    ov.append(box, tip);
    root.appendChild(ov);

    let sx = 0, sy = 0, dragging = false;
    const rectOf = (e) => {
      const x = Math.min(sx, e.clientX), y = Math.min(sy, e.clientY);
      return { x, y, w: Math.abs(e.clientX - sx), h: Math.abs(e.clientY - sy) };
    };
    const draw = (r) => {
      Object.assign(box.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
      size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
    };
    ov.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true; sx = e.clientX; sy = e.clientY;
      ov.setPointerCapture(e.pointerId);
      ov.classList.add('drag'); box.hidden = false; tip.hidden = true;
      draw(rectOf(e));
    });
    ov.addEventListener('pointermove', (e) => { if (dragging) draw(rectOf(e)); });
    ov.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      const r = rectOf(e);
      const sel = (r.w < 8 || r.h < 8) ? { point: { x: e.clientX, y: e.clientY } } : { rect: r };
      ov.remove(); selecting = false;
      chrome.runtime.sendMessage({ t: 'selected', mode, sel });
    });
    ov._cancel = () => { ov.remove(); selecting = false; unmount(); };
    select.current = ov;
  }

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (selecting && select.current) { e.preventDefault(); e.stopPropagation(); select.current._cancel(); }
    else if (capturing) { e.preventDefault(); e.stopPropagation(); stopFlag = true; }
  }, true);

  /* ---------- scroll target ---------- */
  function findTarget(x, y) {
    let node = document.elementsFromPoint(x, y).find((n) => n !== host);
    while (node && node !== document.body && node !== document.documentElement) {
      const cs = getComputedStyle(node);
      if (/(auto|scroll|overlay)/.test(cs.overflowY) && node.scrollHeight > node.clientHeight + 4) return node;
      node = node.parentElement;
    }
    return window;
  }
  function getBand() {
    const de = document.documentElement;
    if (target === window) return { top: 0, left: 0, bottom: de.clientHeight, right: de.clientWidth };
    const r = target.getBoundingClientRect();
    const top = r.top + target.clientTop, left = r.left + target.clientLeft;
    return {
      top: Math.max(0, top), left: Math.max(0, left),
      bottom: Math.min(de.clientHeight, top + target.clientHeight),
      right: Math.min(de.clientWidth, left + target.clientWidth),
    };
  }
  const getScroll = () => (target === window ? window.scrollY : target.scrollTop);
  const setScroll = (v) => (target === window ? window : target).scrollTo({ top: v, behavior: 'instant' });

  function hideFixedEls() {
    const ancestors = new Set();
    if (target !== window) for (let n = target; n; n = n.parentElement) ancestors.add(n);
    const area = window.innerWidth * window.innerHeight;
    const all = document.body ? document.body.getElementsByTagName('*') : [];
    for (const n of all) {
      if (hiddenSet.has(n) || ancestors.has(n)) continue;
      const pos = getComputedStyle(n).position;
      if (pos !== 'fixed' && pos !== 'sticky') continue;
      const r = n.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.width * r.height > area * 0.6) continue; // skip app shells
      hidden.push([n, n.style.getPropertyValue('visibility'), n.style.getPropertyPriority('visibility')]);
      hiddenSet.add(n);
      n.style.setProperty('visibility', 'hidden', 'important');
    }
  }
  function restore() {
    for (const [n, v, p] of hidden) { if (v) n.style.setProperty('visibility', v, p); else n.style.removeProperty('visibility'); }
    hidden = []; hiddenSet = new WeakSet();
    for (const [n, v] of savedBehavior) n.style.scrollBehavior = v;
    savedBehavior = [];
  }

  function showProgress() {
    mount();
    progress = el('div', 'pill');
    const label = el('span', null, '撮影中 · 1コマ');
    const btn = el('button', null, 'ここで止める');
    btn.addEventListener('click', () => { stopFlag = true; btn.textContent = '止めています…'; });
    progress.append(el('i'), label, el('small', null, 'Esc でも止まります'), btn);
    progress._label = label;
    root.appendChild(progress);
  }
  function toast(text, isErr, ms) {
    mount();
    const t = el('div', 'toast' + (isErr ? ' err' : ''), text);
    root.appendChild(t);
    setTimeout(() => { t.remove(); if (!capturing && !selecting && root && !root.querySelector('.toast')) unmount(); }, ms);
  }

  /* ---------- message handlers ---------- */
  const handlers = {
    select({ mode }) { select(mode); return { ok: true }; },

    async init({ sel, fromTop, multi }) {
      capturing = true; stopFlag = false;
      const pt = sel && (sel.rect ? { x: sel.rect.x + sel.rect.w / 2, y: sel.rect.y + sel.rect.h / 2 } : sel.point);
      if (host) host.style.visibility = 'hidden';
      target = pt ? findTarget(pt.x, pt.y) : window;
      const scroller = target === window ? document.documentElement : target;
      savedBehavior.push([scroller, scroller.style.scrollBehavior]);
      scroller.style.scrollBehavior = 'auto';
      if (fromTop) { setScroll(0); await sleep(600); }
      const band = getBand();
      let out = { ...band };
      if (sel && sel.rect) {
        const r = sel.rect;
        out = { left: Math.max(band.left, r.x), top: Math.max(band.top, r.y), right: Math.min(band.right, r.x + r.w), bottom: Math.min(band.bottom, r.y + r.h) };
        if (out.right - out.left < 4 || out.bottom - out.top < 4) out = { ...band };
      }
      if (host) host.style.visibility = '';
      if (multi) showProgress();
      return { sel: out, band };
    },

    async prep({ hideFixed }) {
      if (host) host.style.visibility = 'hidden';
      if (hideFixed) hideFixedEls();
      await raf2(); await sleep(60);
      return { scroll: getScroll(), band: getBand(), vw: window.innerWidth };
    },

    shown({ n }) {
      if (host) host.style.visibility = '';
      if (progress) progress._label.textContent = `撮影中 · ${n}コマ`;
      return { stop: stopFlag };
    },

    async advance() {
      const before = getScroll();
      const b = getBand();
      setScroll(before + (b.bottom - b.top));
      await sleep(450); await raf2();
      return { moved: getScroll() > before + 1 };
    },

    cleanup({ error, done }) {
      restore();
      capturing = false; target = window;
      if (progress) { progress.remove(); progress = null; }
      if (host) host.style.visibility = '';
      if (error) toast(error, true, 5000);
      else if (done) toast('撮影できました。編集タブを開きます', false, 1600);
      else unmount();
      return { ok: true };
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    const h = handlers[msg && msg.t];
    if (!h) return false;
    Promise.resolve().then(() => h(msg)).then(reply, (e) => reply({ error: String(e && e.message || e) }));
    return true;
  });
})();
