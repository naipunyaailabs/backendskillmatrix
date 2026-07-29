// Renders a scraped candidate profile into resume-like plain text.
//
// Profiles captured from LinkedIn/Naukri have no resume file, but the matching
// service only accepts a document. This produces the text that gets wrapped in a
// synthesized PDF (see services/matchService.runCandidateMatch), so the quality
// of this output directly sets the quality of the match score.
//
// Deterministic by contract: runCandidateMatch hashes this output for dedupe, so
// any instability (a timestamp, an unordered Set) would create a fresh Resume row
// on every retry and defeat ApiResponse dedupe entirely.

const MAX_CHARS = 20000;

// Mirrors toStringArray in utils/candidateIngest.js: the extension sends skills
// as either an array or a comma-separated string depending on the scraper.
function toList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
  return [];
}

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());

function renderExperience(entry) {
  if (typeof entry === 'string') return clean(entry);
  if (!entry || typeof entry !== 'object') return '';

  const header = [clean(entry.title), clean(entry.company)].filter(Boolean).join(' — ');
  const duration = clean(entry.duration);
  const line = [header, duration].filter(Boolean).join(' (') + (duration ? ')' : '');
  const description = clean(entry.description);

  return [line, description].filter(Boolean).join('\n');
}

// Only emits a heading when the section actually has content, so a sparse
// profile does not produce a document of empty headings.
function section(heading, lines) {
  const body = lines.map(clean).filter(Boolean);
  if (!body.length) return '';
  return `${heading}\n${body.join('\n')}`;
}

function profileToText(parsedData) {
  if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) return '';

  const skills = toList(parsedData.skills);
  const experience = Array.isArray(parsedData.experience) ? parsedData.experience : [];
  const education = toList(parsedData.education);

  const contact = [clean(parsedData.email), clean(parsedData.phone), clean(parsedData.location)]
    .filter(Boolean)
    .join(' | ');

  const years = Number.isFinite(Number(parsedData.totalExperienceYears)) && parsedData.totalExperienceYears !== null
    ? `Total experience: ${Number(parsedData.totalExperienceYears)} years`
    : '';

  // Naukri's scraper sets rawText to the entire page body (see
  // extension/src/lib/naukri.js), which is navigation chrome, not the profile.
  // Included verbatim it drowns the real signal and tanks the score.
  const rawText = clean(parsedData.source) === 'naukri' ? '' : clean(parsedData.rawText);

  const blocks = [
    section('', [clean(parsedData.name), clean(parsedData.headline), contact, years]),
    section('SKILLS', [skills.join(', ')]),
    section('EXPERIENCE', experience.map(renderExperience)),
    section('EDUCATION', education),
    section('SUMMARY', [rawText]),
  ].filter(Boolean);

  const text = blocks.join('\n\n').trim();
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
}

module.exports = { profileToText, MAX_CHARS };
