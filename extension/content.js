// Injected on demand. Draws the selection overlay, scrolls the page (or an inner
// scroll panel) frame by frame, and hides fixed/sticky bars after the first frame.
(() => {
  // After the extension is reloaded, a script left over from the old version is orphaned
  // (its chrome.runtime is gone). Only skip injection when the existing copy still works.
  const alive = () => { try { return !!chrome.runtime.id; } catch (_) { return false; } };
  if (window.__swipeShotLoaded && window.__swipeShotLoaded()) return;
  window.__swipeShotLoaded = alive;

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
    .pill button.ghost{background:transparent;color:#eaf3ee;box-shadow:inset 0 0 0 1px #3d4f46}
    .blocker{position:fixed;inset:0;pointer-events:auto;background:transparent}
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
    const TIPS = {
      pano: ['横スワイプ撮影', '：横に並んだ画像の枠をドラッグで囲む。そのあと自分で横に送って「ここまで」で完成'],
      scroll: ['スクロール撮影', '：撮りたい列をドラッグ。選んだ幅のまま、下へ自動スクロールしながら撮ります'],
      region: ['範囲撮影', '：撮りたい範囲をドラッグ'],
    };
    const [title, body] = TIPS[mode] || TIPS.region;
    tip.append(el('b', null, title), document.createTextNode(body));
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
      if (mode === 'pano') startPano(sel);
      else chrome.runtime.sendMessage({ t: 'selected', mode, sel });
    });
    ov._cancel = () => { ov.remove(); selecting = false; unmount(); };
    select.current = ov;
  }

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pano) { e.preventDefault(); e.stopPropagation(); finishPano(); return; }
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

  /* ---------- horizontal swipe capture (panorama) ----------
     The viewer swipes the strip themselves; each time it settles we grab one frame,
     recording the strip's scrollLeft so the editor can lay frames side by side. */
  let pano = null;
  function findHTarget(x, y) {
    let node = document.elementsFromPoint(x, y).find((n) => n !== host);
    while (node && node !== document.body && node !== document.documentElement) {
      const ox = getComputedStyle(node).overflowX;
      if ((ox === 'auto' || ox === 'scroll' || ox === 'hidden') && node.scrollWidth > node.clientWidth + 8) return node;
      node = node.parentElement;
    }
    const de = document.documentElement;
    return de.scrollWidth > de.clientWidth + 8 ? window : null;
  }
  const hBox = (t) => {
    if (t === window) return { left: 0, top: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    const r = t.getBoundingClientRect();
    return { left: r.left + t.clientLeft, top: r.top + t.clientTop, width: t.clientWidth, height: t.clientHeight };
  };
  const hScroll = (t) => (t === window ? window.scrollX : t.scrollLeft);

  async function startPano(sel) {
    const pt = sel.rect ? { x: sel.rect.x + sel.rect.w / 2, y: sel.rect.y + sel.rect.h / 2 } : sel.point;
    const t = findHTarget(pt.x, pt.y);
    if (!t) { toast('横にスライドする枠が見つかりませんでした。横に並んだ画像の上で範囲を選んでください', true, 5000); return; }
    const box = hBox(t);
    const r = sel.rect || { x: box.left, y: box.top, w: box.width, h: box.height };
    const l = Math.max(r.x, box.left), rt = Math.min(r.x + r.w, box.left + box.width);
    const tp = Math.max(r.y, 0), bt = Math.min(r.y + r.h, window.innerHeight);
    if (rt - l < 20 || bt - tp < 20) { toast('選んだ範囲が小さすぎます。もう一度選んでください', true, 3500); return; }
    const selRel = { l: l - box.left, t: tp - box.top, w: rt - l, h: bt - tp };
    let res;
    try { res = await chrome.runtime.sendMessage({ t: 'panoBegin', selRel }); } catch (e) { res = { error: String(e.message || e) }; }
    if (!res || res.error) { toast('始められませんでした：' + ((res && res.error) || ''), true, 5000); return; }
    pano = { jobId: res.id, target: t, n: 0, lastX: null, busy: false, again: false, timer: 0 };
    capturing = true;
    (t === window ? window : t).addEventListener('scroll', onPanoScroll, { passive: true });
    showPanoPill();
    await panoGrab();
  }
  function showPanoPill() {
    mount();
    progress = el('div', 'pill');
    const label = el('span', null, '横スワイプ撮影中 · 0コマ');
    const cancel = el('button', 'ghost', 'やめる');
    const done = el('button', null, 'ここまで');
    cancel.addEventListener('click', cancelPano);
    done.addEventListener('click', finishPano);
    progress.append(el('i'), label, el('small', null, '画像を横に送ってください'), cancel, done);
    progress._label = label;
    root.appendChild(progress);
  }
  function onPanoScroll() {
    if (!pano) return;
    clearTimeout(pano.timer);
    pano.timer = setTimeout(panoGrab, 300); // wait for the swipe/snap to settle
  }
  async function panoGrab() {
    const p = pano;
    if (!p) return;
    if (p.busy) { p.again = true; return; }
    if (p.lastX != null && Math.abs(hScroll(p.target) - p.lastX) < 3) return;
    p.busy = true;
    const xo = document.querySelector('swipe-shot-x');
    if (progress) progress.style.visibility = 'hidden';
    if (xo) xo.style.visibility = 'hidden';
    // A transparent cover takes the hover away so the site's on-hover arrows fade out.
    const blocker = el('div', 'blocker');
    root.appendChild(blocker);
    await raf2(); await sleep(160);
    const box = hBox(p.target), x = hScroll(p.target);
    let res;
    try {
      res = await chrome.runtime.sendMessage({ t: 'panoGrab', jobId: p.jobId, frame: { scroll: x, boxLeft: box.left, boxTop: box.top, vw: window.innerWidth } });
    } catch (e) { res = { error: String(e.message || e) }; }
    blocker.remove();
    if (xo) xo.style.visibility = '';
    if (progress) progress.style.visibility = '';
    p.busy = false;
    if (!res || res.error) {
      if (pano === p) endPano();
      toast('撮影できませんでした：' + ((res && res.error) || ''), true, 5000);
      return;
    }
    p.lastX = x; p.n = res.n;
    if (progress && pano === p) progress._label.textContent = `横スワイプ撮影中 · ${p.n}コマ`;
    if (p.again && pano === p) { p.again = false; panoGrab(); }
  }
  function endPano() {
    const p = pano;
    if (!p) return;
    pano = null; capturing = false;
    clearTimeout(p.timer);
    (p.target === window ? window : p.target).removeEventListener('scroll', onPanoScroll);
    if (progress) { progress.remove(); progress = null; }
  }
  async function finishPano() {
    const p = pano;
    if (!p || p.finishing) return;
    p.finishing = true;
    clearTimeout(p.timer);
    while (p.busy) await sleep(50);
    if (pano === p && (p.lastX == null || Math.abs(hScroll(p.target) - p.lastX) >= 3)) await panoGrab();
    if (pano !== p) return; // a failed grab already ended it
    endPano();
    toast('つなげています… 編集タブを開きます', false, 1600);
    let res;
    try { res = await chrome.runtime.sendMessage({ t: 'panoDone', jobId: p.jobId }); } catch (e) { res = { error: String(e.message || e) }; }
    if (res && res.error) toast(res.error, true, 5000);
  }
  function cancelPano() {
    const p = pano;
    if (!p) return;
    endPano();
    chrome.runtime.sendMessage({ t: 'panoCancel', jobId: p.jobId });
    toast('横スワイプ撮影をやめました', false, 1800);
  }

  /* ---------- message handlers ---------- */
  const handlers = {
    select({ mode }) {
      if (pano) { toast('横スワイプ撮影中です。「ここまで」か「やめる」を押してください', true, 3000); return { ok: true }; }
      select(mode); return { ok: true };
    },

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
