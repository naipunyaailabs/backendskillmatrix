// backendskillmatrix/extension/src/panel/panel.js
const $ = (id) => document.getElementById(id);
function send(type, extra) { return new Promise((r) => chrome.runtime.sendMessage({ type, ...extra }, r)); }
function setStatus(msg, kind) { const s = $('status'); s.textContent = msg || ''; s.className = 'status' + (kind ? ' ' + kind : ''); }

let current = null; // the parsedData being edited
let pendingFile = null; // File object when this capture came from a dropped file

function expToLines(exp) {
  return (exp || []).map((e) => {
    const head = [e.title, e.company].filter(Boolean).join(' @ ');
    return e.description ? `${head} — ${e.description}` : head;
  }).join('\n');
}
function linesToExp(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [headPart, ...rest] = line.split('—');
    const [title, company] = headPart.split('@').map((s) => s.trim());
    return { title: title || '', company: company || '', start: '', end: '', description: rest.join('—').trim() };
  });
}

function render(p) {
  current = p;
  $('sourceBadge').textContent = p.source || '—';
  $('f_name').value = p.name || '';
  $('f_email').value = p.email || '';
  $('f_phone').value = p.phone || '';
  $('f_location').value = p.location || '';
  $('f_headline').value = p.headline || '';
  $('f_skills').value = (p.skills || []).join(', ');
  $('f_experience').value = expToLines(p.experience);
  flagMissing();
}
function flagMissing() {
  const name = $('f_name').value.trim();
  const email = $('f_email').value.trim();
  const missing = !name && !email;
  $('f_name').classList.toggle('missing', missing);
  $('f_email').classList.toggle('missing', missing);
  return !missing;
}
['f_name', 'f_email'].forEach((id) => $(id).addEventListener('input', flagMissing));

function collect() {
  return {
    ...current,
    name: $('f_name').value.trim(),
    email: $('f_email').value.trim(),
    phone: $('f_phone').value.trim(),
    location: $('f_location').value.trim(),
    headline: $('f_headline').value.trim(),
    skills: $('f_skills').value.split(',').map((s) => s.trim()).filter(Boolean),
    experience: linesToExp($('f_experience').value),
    // rawText is an unused audit fallback in Phase 1; cap it so a large scraped page
    // can't push the JSON ingest body past the server's default 100 KB limit (-> 413).
    rawText: (current && current.rawText ? String(current.rawText) : '').slice(0, 4000),
  };
}

async function loadJobs() {
  const res = await send('LIST_JOBS');
  if (!res || !res.ok) return;
  const sel = $('f_job');
  for (const job of res.data.jobs || []) {
    const opt = document.createElement('option');
    opt.value = job.id; opt.textContent = job.title;
    sel.appendChild(opt);
  }
}

async function save() {
  if (!flagMissing()) { setStatus('Enter a name or an email first.', 'err'); return; }
  $('saveBtn').disabled = true;
  setStatus('Saving…');
  const parsedData = collect();
  const jobDescriptionId = $('f_job').value || null;
  try {
    let result;
    if (pendingFile) {
      // Multipart path: send the file + parsedData JSON string, with the Bearer token.
      const { data } = await send('GET_TOKEN');
      const fd = new FormData();
      fd.append('resume', pendingFile, pendingFile.name);
      fd.append('source', parsedData.source || 'pdf');
      fd.append('sourceUrl', parsedData.sourceUrl || '');
      if (jobDescriptionId) fd.append('jobDescriptionId', jobDescriptionId);
      fd.append('parsedData', JSON.stringify(parsedData));
      const res = await fetch(`${data.apiBase}/api/extension/candidates`, {
        method: 'POST', headers: { Authorization: `Bearer ${data.token}` }, body: fd,
      });
      const text = await res.text(); let body; try { body = JSON.parse(text); } catch (_) { body = text; }
      if (!res.ok) throw new Error((body && (body.error || (body.errors && body.errors.join(', ')))) || `HTTP ${res.status}`);
      result = body;
    } else {
      const res = await send('INGEST', { payload: { source: parsedData.source, sourceUrl: parsedData.sourceUrl, jobDescriptionId, parsedData } });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Save failed');
      result = res.data;
    }
    setStatus(result.updated ? 'Already in system — updated ✓' : 'Saved ✓', 'ok');
  } catch (err) {
    setStatus(err.message || 'Save failed', 'err');
  } finally {
    $('saveBtn').disabled = false;
  }
}
$('saveBtn').addEventListener('click', save);

// Dropped-file handoff: the drop-zone stashed the file bytes (base64) under
// smx_pending_file. Reconstruct a real File so the multipart save path works.
async function loadFileHandoff() {
  const fileHandoff = await chrome.storage.session.get('smx_pending_file');
  if (fileHandoff.smx_pending_file) {
    const { base64, filename, mimetype } = fileHandoff.smx_pending_file;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    pendingFile = new File([bytes], filename || 'resume.pdf', { type: mimetype || 'application/pdf' });
    await chrome.storage.session.remove('smx_pending_file');
  } else {
    pendingFile = null;
  }
}

async function init() {
  const auth = await send('AUTH_STATUS');
  const loggedIn = auth && auth.ok && auth.data.loggedIn;
  $('notLoggedIn').classList.toggle('hidden', loggedIn);
  $('form').classList.toggle('hidden', !loggedIn);
  if (loggedIn) await loadJobs();

  const res = await send('GET_PENDING');
  const pending = res && res.ok ? res.data.pending : null;
  if (pending) {
    // `smx_pending` holds the parsedData for both paths: scrapers send it directly
    // via OPEN_REVIEW; the file path (RESUME_EXTRACT) writes it after parsing, with
    // the raw bytes stashed separately under `smx_pending_file` (read below).
    render(pending);
  } else {
    setStatus('No capture yet. Click "Save to SkillMatrix" on a profile, or drop a resume file.', '');
  }

  await loadFileHandoff();
}
init();

// Chrome doesn't reload the side panel document on a repeat sidePanel.open()
// call when it's already open (e.g. pinned) -- without this listener, a second
// capture while the panel is open never appears until it's closed and reopened.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !changes.smx_pending || !changes.smx_pending.newValue) return;
  render(changes.smx_pending.newValue);
  setStatus('', '');
  loadFileHandoff();
});
