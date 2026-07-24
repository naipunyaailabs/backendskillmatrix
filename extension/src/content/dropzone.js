// backendskillmatrix/extension/src/content/dropzone.js
(function () {
  if (window.top !== window) return;           // top frame only
  if (window.__smxDockInjected) return;
  window.__smxDockInjected = true;

  const dock = document.createElement('div');
  dock.textContent = 'Drop resume → SkillMatrix';
  dock.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;width:180px;padding:16px;border:2px dashed #2563eb;border-radius:10px;background:rgba(239,246,255,.96);color:#1e40af;font:600 12px system-ui;text-align:center;cursor:copy;box-shadow:0 4px 12px rgba(0,0,0,.15);';

  const setLabel = (t) => { dock.textContent = t; };
  const reset = () => setLabel('Drop resume → SkillMatrix');

  ['dragenter', 'dragover'].forEach((ev) => dock.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation(); dock.style.background = 'rgba(191,219,254,.98)';
  }));
  ['dragleave', 'drop'].forEach((ev) => dock.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation(); dock.style.background = 'rgba(239,246,255,.96)';
  }));

  dock.addEventListener('drop', async (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const okExt = /\.(pdf|docx?|)$/i.test(file.name) || /pdf|word|officedocument/i.test(file.type);
    if (!okExt) { setLabel('Only PDF/Word'); setTimeout(reset, 1800); return; }
    setLabel('Extracting…');
    try {
      const base64 = await fileToBase64(file);
      chrome.runtime.sendMessage(
        { type: 'RESUME_EXTRACT', base64, filename: file.name, mimetype: file.type },
        (res) => {
          if (res && res.ok) { setLabel('Opened panel ✓'); }
          else { setLabel('Extract failed'); console.error('[SMX] extract failed', res && res.error); }
          setTimeout(reset, 2000);
        }
      );
    } catch (err) { setLabel('Read failed'); setTimeout(reset, 1800); }
  });

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(r.error);
      r.onload = () => {
        const s = r.result; // data URL
        resolve(String(s).split(',')[1] || '');
      };
      r.readAsDataURL(file);
    });
  }

  document.documentElement.appendChild(dock);
})();
