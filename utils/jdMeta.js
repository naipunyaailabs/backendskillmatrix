// Pull structured fields (title/company/location/skills/...) out of raw JD
// text so downstream features (multi-channel posting auto-fill, JD library
// details) can reuse them without re-parsing. Extracted out of jdController.js
// so this pure text-parsing logic is unit-testable without pulling in the
// DB/storage layer.
function parseJdMeta(jdText) {
  const lines = String(jdText).split('\n').map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim());
  const meta = { jobTitle: '', companyName: '', location: '', employmentType: '', department: '', experience: '', skillsRequired: [] };
  const keyMap = {
    'job title': 'jobTitle', company: 'companyName', location: 'location',
    'employment type': 'employmentType', department: 'department',
    'experience required': 'experience', experience: 'experience',
  };
  // A real skill is a short tag/keyword ("Python", "Machine Learning"), NOT a
  // prose requirement sentence ("Strong communication and teamwork abilities.").
  // Multi-word entries containing prose words are rejected — this stops garbage
  // chips on the JD details / public job view.
  const PROSE = /\b(and|or|with|for|the|to|in|of|is|are|will|should|must|ability|abilities|experience|strong|excellent|good|understanding|knowledge|proficiency|familiarity|solving|related|various|such|able)\b/i;
  const skillHeading = /^(required skills|key skills|technical skills|skills)$/;
  const pushSkill = (raw) => {
    // Trim a trailing "– description" / "- description" / ": description" ONLY when
    // the separator is space-bounded, so intra-word hyphens survive
    // ("problem-solving", "test-driven" stay intact).
    let s = String(raw)
      .replace(/^[-•*]\s+/, '')
      .replace(/\s+[–—]\s+.*$/, '')
      .replace(/\s+-\s+.*$/, '')
      .replace(/:\s+.*$/, '')
      .replace(/[.;,]+$/, '')
      .trim();
    if (!s) return;
    const words = s.split(/\s+/);
    const isProse = words.length > 4 || (words.length > 2 && PROSE.test(s));
    if (s.length >= 2 && s.length <= 40 && /[a-zA-Z]/.test(s) && !/^\d+\+?$/.test(s) && !isProse) {
      meta.skillsRequired.push(s);
    }
  };

  let inSkills = false;
  for (const line of lines) {
    if (!line) continue;
    const kv = line.match(/^([A-Za-z /&]+):\s*(.+)$/);
    if (kv) {
      const key = kv[1].trim().toLowerCase();
      if (keyMap[key]) { meta[keyMap[key]] = kv[2].trim(); inSkills = false; continue; }
      // Inline "Skills: Python, TensorFlow, AWS" — split the comma list into tags.
      if (skillHeading.test(key)) { kv[2].split(/[,;|]/).forEach(pushSkill); inSkills = true; continue; }
    }
    const low = line.toLowerCase().replace(/:$/, '');
    if (skillHeading.test(low)) { inSkills = true; continue; }
    if (inSkills) {
      if (/^[-•*]\s+/.test(line)) {
        pushSkill(line);
      } else if (/^[A-Z]/.test(line) && line.length < 50 && !/[.,]$/.test(line)) {
        inSkills = false; // next heading ends the skills block
      }
    }
  }
  meta.skillsRequired = [...new Set(meta.skillsRequired)].slice(0, 12);
  return meta;
}

module.exports = { parseJdMeta };
