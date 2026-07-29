// Parses the KPI/KRA text an LLM produces for a role into structured areas
// (client item 3: "KPI/KRA of the Mentioned Role — to be formed from JD since
// it's required in Offer Approval stage").
//
// Kept pure and separate from the model call so the shape can be asserted
// without hitting an LLM, and so a change in prompt wording is caught by tests
// rather than by a recruiter seeing a mangled offer-approval screen.

// "KRA:", "Key Result Area:", optionally numbered and/or bold-wrapped.
const KRA_LINE = /^(?:\d+[.)]\s*)?(?:\*\*)?\s*(?:KRA|Key Result Area)\s*[:\-–]\s*(.+?)\s*(?:\*\*)?$/i;
const BULLET = /^[-•*]\s+/;

function clean(s) {
  return String(s).replace(/\*\*/g, '').replace(/\s+$/, '').trim();
}

function parseKpiKra(text) {
  if (!text || typeof text !== 'string') return [];

  const areas = [];
  let current = null;

  for (const raw of text.split('\n')) {
    const line = clean(raw);
    if (!line) continue;

    const heading = line.match(KRA_LINE);
    if (heading) {
      current = { kra: clean(heading[1]), kpis: [] };
      areas.push(current);
      continue;
    }

    if (BULLET.test(line)) {
      // A measure before any heading still means something to the recruiter —
      // park it under a General area rather than dropping it on the floor.
      if (!current) {
        current = { kra: 'General', kpis: [] };
        areas.push(current);
      }
      current.kpis.push(clean(line.replace(BULLET, '')));
    }
  }

  return areas;
}

// Inverse of parseKpiKra, so stored structure can be re-rendered for editing.
function formatKpiKra(areas) {
  if (!Array.isArray(areas) || !areas.length) return '';
  return areas
    .map((a) => [`KRA: ${a.kra}`, ...(a.kpis || []).map((k) => `- ${k}`)].join('\n'))
    .join('\n\n');
}

module.exports = { parseKpiKra, formatKpiKra };
