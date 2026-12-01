const errBox = document.getElementById('err');

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    errBox.hidden = true;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    const res = await chrome.runtime.sendMessage({ t: 'begin', mode: btn.dataset.mode, tabId: tab.id });
    if (res && res.ok) window.close();
    else { errBox.textContent = (res && res.error) || '撮影を始められませんでした。'; errBox.hidden = false; }
  });
});

document.querySelector('[data-open="editor"]').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') });
  window.close();
});

document.getElementById('keys').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

chrome.commands.getAll((cmds) => {
  const keys = Object.fromEntries(cmds.map((c) => [c.name, c.shortcut]));
  document.querySelectorAll('kbd[data-cmd]').forEach((k) => {
    if (keys[k.dataset.cmd]) k.textContent = keys[k.dataset.cmd]; else k.remove();
  });
});

// The popup is read from disk every time, but the background and content scripts only
// change after the extension is reloaded. Warn when the files on disk are newer.
fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })
  .then((r) => r.json())
  .then((disk) => {
    if (disk.version === chrome.runtime.getManifest().version) return;
    document.getElementById('stale').hidden = false;
    document.querySelectorAll('[data-mode]').forEach((b) => { b.disabled = true; });
  })
  .catch(() => {});
document.getElementById('reload').addEventListener('click', () => chrome.runtime.reload());

const xToggle = document.getElementById('xCarousel');
chrome.storage.sync.get({ xCarousel: true }, (v) => { xToggle.checked = v.xCarousel !== false; });
xToggle.addEventListener('change', () => chrome.storage.sync.set({ xCarousel: xToggle.checked }));
