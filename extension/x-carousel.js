// Makes X's multi-image carousels usable on desktop: mouse drag, sideways
// trackpad swipes, and hover arrow buttons with a counter.
// It does not depend on X's class names: inside each <article> it looks for the
// nearest ancestor of the media that overflows horizontally and holds 2+ items.
(() => {
  // After the extension is reloaded, a script left over from the old version is orphaned
  // (its chrome.runtime is gone). Only skip injection when the existing copy still works.
  const alive = () => { try { return !!chrome.runtime.id; } catch (_) { return false; } };
  if (window.__ssXCarousel && window.__ssXCarousel()) return;
  window.__ssXCarousel = alive;

  const MEDIA = '[data-testid="tweetPhoto"], img[src*="twimg.com/media"], video';
  let enabled = true;
  const seen = new WeakSet();
  let count = 0;

  /* ---------- settings ---------- */
  try {
    chrome.storage.sync.get({ xCarousel: true }, (v) => { enabled = v.xCarousel !== false; if (enabled) schedule(); });
    chrome.storage.onChanged.addListener((ch) => {
      if (!ch.xCarousel) return;
      enabled = ch.xCarousel.newValue !== false;
      if (enabled) schedule(); else overlay.hide(true);
    });
  } catch (_) { /* storage unavailable: stay enabled */ }

  /* ---------- discovery ---------- */
  const overflowsX = (el) => {
    const ox = getComputedStyle(el).overflowX;
    return (ox === 'auto' || ox === 'scroll' || ox === 'hidden') && el.scrollWidth > el.clientWidth + 8;
  };
  function scan() {
    if (!enabled) return;
    for (const art of document.querySelectorAll('article')) {
      const first = art.querySelector(MEDIA);
      if (!first) continue;
      let n = first.parentElement, depth = 0;
      while (n && n !== art && depth < 14) {
        if (seen.has(n)) break;
        if (overflowsX(n) && stops(n).length >= 2) { enhance(n); break; }
        n = n.parentElement; depth++;
      }
    }
  }
  let timer = 0;
  function schedule() { clearTimeout(timer); timer = setTimeout(scan, 350); }
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('resize', schedule);

  /* ---------- geometry ---------- */
  // Scroll positions where each media item starts, relative to the first one.
  function stops(sc) {
    const r = sc.getBoundingClientRect();
    const lefts = [];
    for (const m of sc.querySelectorAll(MEDIA)) {
      const mr = m.getBoundingClientRect();
      if (mr.width < 40 || mr.height < 40) continue;
      const x = Math.round(mr.left - r.left + sc.scrollLeft);
      if (!lefts.some((l) => Math.abs(l - x) < 6)) lefts.push(x);
    }
    lefts.sort((a, b) => a - b);
    if (!lefts.length) return [];
    const max = sc.scrollWidth - sc.clientWidth;
    const out = [];
    for (const l of lefts) {
      const p = Math.max(0, Math.min(max, l - lefts[0]));
      if (!out.some((q) => Math.abs(q - p) < 6)) out.push(p);
    }
    return out;
  }
  function nearest(list, x) {
    let bi = 0;
    list.forEach((p, i) => { if (Math.abs(p - x) < Math.abs(list[bi] - x)) bi = i; });
    return bi;
  }
  function snapTo(sc, dir, from) {
    const list = stops(sc);
    if (!list.length) return;
    const base = from == null ? sc.scrollLeft : from;
    let target;
    if (dir > 0) target = list.find((p) => p > base + 4);
    else if (dir < 0) target = [...list].reverse().find((p) => p < base - 4);
    if (target == null) target = list[nearest(list, sc.scrollLeft)];
    sc.scrollTo({ left: target, behavior: 'smooth' });
  }
  const freeze = (sc, on) => {
    sc.style.scrollSnapType = on ? 'none' : '';
    sc.style.scrollBehavior = on ? 'auto' : '';
  };

  /* ---------- behaviour per carousel ---------- */
  function enhance(sc) {
    seen.add(sc);
    count++;
    console.info(`[Swipe Shot] X carousel enhanced (${count})`);
    let drag = null, suppressClick = false, wheelTimer = 0, wheel = null;

    sc.addEventListener('pointerdown', (e) => {
      if (!enabled || e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, id: e.pointerId, active: false };
    }, true);
    sc.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.active) {
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
        drag.active = true;
        try { sc.setPointerCapture(drag.id); } catch (_) {}
        freeze(sc, true);
      }
      sc.scrollLeft = drag.left - dx;
      e.preventDefault();
    }, true);
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.active) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 400);
      freeze(sc, false);
      const dx = e.clientX - d.x;
      snapTo(sc, Math.abs(dx) > 40 ? (dx < 0 ? 1 : -1) : 0, Math.abs(dx) > 40 ? d.left : null);
    };
    sc.addEventListener('pointerup', end, true);
    sc.addEventListener('pointercancel', end, true);
    // A drag must not open the photo viewer, and images must not start a native drag.
    sc.addEventListener('click', (e) => {
      if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
    }, true);
    sc.addEventListener('dragstart', (e) => { if (enabled) e.preventDefault(); }, true);

    // Sideways trackpad swipe (or Shift+wheel). Vertical wheel keeps scrolling the timeline.
    sc.addEventListener('wheel', (e) => {
      if (!enabled) return;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (Math.abs(dx) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
      e.preventDefault(); e.stopPropagation();
      if (!wheel) wheel = { from: sc.scrollLeft, sum: 0 };
      freeze(sc, true);
      sc.scrollLeft += dx;
      wheel.sum += dx;
      clearTimeout(wheelTimer);
      // When the swipe ends, move one item in the swipe direction (or settle back if it was tiny).
      wheelTimer = setTimeout(() => {
        const w = wheel; wheel = null;
        freeze(sc, false);
        snapTo(sc, Math.abs(w.sum) > 30 ? Math.sign(w.sum) : 0, Math.abs(w.sum) > 30 ? w.from : null);
      }, 160);
    }, { capture: true, passive: false });

    sc.addEventListener('pointerenter', () => { if (enabled) overlay.show(sc); });
    sc.addEventListener('pointerleave', () => overlay.hide(false));
    sc.addEventListener('scroll', () => overlay.update(), { passive: true });
  }

  /* ---------- hover arrows (kept outside X's DOM tree) ---------- */
  const overlay = (() => {
    let host, prev, next, label, current = null, hideTimer = 0, raf = 0;
    function build() {
      host = document.createElement('swipe-shot-x');
      host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;display:block';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>
        button{all:unset;position:fixed;width:34px;height:34px;border-radius:50%;background:rgba(15,20,25,.78);color:#fff;
          display:grid;place-items:center;font:600 20px/1 system-ui,sans-serif;cursor:pointer;pointer-events:auto;
          box-shadow:0 2px 10px rgba(0,0,0,.3);transition:opacity .15s}
        button:hover{background:rgba(15,20,25,.92)}
        button:focus-visible{outline:2px solid #fff;outline-offset:2px}
        button[disabled]{opacity:0;pointer-events:none}
        span{position:fixed;padding:2px 9px;border-radius:999px;background:rgba(15,20,25,.72);color:#fff;
          font:600 12px/1.6 system-ui,sans-serif;font-variant-numeric:tabular-nums;pointer-events:none}
      </style><button part="p" aria-label="前の画像">‹</button><button part="n" aria-label="次の画像">›</button><span></span>`;
      [prev, next] = root.querySelectorAll('button');
      label = root.querySelector('span');
      for (const b of [prev, next]) {
        b.addEventListener('pointerenter', () => clearTimeout(hideTimer));
        b.addEventListener('pointerleave', () => hide(false));
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (current) snapTo(current, b === next ? 1 : -1); });
      }
      document.documentElement.appendChild(host);
    }
    function show(sc) {
      if (!host) build();
      clearTimeout(hideTimer);
      current = sc;
      host.style.display = 'block';
      loop();
    }
    function hide(now) {
      clearTimeout(hideTimer);
      const go = () => { current = null; if (host) host.style.display = 'none'; cancelAnimationFrame(raf); };
      if (now) go(); else hideTimer = setTimeout(go, 220);
    }
    function update() {
      if (!current || !host) return;
      if (!current.isConnected) { hide(true); return; }
      const r = current.getBoundingClientRect();
      const list = stops(current);
      const i = nearest(list.length ? list : [0], current.scrollLeft);
      const cy = r.top + r.height / 2 - 17;
      Object.assign(prev.style, { left: r.left + 10 + 'px', top: cy + 'px' });
      Object.assign(next.style, { left: r.right - 44 + 'px', top: cy + 'px' });
      prev.disabled = current.scrollLeft <= 2;
      next.disabled = current.scrollLeft >= current.scrollWidth - current.clientWidth - 2;
      label.textContent = `${i + 1} / ${Math.max(1, list.length)}`;
      Object.assign(label.style, { left: r.left + 10 + 'px', top: Math.max(r.top, 0) + 10 + 'px' });
    }
    function loop() { cancelAnimationFrame(raf); const tick = () => { update(); if (current) raf = requestAnimationFrame(tick); }; tick(); }
    return { show, hide, update };
  })();
})();
