(() => {
const $ = s => document.querySelector(s);
const MAXP = 40, PER_POST = 20;
const DEF = {mode:'v', ratio:'4:5', count:0, overlap:40, pad:0, bg:'#ffffff', pageNo:true, hint:true, outW:1440};
const PAD_BY_MODE = {v:0, h:0, fit:48};
let state = {...DEF};
try { Object.assign(state, JSON.parse(localStorage.getItem('swipeshot') || '{}')); } catch(e) {}
const savePrefs = () => { try { localStorage.setItem('swipeshot', JSON.stringify(state)); } catch(e) {} };

let sources = [];   // {id,name,img,w,h,url,sample}
let outputs = [];   // {blob,url}
let layout = null;
let captured = null;   // stitched capture blob
let gen = 0, seq = 0;

/* ---------- helpers ---------- */
const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); };
const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const loadImg = (blob) => new Promise((res, rej) => { const url = URL.createObjectURL(blob); const im = new Image(); im.onload = () => res({im, url}); im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); }; im.src = url; });
const toBlob = (c) => new Promise(r => c.toBlob(r, 'image/png'));
const tok = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function rr(x, X, Y, w, h, r){ x.beginPath(); if (x.roundRect) x.roundRect(X, Y, w, h, r); else x.rect(X, Y, w, h); }

/* ---------- sources ---------- */
async function addBlobs(blobs){
  const imgs = blobs.filter(b => b && b.type && b.type.startsWith('image/'));
  if (!imgs.length) { toast('画像が見つかりませんでした'); return; }
  if (sources.some(s => s.sample)) { sources.filter(s => s.sample).forEach(s => URL.revokeObjectURL(s.url)); sources = sources.filter(s => !s.sample); }
  for (const b of imgs) {
    try {
      const {im, url} = await loadImg(b);
      seq++;
      const nm = (b.name && !/^image\.(png|jpe?g)$/i.test(b.name)) ? b.name : `スクショ ${seq}`;
      sources.push({id: seq, name: nm, img: im, w: im.naturalWidth, h: im.naturalHeight, url, sample: false});
    } catch(e) { toast('読み込めない画像がありました'); }
  }
  renderSources(); schedule();
}
function renderSources(){
  const ul = $('#sources'); ul.textContent = '';
  sources.forEach((s, i) => {
    const li = document.createElement('li'); li.className = 'src';
    const im = document.createElement('img'); im.src = s.url; im.alt = '';
    const nm = document.createElement('div'); nm.className = 'nm';
    const t = document.createElement('div'); t.textContent = s.name;
    if (s.sample) { const tg = document.createElement('span'); tg.className = 'tag'; tg.textContent = 'サンプル'; t.appendChild(tg); }
    const sm = document.createElement('small'); sm.textContent = `${s.w} × ${s.h}px`;
    nm.append(t, sm);
    const ops = document.createElement('div'); ops.className = 'ops';
    const mk = (label, txt, dis, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon'; b.textContent = txt; b.setAttribute('aria-label', label); b.disabled = dis; b.onclick = fn; return b; };
    ops.append(
      mk('上へ', '↑', i === 0, () => { [sources[i-1], sources[i]] = [sources[i], sources[i-1]]; renderSources(); schedule(); }),
      mk('下へ', '↓', i === sources.length - 1, () => { [sources[i+1], sources[i]] = [sources[i], sources[i+1]]; renderSources(); schedule(); }),
      mk('削除', '×', false, () => { URL.revokeObjectURL(s.url); sources.splice(i, 1); renderSources(); schedule(); })
    );
    li.append(im, nm, ops); ul.appendChild(li);
  });
  $('#sampleNote').hidden = !sources.some(s => s.sample);
  $('#srcHint').textContent = state.mode === 'fit' ? '1枚の素材が1枚の画像になります。順番は↑↓で入れ替え。'
    : state.mode === 'h' ? '複数枚入れると左から順に横につなげてから切り分けます。'
    : '複数枚入れると上から順に縦につなげてから切り分けます。';
}

/* ---------- compose ---------- */
function compose(){
  const W = +state.outW; const [ra, rb] = state.ratio.split(':').map(Number);
  const H = Math.round(W * rb / ra); const k = W / 1080;
  const pad = Math.round(state.pad * k); const iw = W - 2 * pad, ih = H - 2 * pad;
  const out = [];
  const page = () => { const c = newCanvas(W, H); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = state.bg; x.fillRect(0, 0, W, H); out.push(c); return x; };
  if (!sources.length) return {out, lay: null, W, H};

  if (state.mode === 'fit') {
    for (const s of sources) {
      const x = page(); const sc = Math.min(iw / s.w, ih / s.h);
      const dw = s.w * sc, dh = s.h * sc, dx = (W - dw) / 2, dy = (H - dh) / 2;
      if (pad > 0) {
        const r = Math.min(dw, dh) * 0.025;
        x.save(); x.shadowColor = 'rgba(0,0,0,.22)'; x.shadowBlur = pad * 0.5; x.shadowOffsetY = pad * 0.12;
        rr(x, dx, dy, dw, dh, r); x.fillStyle = '#fff'; x.fill(); x.restore();
        x.save(); rr(x, dx, dy, dw, dh, r); x.clip(); x.drawImage(s.img, dx, dy, dw, dh); x.restore();
      } else x.drawImage(s.img, dx, dy, dw, dh);
    }
    overlay(out, W);
    return {out, lay: {mode: 'fit'}, W, H};
  }

  const vert = state.mode === 'v';
  const along = vert ? ih : iw;          // page length along the cut axis
  const across = vert ? iw : ih;         // strip thickness limit
  const unit = sources.reduce((a, s) => a + (vert ? s.h / s.w : s.w / s.h), 0);
  const ov = vert ? Math.min(Math.round(state.overlap * k), Math.floor(along * 0.45)) : 0;
  const need = n => n * (along - ov) + ov;
  let thick, n;
  if (+state.count > 0) { n = +state.count; thick = Math.min(across, need(n) / unit); }
  else { thick = across; n = Math.max(1, Math.ceil((thick * unit - ov) / (along - ov) - 1e-6)); }
  if (n > MAXP) { n = MAXP; thick = Math.min(across, need(n) / unit); }
  const len = thick * unit; const off = pad + (across - thick) / 2;
  let p0 = 0;
  const segs = sources.map(s => { const sc = vert ? thick / s.w : thick / s.h; const l = (vert ? s.h : s.w) * sc; const g = {s, a0: p0, a1: p0 + l, sc}; p0 += l; return g; });
  for (let p = 0; p < n; p++) {
    const x = page(); const q0 = p * (along - ov), q1 = q0 + along;
    for (const g of segs) {
      const a = Math.max(q0, g.a0), b = Math.min(q1, g.a1); if (b <= a) continue;
      if (vert) x.drawImage(g.s.img, 0, (a - g.a0) / g.sc, g.s.w, (b - a) / g.sc, off, pad + (a - q0), thick, b - a);
      else      x.drawImage(g.s.img, (a - g.a0) / g.sc, 0, (b - a) / g.sc, g.s.h, pad + (a - q0), off, b - a, thick);
    }
  }
  overlay(out, W);
  return {out, lay: {mode: state.mode, segs, thick, len, n, along, ov}, W, H};
}
function overlay(out, W){
  const n = out.length; if (n < 2 || (!state.pageNo && !state.hint)) return;
  out.forEach((c, i) => {
    const more = state.hint && i < n - 1;
    const txt = (state.pageNo ? `${i + 1}/${n}` : '') + (more ? (state.pageNo ? '  →' : '→') : '');
    if (!txt) return;
    const x = c.getContext('2d'); const fs = Math.round(W * 0.03); const m = Math.round(W * 0.028);
    x.font = `700 ${fs}px "Space Grotesk","IBM Plex Sans JP",system-ui,sans-serif`;
    const tw = x.measureText(txt).width; const ph = fs * 1.7, pw = tw + fs * 1.3;
    const X = c.width - m - pw, Y = c.height - m - ph;
    x.fillStyle = 'rgba(0,0,0,.58)'; rr(x, X, Y, pw, ph, ph / 2); x.fill();
    x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(txt, X + fs * 0.65, Y + ph / 2 + 1);
  });
}

/* ---------- render ---------- */
let timer;
function schedule(){ clearTimeout(timer); timer = setTimeout(render, 90); }
async function render(){
  const my = ++gen;
  const {out, lay, W, H} = compose();
  const blobs = await Promise.all(out.map(toBlob));
  if (my !== gen) return;
  outputs.forEach(o => URL.revokeObjectURL(o.url));
  outputs = blobs.map(b => ({blob: b, url: URL.createObjectURL(b)}));
  layout = lay;
  document.documentElement.style.setProperty('--ar', state.ratio.replace(':', '/'));
  $('#meta').textContent = outputs.length ? `${outputs.length}枚 · ${W}×${H}px` : '素材がありません';
  renderTrack(); renderOuts(); drawMap();
  const w = $('#warn');
  if (outputs.length > PER_POST) { w.hidden = false; w.textContent = `${outputs.length}枚になりました。Xの1ポストに付けられるのは${PER_POST}枚までなので、${PER_POST + 1}枚目以降は返信でつなげる想定でグループ分けしています。枚数を減らすと1ポストに収まります。`; }
  else w.hidden = true;
}
function renderTrack(){
  const tr = $('#track'); tr.textContent = '';
  outputs.forEach((o, i) => {
    const d = document.createElement('div'); d.className = 'card';
    const im = document.createElement('img'); im.src = o.url; im.alt = `画像 ${i + 1}`;
    d.appendChild(im);
    if (outputs.length > PER_POST && i % PER_POST === 0) { const g = document.createElement('span'); g.className = 'grp'; g.textContent = `ポスト${i / PER_POST + 1}`; d.appendChild(g); }
    tr.appendChild(d);
  });
  tr.scrollLeft = 0; updateDots();
}
function curIndex(){ const tr = $('#track'); const c = tr.children[0]; if (!c) return 0; const step = c.getBoundingClientRect().width + 8; return Math.round(tr.scrollLeft / step); }
function updateDots(){
  const d = $('#dots'); d.textContent = ''; const ci = curIndex();
  outputs.forEach((_, i) => { const e = document.createElement('i'); if (i === ci) e.className = 'on'; d.appendChild(e); });
}
function goTo(i){ const tr = $('#track'); i = Math.max(0, Math.min(outputs.length - 1, i)); tr.children[i]?.scrollIntoView({block: 'nearest', inline: 'start'}); }
function go(dir){ goTo(curIndex() + dir); }
$('#track').addEventListener('scroll', () => { cancelAnimationFrame(updateDots.r); updateDots.r = requestAnimationFrame(updateDots); }, {passive: true});
$('#prev').onclick = () => go(-1); $('#next').onclick = () => go(1);
/* Mouse support: click-drag swipes like a phone, and a vertical wheel pages sideways. */
(() => {
  const tr = $('#track'); let drag = null, wheelLock = 0;
  const step = () => { const c = tr.children[0]; return c ? c.getBoundingClientRect().width + 8 : 1; };
  tr.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    e.preventDefault();
    drag = {x: e.clientX, left: tr.scrollLeft, start: curIndex()};
    tr.setPointerCapture(e.pointerId); tr.classList.add('dragging');
  });
  tr.addEventListener('pointermove', e => { if (drag) tr.scrollLeft = drag.left - (e.clientX - drag.x); });
  const end = e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, from = drag.start; drag = null;
    tr.classList.remove('dragging');
    const s = step(), pos = tr.scrollLeft / s;
    goTo(Math.abs(dx) > 40 ? (dx < 0 ? Math.max(from + 1, Math.ceil(pos - 0.2)) : Math.min(from - 1, Math.floor(pos + 0.2))) : Math.round(pos));
  };
  tr.addEventListener('pointerup', end); tr.addEventListener('pointercancel', end);
  tr.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;           // trackpad sideways swipe scrolls natively
    const max = tr.scrollWidth - tr.clientWidth; if (max <= 0) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    if ((dir < 0 && tr.scrollLeft <= 1) || (dir > 0 && tr.scrollLeft >= max - 1)) return; // let the page scroll at the ends
    e.preventDefault();
    const now = Date.now(); if (now - wheelLock < 350) return; wheelLock = now;
    go(dir);
  }, {passive: false});
})();
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 'ArrowLeft') { go(-1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { go(1); e.preventDefault(); }
});

function renderOuts(){
  const box = $('#outs'); box.textContent = '';
  outputs.forEach((o, i) => {
    if (outputs.length > PER_POST && i % PER_POST === 0) { const h = document.createElement('h3'); h.textContent = `ポスト${i / PER_POST + 1}`; box.appendChild(h); }
    const d = document.createElement('div'); d.className = 'out';
    const im = document.createElement('img'); im.src = o.url; im.alt = `書き出し ${i + 1}`; im.draggable = true;
    const bar = document.createElement('div'); bar.className = 'bar';
    const b = document.createElement('b'); b.textContent = `${i + 1} / ${outputs.length}`;
    const btns = document.createElement('div');
    const cp = document.createElement('button'); cp.type = 'button'; cp.className = 'btn small'; cp.textContent = 'コピー';
    cp.onclick = () => copyImg(o.blob);
    const sv = document.createElement('button'); sv.type = 'button'; sv.className = 'btn small save-only'; sv.textContent = '保存';
    sv.onclick = () => saveFile(`swipe-${String(i + 1).padStart(2, '0')}.png`, o.blob);
    btns.append(cp, sv); bar.append(b, btns); d.append(im, bar); box.appendChild(d);
  });
  $('#saveAll').disabled = !outputs.length;
}

/* ---------- cut map ---------- */
function drawMap(){
  const panel = $('#mapPanel'); const c = $('#map');
  if (!layout || layout.mode === 'fit') { panel.hidden = true; return; }
  panel.hidden = false; $('#legOv').hidden = !(layout.mode === 'v' && layout.ov > 0);
  const wrap = $('#mapwrap'); const dpr = window.devicePixelRatio || 1; const L = layout;
  let cw, ch, m;
  if (L.mode === 'v') { cw = Math.max(120, wrap.clientWidth - 2); m = cw / L.thick; ch = L.len * m; if (ch > 6000) { m = 6000 / L.len; ch = 6000; cw = L.thick * m; } }
  else { ch = 150; m = ch / L.thick; cw = L.len * m; if (cw > 6000) { m = 6000 / L.len; cw = 6000; ch = L.thick * m; } }
  c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); c.style.width = cw + 'px'; c.style.height = ch + 'px';
  const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.imageSmoothingQuality = 'high';
  for (const g of L.segs) {
    if (L.mode === 'v') x.drawImage(g.s.img, 0, g.a0 * m, cw, (g.a1 - g.a0) * m);
    else x.drawImage(g.s.img, g.a0 * m, 0, (g.a1 - g.a0) * m, ch);
  }
  const cut = tok('--cut') || '#e0563b';
  for (let p = 0; p < L.n; p++) {
    const q0 = p * (L.along - L.ov), q1 = q0 + L.along;
    if (p < L.n - 1 && L.ov > 0) {
      x.globalAlpha = .28; x.fillStyle = cut;
      const o0 = (p + 1) * (L.along - L.ov) * m, o1 = q1 * m;
      if (L.mode === 'v') x.fillRect(0, o0, cw, o1 - o0); else x.fillRect(o0, 0, o1 - o0, ch);
      x.globalAlpha = 1;
    }
    if (p < L.n - 1) {
      x.strokeStyle = cut; x.lineWidth = 2; x.setLineDash([6, 4]); x.beginPath();
      if (L.mode === 'v') { x.moveTo(0, q1 * m); x.lineTo(cw, q1 * m); } else { x.moveTo(q1 * m, 0); x.lineTo(q1 * m, ch); }
      x.stroke(); x.setLineDash([]);
    }
    const lx = L.mode === 'v' ? 6 : q0 * m + 6, ly = L.mode === 'v' ? q0 * m + 6 : 6;
    x.font = '700 12px "Space Grotesk",system-ui,sans-serif'; const t = String(p + 1); const tw = x.measureText(t).width + 12;
    x.fillStyle = cut; rr(x, lx, ly, Math.max(20, tw), 20, 6); x.fill();
    x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(t, lx + Math.max(20, tw) / 2, ly + 10.5); x.textAlign = 'left';
  }
}
new ResizeObserver(() => { cancelAnimationFrame(drawMap.r); drawMap.r = requestAnimationFrame(drawMap); }).observe($('#mapwrap'));

/* ---------- export ---------- */
async function copyImg(blob){
  try {
    if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error('no');
    await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
    toast('コピーしました。Xの投稿画面で ⌘V');
  } catch(e) { toast('ここではコピーできませんでした。画像を右クリック（長押し）で保存してください'); }
}
const stamp = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; })();
async function saveFile(name, blob, quiet){
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({url, filename: `SwipeShot/${stamp}/${name}`, conflictAction: 'uniquify', saveAs: false});
    if (!quiet) toast(`ダウンロード/SwipeShot/${stamp} に保存しました`);
    return true;
  } catch(e) { toast('保存できませんでした：' + (e && e.message || e)); return false; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
$('#saveAll').onclick = async () => {
  if (!outputs.length) return;
  const list = outputs.slice();
  for (let i = 0; i < list.length; i++) { if (!await saveFile(`swipe-${String(i + 1).padStart(2, '0')}.png`, list[i].blob, true)) return; }
  toast(`${list.length}枚を ダウンロード/SwipeShot/${stamp} に保存しました`);
};
$('#saveSrc').onclick = () => { if (captured) saveFile('original.png', captured); };

/* ---------- input ---------- */
$('#pick').onclick = () => $('#file').click();
$('#file').onchange = e => { addBlobs([...e.target.files]); e.target.value = ''; };
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file').map(it => it.getAsFile());
  if (files.length) { e.preventDefault(); addBlobs(files); }
});
const drop = $('#drop'); let dragDepth = 0;
const isFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', e => { if (!isFiles(e)) return; dragDepth++; drop.classList.add('over'); });
document.addEventListener('dragleave', e => { if (!isFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) drop.classList.remove('over'); });
document.addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); });
document.addEventListener('drop', e => { if (!isFiles(e)) return; e.preventDefault(); dragDepth = 0; drop.classList.remove('over'); addBlobs([...e.dataTransfer.files]); });

/* ---------- settings ---------- */
function syncUI(){
  document.querySelectorAll('input[name=mode]').forEach(r => r.checked = r.value === state.mode);
  document.querySelectorAll('input[name=ratio]').forEach(r => r.checked = r.value === state.ratio);
  document.querySelectorAll('input[name=bgp]').forEach(r => r.checked = r.value === state.bg);
  $('#count').value = String(state.count); $('#overlap').value = state.overlap; $('#pad').value = state.pad;
  $('#bg').value = state.bg; $('#pageNo').checked = state.pageNo; $('#hint').checked = state.hint; $('#outW').value = String(state.outW);
  $('#overlapOut').textContent = state.overlap + 'px'; $('#padOut').textContent = state.pad + 'px';
  $('#overlapField').hidden = state.mode !== 'v'; $('#countField').hidden = state.mode === 'fit';
}
const set = (patch) => { Object.assign(state, patch); savePrefs(); syncUI(); schedule(); };
document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = () => { set({mode: r.value, pad: PAD_BY_MODE[r.value]}); renderSources(); });
document.querySelectorAll('input[name=ratio]').forEach(r => r.onchange = () => set({ratio: r.value}));
document.querySelectorAll('input[name=bgp]').forEach(r => r.onchange = () => set({bg: r.value}));
$('#count').onchange = e => set({count: +e.target.value});
$('#overlap').oninput = e => set({overlap: +e.target.value});
$('#pad').oninput = e => set({pad: +e.target.value});
$('#bg').oninput = e => set({bg: e.target.value});
$('#pageNo').onchange = e => set({pageNo: e.target.checked});
$('#hint').onchange = e => set({hint: e.target.checked});
$('#outW').onchange = e => set({outW: +e.target.value});

/* ---------- sample: a long chat screenshot drawn on canvas ---------- */
async function makeSample(){
  const W = 1170, F = '"IBM Plex Sans JP","Hiragino Sans","Noto Sans JP",system-ui,sans-serif';
  const msgs = [
    ['l','週末の展示、ブースの配置図できた？','10:02'],
    ['r','できた！入口側にアクスタ、奥にガチャを置く案でいく','10:04'],
    ['l','いいね。奥まで歩いてもらえる導線は強い','10:05'],
    ['r','試作品の写真も撮ったから、あとでまとめて送るね','10:07'],
    ['l','了解。告知はいつ出す？','10:11'],
    ['r','水曜の夜にしよう。画像は横スワイプで4枚つなげる形で','10:12'],
    ['l','最近よく見るやつだ。最後まで読ませやすいよね','10:13'],
    ['r','1枚目でつかんで、2〜3枚目で中身、4枚目で日時と場所','10:15'],
    ['l','最後のページに地図も入れたい','10:16'],
    ['r','入れよう。QRコードも付ける？','10:18'],
    ['l','付けよう。価格表は別画像で用意する','10:19'],
    ['r','OK、じゃあ火曜までに素材そろえるね','10:22'],
    ['l','ありがとう！当日よろしく','10:23'],
    ['r','こちらこそ。楽しみ！','10:24'],
  ];
  const fs = 40, lh = 60, padB = 30, maxW = Math.round(W * 0.64), gap = 34, top = 190;
  const meas = newCanvas(10, 10).getContext('2d'); meas.font = `${fs}px ${F}`;
  const wrap = (t) => { const lines = []; let cur = ''; for (const ch of t) { if (meas.measureText(cur + ch).width > maxW - padB * 2) { lines.push(cur); cur = ch; } else cur += ch; } if (cur) lines.push(cur); return lines; };
  const laid = msgs.map(([side, t, tm]) => { const lines = wrap(t); const w = Math.max(...lines.map(l => meas.measureText(l).width)) + padB * 2; return {side, lines, tm, w, h: lines.length * lh + padB * 1.4}; });
  const H = top + laid.reduce((a, b) => a + b.h + gap, 0) + 80;
  const c = newCanvas(W, H); const x = c.getContext('2d');
  x.fillStyle = '#eef2f0'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, 150); x.fillStyle = '#d9e0dc'; x.fillRect(0, 150, W, 2);
  x.fillStyle = '#17201b'; x.font = `700 44px ${F}`; x.textBaseline = 'middle'; x.fillText('展示チーム', 150, 64);
  x.fillStyle = '#6b7a72'; x.font = `30px ${F}`; x.fillText('メンバー 3人', 150, 110);
  x.fillStyle = '#9bb8a9'; x.beginPath(); x.arc(84, 78, 44, 0, Math.PI * 2); x.fill();
  let y = top;
  for (const m of laid) {
    const left = m.side === 'l'; const bx = left ? 128 : W - 40 - m.w;
    if (left) { x.fillStyle = '#c9a98a'; x.beginPath(); x.arc(74, y + 36, 34, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = left ? '#ffffff' : '#2f7d5b'; rr(x, bx, y, m.w, m.h, 34); x.fill();
    x.fillStyle = left ? '#17201b' : '#ffffff'; x.font = `${fs}px ${F}`; x.textBaseline = 'top';
    m.lines.forEach((l, i) => x.fillText(l, bx + padB, y + padB * 0.75 + i * lh + 8));
    x.fillStyle = '#8a978f'; x.font = `26px ${F}`; x.textBaseline = 'bottom';
    const tw = x.measureText(m.tm).width; x.fillText(m.tm, left ? bx + m.w + 14 : bx - 14 - tw, y + m.h);
    y += m.h + gap;
  }
  const blob = await toBlob(c); const {im, url} = await loadImg(blob);
  return {id: 0, name: 'チャットのスクショ', img: im, w: W, h: H, url, sample: true};
}

/* ---------- stitch captured frames ---------- */
// Horizontal swipe capture: lay each frame's selection side by side at its scroll position.
async function stitchPano(job, bms){
  const r = job.selRel;
  const fs = job.frames.map((f, i) => ({...f, bm: bms[i]})).sort((a, b) => a.scroll - b.scroll);
  const minS = fs[0].scroll, maxS = fs[fs.length - 1].scroll;
  const wCss = maxS - minS + r.w, hCss = r.h;
  let k = fs[0].bm.width / fs[0].vw;
  const LIMIT = 32000;
  if (wCss * k > LIMIT) k = LIMIT / wCss;
  const c = newCanvas(Math.max(1, Math.round(wCss * k)), Math.max(1, Math.round(hCss * k)));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
  let gaps = 0;
  fs.forEach((f, i) => {
    if (i && f.scroll - fs[i - 1].scroll > r.w + 1) gaps++;
    const s = f.bm.width / f.vw;
    x.drawImage(f.bm, (f.boxLeft + r.l) * s, (f.boxTop + r.t) * s, r.w * s, r.h * s,
      Math.round((f.scroll - minS) * k), 0, Math.round(r.w * k), c.height);
  });
  return {c, gaps};
}

async function stitch(job){
  const bms = await Promise.all(job.frames.map(f => createImageBitmap(f.blob)));
  if (job.mode === 'pano') {
    const {c, gaps} = await stitchPano(job, bms);
    bms.forEach(b => b.close && b.close());
    const blob = await toBlob(c); const {im, url} = await loadImg(blob);
    return {blob, gaps, src: {id: ++seq, name: job.title || 'パノラマ', img: im, w: c.width, h: c.height, url, sample: false}};
  }
  const f0 = job.frames[0], last = job.frames[job.frames.length - 1], sel = job.sel;
  const bandH = f => f.band.bottom - f.band.top;
  const start = f0.scroll + (sel.top - f0.band.top);
  const end = job.multi ? last.scroll + bandH(last) : f0.scroll + (sel.bottom - f0.band.top);
  const wCss = sel.right - sel.left, hCss = Math.max(1, end - start);
  let k = bms[0].width / f0.vw;
  const LIMIT = 32000;
  if (hCss * k > LIMIT) k = LIMIT / hCss;
  const c = newCanvas(Math.max(1, Math.round(wCss * k)), Math.max(1, Math.round(hCss * k)));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  let done = start;
  job.frames.forEach((f, i) => {
    const bm = bms[i], s = bm.width / f.vw;
    const a = Math.max(done, f.scroll, start), b = Math.min(f.scroll + bandH(f), end);
    if (b <= a) return;
    const vy = f.band.top + (a - f.scroll);
    const dy = Math.round((a - start) * k), dh = Math.round((b - start) * k) - dy;
    x.drawImage(bm, Math.round(sel.left * s), Math.round(vy * s), Math.round(wCss * s), Math.round((b - a) * s), 0, dy, c.width, dh);
    done = b;
  });
  bms.forEach(b => b.close && b.close());
  const blob = await toBlob(c); const {im, url} = await loadImg(blob);
  return {blob, src: {id: ++seq, name: job.title || '撮影した画像', img: im, w: c.width, h: c.height, url, sample: false}};
}

/* ---------- boot ---------- */
syncUI();
(async () => {
  const id = new URLSearchParams(location.search).get('job');
  if (id) {
    try {
      const job = await SSDB.get(id);
      if (!job) throw new Error('missing');
      const {blob, src, gaps} = await stitch(job);
      const isPano = job.mode === 'pano';
      captured = blob; $('#saveSrc').hidden = false;
      sources.push(src);
      const mode = isPano ? 'h' : src.h / src.w > 1.6 ? 'v' : 'fit';
      Object.assign(state, {mode, pad: PAD_BY_MODE[mode]}); syncUI();
      const info = $('#capInfo'); info.hidden = false;
      info.textContent = `撮影元：${job.title || job.url}（${job.frames.length}コマを${isPano ? '横に' : ''}つなげて ${src.w}×${src.h}px）`;
      if (isPano) {
        $('#saveSrc').hidden = true;
        $('#panoPanel').hidden = false;
        $('#panoImg').src = src.url;
        $('#panoMeta').textContent = `${src.w} × ${src.h}px`;
        $('#panoSave').onclick = () => saveFile('panorama.png', blob);
        $('#panoCopy').onclick = () => copyImg(blob);
        if (gaps) toast(`${gaps}か所、撮れていない隙間があります（白い部分）。ゆっくり1枚ずつ送ると埋まります`);
      }
      document.title = `Swipe Shot – ${job.title || '撮影'}`;
    } catch(e) { toast('撮影データが見つかりませんでした。もう一度撮影してください'); }
  }
  if (!sources.length) {
    try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1000))]); } catch(e) {}
    const smp = await makeSample();
    if (!sources.length) sources.push(smp); else URL.revokeObjectURL(smp.url);
  }
  renderSources(); render();
})();
})();
