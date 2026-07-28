// backendskillmatrix/extension/src/background.js
// Root-absolute path so it resolves the same regardless of how the MV3 service
// worker interprets importScripts relativity (worker location is /src/).
importScripts('/src/lib/normalize.js'); // provides self.SMX.normalize
const DEFAULT_API_BASE = 'http://localhost:5000';

async function getApiBase() {
  const { smx_api_base } = await chrome.storage.local.get('smx_api_base');
  return smx_api_base || DEFAULT_API_BASE;
}
async function getToken() {
  const { smx_token } = await chrome.storage.local.get('smx_token');
  return smx_token || null;
}

async function apiFetch(path, { method = 'GET', json, headers = {} } = {}) {
  const base = await getApiBase();
  const token = await getToken();
  const opts = { method, headers: { ...headers } };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (json !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(json);
  }
  const res = await fetch(`${base}${path}`, opts);
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!res.ok) throw new Error((data && (data.message || data.error || (data.errors && data.errors.join(', ')))) || `HTTP ${res.status}`);
  return data;
}

const handlers = {
  async LOGIN({ email, password }) {
    const data = await apiFetch('/api/extension/login', { method: 'POST', json: { email, password } });
    await chrome.storage.local.set({ smx_token: data.token });
    return { user: data.user };
  },
  async LOGOUT() { await chrome.storage.local.remove('smx_token'); return {}; },
  async AUTH_STATUS() {
    return { loggedIn: !!(await getToken()), apiBase: await getApiBase() };
  },
  async SET_API_BASE({ apiBase }) { await chrome.storage.local.set({ smx_api_base: apiBase }); return {}; },
  async LIST_JOBS() { return { jobs: await apiFetch('/api/extension/jobs') }; },
  async INGEST({ payload }) { return await apiFetch('/api/extension/candidates', { method: 'POST', json: payload }); },
  async OPEN_REVIEW({ parsedData }, sender) {
    await chrome.storage.session.set({ smx_pending: parsedData });
    const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
    if (windowId !== undefined && chrome.sidePanel.open) await chrome.sidePanel.open({ windowId });
    return {};
  },
  async GET_PENDING() {
    const { smx_pending } = await chrome.storage.session.get('smx_pending');
    await chrome.storage.session.remove('smx_pending');
    return { pending: smx_pending || null };
  },
  async GET_TOKEN() { return { token: await getToken(), apiBase: await getApiBase() }; },
  // LinkedIn's main profile page truncates the Skills section and hides
  // email/phone behind the "Contact info" overlay. Automating a hidden fetch
  // of those subpages (background tab, unfocused off-screen window) or a
  // programmatic click+read consistently got a stripped-down shell / raced
  // the overlay -- that matches anti-automation detection, not a fixable
  // timing issue. So enrichment deliberately requires a real page visit: the
  // recruiter navigates to /details/skills/ or the Contact info overlay
  // themselves and clicks the capture button there, and this merges the
  // patch (skills / email / phone) into whatever capture is already pending
  // for that same profile.
  async MERGE_LINKEDIN_CAPTURE({ url, patch, fallbackParsedData }, sender) {
    const p = patch || {};
    const slugOf = (u) => {
      try { const m = new URL(u).pathname.match(/^\/in\/([^/]+)/); return m ? m[1] : null; } catch (_) { return null; }
    };
    const slug = slugOf(url);
    const { smx_pending } = await chrome.storage.session.get('smx_pending');
    if (smx_pending && slug && slug === slugOf(smx_pending.sourceUrl)) {
      const next = { ...smx_pending };
      const fields = [];
      if (Array.isArray(p.skills) && p.skills.length) {
        next.skills = Array.from(new Set([...(smx_pending.skills || []), ...p.skills]));
        fields.push(`${next.skills.length} skills`);
      }
      if (p.email) { next.email = p.email; fields.push('email'); }
      if (p.phone) { next.phone = p.phone; fields.push('phone'); }
      await chrome.storage.session.set({ smx_pending: next });
      return { merged: true, fields };
    }
    // No matching capture pending (e.g. the recruiter visited the subpage
    // first) -- open a fresh review with what this page alone offers.
    await chrome.storage.session.set({ smx_pending: fallbackParsedData });
    const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
    if (windowId !== undefined && chrome.sidePanel.open) await chrome.sidePanel.open({ windowId });
    return { merged: false, fields: [] };
  },
  async RESUME_EXTRACT({ base64, filename, mimetype }, sender) {
    const base = await getApiBase();
    const token = await getToken();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const fd = new FormData();
    fd.append('resume', new Blob([bytes], { type: mimetype || 'application/pdf' }), filename || 'resume.pdf');
    // Go through the backend proxy (/api/extension/resume-extract) so a single API
    // base URL (the backend) covers both extraction and ingest; the proxy forwards
    // to the skillmatrix-apis extraction service.
    const res = await fetch(`${base}/api/extension/resume-extract`, {
      method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error((data && data.error) || `extract HTTP ${res.status}`);
    const ext = (filename || '').toLowerCase().endsWith('.doc') || (filename || '').toLowerCase().endsWith('.docx') ? 'docx' : 'pdf';
    const parsedData = self.SMX.normalize.resumeDataToParsedData(data.data || data, { source: ext });
    await chrome.storage.session.set({ smx_pending_file: { base64, filename, mimetype } });
    await chrome.storage.session.set({ smx_pending: parsedData });
    const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
    // Auto-open is best-effort: the drop's user-activation can expire during a slow
    // extract, making sidePanel.open() reject. The capture is already persisted above,
    // so swallow that rejection — the user can open the panel manually (GET_PENDING
    // still serves it) rather than seeing a false "extract failed".
    if (windowId !== undefined && chrome.sidePanel.open) {
      try { await chrome.sidePanel.open({ windowId }); } catch (_) { /* activation expired */ }
    }
    return { parsedData };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fn = handlers[msg && msg.type];
  if (!fn) { sendResponse({ ok: false, error: `unknown message ${msg && msg.type}` }); return false; }
  Promise.resolve(fn(msg, sender))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));
  return true; // keep the channel open for async response
});

// Let clicking the toolbar icon also open the side panel on supported builds.
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}
