'use strict';

const t = (d) => (d ? new Date(d).getTime() : 0);

function groupPipelineRows(rows, resolveMap) {
  const buckets = new Map();
  for (const r of rows) {
    const key = (r.email || '').toLowerCase();
    const ident = resolveMap.get(key);
    const canonicalId = ident?.canonicalId || `email:${key || r.id}`;
    if (!buckets.has(canonicalId)) buckets.set(canonicalId, { canonicalId, displayName: ident?.displayName, attempts: [] });
    buckets.get(canonicalId).attempts.push(r);
  }

  const out = [];
  for (const b of buckets.values()) {
    const attempts = b.attempts.slice().sort((a, c) => t(c.scheduledAt) - t(a.scheduledAt));
    const latest = attempts[0];
    const scores = attempts.map((a) => a.score).filter((s) => typeof s === 'number');
    out.push({
      id: b.canonicalId,
      name: b.displayName || latest.name || latest.email,
      email: latest.email,
      jobTitle: latest.jobTitle,
      status: latest.status,
      stage: latest.stage,
      score: scores.length ? Math.max(...scores) : null,
      tatDays: latest.tatDays,
      scheduledAt: latest.scheduledAt,
      decidedAt: latest.decidedAt,
      attemptCount: attempts.length,
      attempts,
    });
  }
  return out.sort((a, b) => t(b.scheduledAt) - t(a.scheduledAt));
}

module.exports = { groupPipelineRows };
