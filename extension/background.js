importScripts('db.js');

const MAX_FRAMES = 60;           // hard stop for endless timelines
const CAPTURE_GAP_MS = 600;      // captureVisibleTab is limited to ~2 calls per second
let lastCapture = 0;
const busy = new Set();          // tabIds currently capturing

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function friendly(err) {
  const msg = String((err && err.message) || err || '');
  if (/Cannot access|cannot be scripted|chrome:\/\/|webstore|extensions gallery/i.test(msg)) {
    return 'このページでは撮影できません（Chromeの設定画面やウェブストアなど）。普通のWebページで試してください。';
  }
  return msg || '不明なエラー';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.t === 'begin') {
    begin(msg.mode, msg.tabId).then(sendResponse, (e) => sendResponse({ ok: false, error: friendly(e) }));
    return true;
  }
  if (msg.t === 'selected' && sender.tab) {
    run(sender.tab, msg.mode, msg.sel);
  }
  const pano = sender.tab && PANO[msg.t];
  if (pano) {
    pano(sender.tab, msg).then(sendResponse, (e) => sendResponse({ error: friendly(e) }));
    return true;
  }
  return false;
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const mode = { 'scroll-capture': 'scroll', 'region-capture': 'region', 'pano-capture': 'pano' }[command] || 'region';
  begin(mode, tab.id).catch(() => {
    chrome.action.setBadgeBackgroundColor({ color: '#e0563b', tabId: tab.id });
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }), 3000);
  });
});

async function begin(mode, tabId) {
  if (busy.has(tabId)) return { ok: false, error: 'このタブはいま撮影中です。' };
  const tab = await chrome.tabs.get(tabId);
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  if (mode === 'scroll' || mode === 'region' || mode === 'pano') {
    await chrome.tabs.sendMessage(tabId, { t: 'select', mode });
  } else {
    run(tab, mode, null);
  }
  return { ok: true };
}

async function capture(windowId) {
  const wait = CAPTURE_GAP_MS - (Date.now() - lastCapture);
  if (wait > 0) await sleep(wait);
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch (e) {
    if (!/MAX_CAPTURE/i.test(String(e.message))) throw e;
    await sleep(1100);
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  }
  lastCapture = Date.now();
  return (await fetch(dataUrl)).blob();
}

async function run(tab, mode, sel) {
  const tabId = tab.id;
  if (busy.has(tabId)) return;
  busy.add(tabId);
  const send = (m) => chrome.tabs.sendMessage(tabId, m);
  const multi = mode === 'scroll' || mode === 'full';
  try {
    const init = await send({ t: 'init', sel, fromTop: mode === 'full', multi });
    const frames = [];
    for (;;) {
      const pos = await send({ t: 'prep', hideFixed: frames.length > 0 });
      const now = await chrome.tabs.get(tabId);
      if (!now.active) throw new Error('撮影中にタブが切り替わったので止めました。');
      const blob = await capture(tab.windowId);
      frames.push({ blob, scroll: pos.scroll, band: pos.band, vw: pos.vw });
      if (!multi) break;
      const st = await send({ t: 'shown', n: frames.length });
      if (st.stop || frames.length >= MAX_FRAMES) break;
      const mv = await send({ t: 'advance' });
      if (!mv.moved) break;
    }
    await send({ t: 'cleanup', done: true });
    const id = String(Date.now());
    await SSDB.put({ id, created: Date.now(), title: tab.title || '', url: tab.url || '', mode, multi, sel: init.sel, frames });
    await SSDB.prune(6);
    await chrome.tabs.create({ url: chrome.runtime.getURL('editor.html?job=' + id), index: tab.index + 1, openerTabId: tabId });
  } catch (e) {
    try { await send({ t: 'cleanup', error: '撮影できませんでした：' + friendly(e) }); } catch (_) { /* tab may be gone */ }
  } finally {
    busy.delete(tabId);
  }
}

/* ---------- horizontal swipe capture (panorama) ----------
   The content script drives it: one grab per settled swipe. Frames go straight
   into IndexedDB so nothing is lost if the service worker sleeps in between. */
const PANO = {
  async panoBegin(tab, msg) {
    const id = String(Date.now());
    await SSDB.put({ id, created: Date.now(), title: tab.title || '', url: tab.url || '', mode: 'pano', selRel: msg.selRel, frames: [] });
    return { id };
  },
  async panoGrab(tab, msg) {
    const now = await chrome.tabs.get(tab.id);
    if (!now.active) throw new Error('撮影中にタブが切り替わったので止めました。');
    let blob;
    try { blob = await capture(tab.windowId); }
    catch (e) { throw new Error('撮影の許可が切れました。ツールバーの Swipe Shot からもう一度始めてください。'); }
    const job = await SSDB.get(msg.jobId);
    if (!job) throw new Error('撮影データが見つかりません。');
    job.frames.push({ blob, ...msg.frame });
    await SSDB.put(job);
    return { n: job.frames.length };
  },
  async panoDone(tab, msg) {
    const job = await SSDB.get(msg.jobId);
    if (!job || !job.frames.length) throw new Error('撮影したコマがありません。');
    await SSDB.prune(6);
    await chrome.tabs.create({ url: chrome.runtime.getURL('editor.html?job=' + job.id), index: tab.index + 1, openerTabId: tab.id });
    return { ok: true };
  },
  async panoCancel(tab, msg) {
    await SSDB.del(msg.jobId);
    return { ok: true };
  },
};
