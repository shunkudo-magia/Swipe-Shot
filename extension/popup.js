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
  for (const c of cmds) {
    const k = document.querySelector(`kbd[data-cmd="${c.name}"]`);
    if (!k) continue;
    if (c.shortcut) k.textContent = c.shortcut; else k.remove();
  }
});

const xToggle = document.getElementById('xCarousel');
chrome.storage.sync.get({ xCarousel: true }, (v) => { xToggle.checked = v.xCarousel !== false; });
xToggle.addEventListener('change', () => chrome.storage.sync.set({ xCarousel: xToggle.checked }));
