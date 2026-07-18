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
  let inSkills = false;
  for (const line of lines) {
    if (!line) continue;
    const kv = line.match(/^([A-Za-z /&]+):\s*(.+)$/);
    if (kv && keyMap[kv[1].trim().toLowerCase()]) {
      meta[keyMap[kv[1].trim().toLowerCase()]] = kv[2].trim();
      inSkills = false; continue;
    }
    const low = line.toLowerCase().replace(/:$/, '');
    if (/^(required skills|key skills|technical skills|skills)\b/.test(low)) { inSkills = true; continue; }
    if (inSkills) {
      if (/^[-•*]\s+/.test(line)) {
        const s = line.replace(/^[-•*]\s+/, '').replace(/\s*[–:-].*$/, '').trim();
        if (s && s.length >= 3 && s.length <= 50 && !/^\d+\+?$/.test(s) && /[a-zA-Z]/.test(s)) meta.skillsRequired.push(s);
      } else if (/^[A-Z]/.test(line) && line.length < 50 && !/[.,]$/.test(line)) { inSkills = false; }
    }
  }
  meta.skillsRequired = meta.skillsRequired.slice(0, 12);
  return meta;
}

module.exports = { parseJdMeta };
