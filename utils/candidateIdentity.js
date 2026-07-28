'use strict';

const GMAIL = new Set(['gmail.com', 'googlemail.com']);

function normalizeEmail(email) {
  const s = String(email || '').trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 0) return s;
  let local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (GMAIL.has(domain)) {
    local = local.split('+')[0].replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

function localPart(normEmail) {
  const at = normEmail.lastIndexOf('@');
  return at < 0 ? normEmail : normEmail.slice(0, at);
}
function domainPart(normEmail) {
  const at = normEmail.lastIndexOf('@');
  return at < 0 ? '' : normEmail.slice(at + 1);
}

function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

function editDistance(a, b) {
  a = String(a); b = String(b);
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

// Conservative fuzzy: (a) exact normalized email; (b) email edit-distance <=2 AND
// same domain AND same non-empty normalized name. Rule (c) from the spec (dist<=1
// + same name) is a strict subset of (b), so it is folded in. Never name-alone.
function shouldMerge(x, y) {
  const ex = normalizeEmail(x.email), ey = normalizeEmail(y.email);
  if (ex === ey) return true;
  if (domainPart(ex) !== domainPart(ey)) return false;
  const nx = normalizeName(x.name), ny = normalizeName(y.name);
  if (nx && nx === ny && editDistance(localPart(ex), localPart(ey)) <= 2) return true;
  return false;
}

function clusterIdentities(leaves) {
  const items = leaves.map((l, i) => ({
    i, email: l.email, name: l.name || '', activity: Number(l.activity) || 0,
  }));
  const parent = items.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (i, j) => { const a = find(i), b = find(j); if (a !== b) parent[a] = b; };

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (shouldMerge(items[i], items[j])) union(i, j);
    }
  }

  const groups = new Map(); // root -> items[]
  for (const it of items) {
    const r = find(it.i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it);
  }

  const clusters = [];
  const assignments = new Map();
  for (const members of groups.values()) {
    const canonical = members.slice().sort((a, b) =>
      b.activity - a.activity || String(a.email).localeCompare(String(b.email)))[0];
    const displayName = members
      .map((m) => (m.name || '').trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)[0] || '';
    const memberEmails = members.map((m) => m.email);
    clusters.push({ canonicalEmail: canonical.email, displayName, members: memberEmails });
    for (const m of members) assignments.set(m.email, canonical.email);
  }
  return { assignments, clusters };
}

module.exports = { normalizeEmail, normalizeName, editDistance, clusterIdentities };
