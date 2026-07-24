// backendskillmatrix/extension/src/background.js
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
