'use strict';
const crypto = require('crypto');
const { clusterIdentities, normalizeEmail } = require('../utils/candidateIdentity');
const { CandidateIdentity } = require('../models/sequelize');

// Pure: turn resolver clusters into persistable rows.
function buildIdentityRows(userId, clusters, makeId = () => crypto.randomUUID()) {
  const rows = [];
  for (const c of clusters) {
    const canonicalId = makeId();
    for (const rawEmail of c.members) {
      rows.push({
        userId,
        rawEmail,
        normalizedEmail: normalizeEmail(rawEmail),
        canonicalId,
        displayName: c.displayName,
        mergeType: 'auto',
        confidence: rawEmail === c.canonicalEmail ? 1 : 0.85,
        pinned: false,
      });
    }
  }
  return rows;
}

// Persist clusters, preserving any pinned (manually-corrected) rows.
async function upsertIdentities(userId, leaves) {
  const existing = await CandidateIdentity.findAll({ where: { userId } });
  const pinnedByNorm = new Map(
    existing.filter((e) => e.pinned).map((e) => [e.normalizedEmail, e]),
  );
  const { clusters } = clusterIdentities(leaves);
  const rows = buildIdentityRows(userId, clusters);
  // A cluster's members can repeat the same email (e.g. several tests to one
  // address), and distinct raw emails can share a normalizedEmail (gmail dots).
  // Collapse to one row per normalizedEmail before persisting.
  const byNorm = new Map();
  for (const row of rows) if (!byNorm.has(row.normalizedEmail)) byNorm.set(row.normalizedEmail, row);
  // Track live rows including ones we insert this pass, so we never create twice.
  const seen = new Map(existing.map((e) => [e.normalizedEmail, e]));
  for (const row of byNorm.values()) {
    if (pinnedByNorm.has(row.normalizedEmail)) continue; // never overwrite a manual pin
    const found = seen.get(row.normalizedEmail);
    if (found) {
      await found.update({ canonicalId: row.canonicalId, displayName: row.displayName, confidence: row.confidence });
    } else {
      const created = await CandidateIdentity.create(row);
      seen.set(row.normalizedEmail, created);
    }
  }
}

async function resolveForUser(userId) {
  const rows = await CandidateIdentity.findAll({ where: { userId } });
  const displayByCanonical = new Map(rows.map((r) => [r.canonicalId, r.displayName]));
  const map = new Map();
  for (const r of rows) {
    map.set((r.rawEmail || '').toLowerCase(), {
      canonicalId: r.canonicalId,
      displayName: displayByCanonical.get(r.canonicalId) || r.displayName,
    });
  }
  return map;
}

module.exports = { buildIdentityRows, upsertIdentities, resolveForUser };
