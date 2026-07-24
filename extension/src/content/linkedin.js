// backendskillmatrix/extension/src/content/linkedin.js
(function () {
  if (window.__smxLinkedInInjected) return;
  window.__smxLinkedInInjected = true;

  function makeButton() {
    const btn = document.createElement('button');
    btn.textContent = '＋ Save to SkillMatrix';
    btn.style.cssText = 'position:fixed;top:90px;right:20px;z-index:2147483647;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 14px;font:600 13px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.2);cursor:pointer;';
    btn.addEventListener('click', () => {
      try {
        const parsed = self.SMX.linkedin.parseLinkedInProfile(document, { url: location.href });
        chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', parsedData: parsed }, () => {});
        btn.textContent = 'Opened panel ✓';
        setTimeout(() => (btn.textContent = '＋ Save to SkillMatrix'), 2000);
      } catch (e) {
        btn.textContent = 'Scrape failed';
        console.error('[SMX] linkedin scrape failed', e);
      }
    });
    return btn;
  }
  document.documentElement.appendChild(makeButton());
})();
