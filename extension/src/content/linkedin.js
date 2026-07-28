// backendskillmatrix/extension/src/content/linkedin.js
(function () {
  if (window.__smxLinkedInInjected) return;
  window.__smxLinkedInInjected = true;

  function makeButton() {
    const btn = document.createElement('button');
    btn.textContent = '＋ Save to SkillMatrix';
    btn.style.cssText = 'position:fixed;top:90px;right:20px;z-index:2147483647;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 14px;font:600 13px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.2);cursor:pointer;';
    const flash = (msg) => { btn.textContent = msg; setTimeout(() => (btn.textContent = '＋ Save to SkillMatrix'), 2500); };

    btn.addEventListener('click', () => {
      try {
        const parsed = self.SMX.linkedin.parseLinkedInProfile(document, { url: location.href });

        // Enrichment pages are separate real page visits (LinkedIn serves a
        // stripped-down shell to programmatic/hidden navigation, so these
        // can't be automated). On each, merge just that page's fields into
        // the capture already pending for this profile.
        //   /details/skills/  -> full skills list
        //   /overlay/contact-info/ (or /detail/contact-info/) -> email+phone
        if (/\/details\/skills\/?/.test(location.pathname)) {
          const patch = { skills: parsed.skills };
          chrome.runtime.sendMessage(
            { type: 'MERGE_LINKEDIN_CAPTURE', url: location.href, patch, fallbackParsedData: parsed },
            (res) => flash(res && res.ok ? (res.data.merged ? `Merged: ${res.data.fields.join(', ')} ✓` : 'Opened panel ✓') : 'Merge failed'),
          );
          return;
        }
        if (/\/(overlay|detail)\/contact-info\/?/.test(location.pathname)) {
          const contact = self.SMX.linkedin.extractContactInfo(document);
          console.log('[SMX debug] contact overlay extracted:', contact);
          const patch = { email: contact.email, phone: contact.phone };
          const fb = { ...parsed, email: contact.email || parsed.email, phone: contact.phone || parsed.phone };
          chrome.runtime.sendMessage(
            { type: 'MERGE_LINKEDIN_CAPTURE', url: location.href, patch, fallbackParsedData: fb },
            (res) => flash(res && res.ok ? (res.data.merged ? `Merged: ${res.data.fields.join(', ')} ✓` : 'Opened panel ✓') : 'Merge failed'),
          );
          return;
        }

        chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', parsedData: parsed }, () => {});
        flash('Opened panel ✓');
      } catch (e) {
        btn.textContent = 'Scrape failed';
        console.error('[SMX] linkedin scrape failed', e);
      }
    });
    return btn;
  }
  document.documentElement.appendChild(makeButton());
})();
