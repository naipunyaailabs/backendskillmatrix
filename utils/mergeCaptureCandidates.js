// Turns extension-captured Candidate rows into the shape the All Candidates
// table renders, so profiles sourced from LinkedIn/Naukri appear alongside every
// other candidate instead of being invisible outside a curl call.
//
// Two rules differ deliberately from the other three sources in
// candidateFiltering:
//
//   1. Emailless rows are KEPT. The other sources do `if (!email) continue`,
//      but most LinkedIn scrapes have no email — that guard is precisely what
//      made captures invisible. Identity falls back to the row id.
//   2. Already-matched captures are EXCLUDED, because they reach the table
//      through the ApiResponse source with a real score. This is an explicit
//      check rather than a reliance on email dedupe, since a synthesized-resume
//      match often extracts no email to dedupe on.

function toList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
  return [];
}

function mergeCaptureCandidates(captures, seenEmails, jdMap) {
  if (!Array.isArray(captures) || !captures.length) return [];

  const seen = seenEmails instanceof Set ? seenEmails : new Set();
  const jds = jdMap instanceof Map ? jdMap : new Map();
  const rows = [];

  for (const row of captures) {
    if (!row) continue;

    // Matched captures already arrive via ApiResponse — including them here
    // would show the same person twice.
    if (row.matchStatus === 'matched') continue;

    const email = (row.email || '').toLowerCase();
    if (email && seen.has(email)) continue;
    if (email) seen.add(email);

    const parsed = row.parsedData || {};
    const jd = row.jobDescriptionId ? jds.get(row.jobDescriptionId) : null;

    rows.push({
      id: `ext_${row.id}`,
      source: 'extension',
      createdAt: row.createdAt || new Date(),
      resumeId: row.resumeId || null,
      jobDescriptionId: jd || (row.jobDescriptionId ? { id: row.jobDescriptionId } : null),

      // Extension-specific fields the table uses for its badge, status pill and
      // "attach job & match" action.
      matchStatus: row.matchStatus || 'skipped',
      matchError: row.matchError || null,
      captureSource: row.source || null,
      sourceUrl: row.sourceUrl || null,
      candidateId: row.id,

      matchingResult: [{
        'Resume Data': {
          name: row.name || row.email || 'Unnamed candidate',
          email: row.email || '',
          mobile_number: row.phone || '',
          'Job Title': (jd && jd.title) || 'N/A',
          // null, not 0: an unmatched capture has no score, and 0% reads as a
          // terrible candidate rather than an unscored one.
          'Matching Percentage': null,
          skills: toList(parsed.skills),
        },
        Analysis: {},
      }],

      testScore: null,
      assessmentSession: null,
    });
  }

  return rows;
}

module.exports = { mergeCaptureCandidates };
