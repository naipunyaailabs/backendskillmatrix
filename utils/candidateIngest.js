const crypto = require('crypto');

const ALLOWED_SOURCES = ['linkedin', 'naukri', 'pdf', 'docx'];

function candidateDedupeHash(userId, ids = {}) {
  const emailNorm = String(ids.email || '').trim().toLowerCase();
  const phoneNorm = String(ids.phone || '').replace(/\D/g, '');
  const url = String(ids.sourceUrl || '').trim();
  const name = String(ids.name || '').trim().toLowerCase();
  const key = emailNorm || phoneNorm || url || name;
  if (!key) throw new Error('no identifier');
  return crypto.createHash('sha256').update(`${userId}:${key}`).digest('hex');
}

function toStringArray(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

function validateIngestPayload(body) {
  const errors = [];
  const source = body && body.source;
  const parsedData = body && body.parsedData;

  if (!ALLOWED_SOURCES.includes(source)) errors.push(`source must be one of ${ALLOWED_SOURCES.join(', ')}`);
  if (!parsedData || typeof parsedData !== 'object') {
    errors.push('parsedData object is required');
    return { ok: false, errors };
  }
  const hasName = typeof parsedData.name === 'string' && parsedData.name.trim();
  const hasEmail = typeof parsedData.email === 'string' && parsedData.email.trim();
  if (!hasName && !hasEmail) errors.push('parsedData must include at least a name or an email');

  if (errors.length) return { ok: false, errors };

  const jd = typeof body.jobDescriptionId === 'string' && body.jobDescriptionId.trim()
    ? body.jobDescriptionId.trim()
    : null;

  const cleaned = { ...parsedData, source, skills: toStringArray(parsedData.skills) };

  return {
    ok: true,
    errors: [],
    value: {
      source,
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : (parsedData.sourceUrl || ''),
      jobDescriptionId: jd,
      parsedData: cleaned,
    },
  };
}

module.exports = { candidateDedupeHash, validateIngestPayload, ALLOWED_SOURCES };
