// backendskillmatrix/extension/src/popup/popup.js
const $ = (id) => document.getElementById(id);
function send(type, extra) {
  return new Promise((resolve) => chrome.runtime.sendMessage({ type, ...extra }, resolve));
}
function setStatus(msg, kind) { const s = $('status'); s.textContent = msg || ''; s.className = 'status' + (kind ? ' ' + kind : ''); }

async function refresh() {
  const res = await send('AUTH_STATUS');
  const st = res && res.ok ? res.data : { loggedIn: false, apiBase: '' };
  $('loginView').classList.toggle('hidden', st.loggedIn);
  $('loggedInView').classList.toggle('hidden', !st.loggedIn);
  $('apiBase').value = st.apiBase || '';
}

$('loginBtn').addEventListener('click', async () => {
  setStatus('Logging in…');
  const res = await send('LOGIN', { email: $('email').value.trim(), password: $('password').value });
  if (res && res.ok) { setStatus('Logged in', 'ok'); await refresh(); }
  else setStatus((res && res.error) || 'Login failed', 'err');
});

$('logoutBtn').addEventListener('click', async () => { await send('LOGOUT'); setStatus('Logged out'); await refresh(); });

$('saveApiBtn').addEventListener('click', async () => {
  const apiBase = $('apiBase').value.trim() || 'http://localhost:5000';
  await send('SET_API_BASE', { apiBase });
  setStatus('API URL saved', 'ok');
});

refresh();
