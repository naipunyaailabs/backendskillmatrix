(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).normalize = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  function asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  function mapExperience(list) {
    return asArray(list).map((e) => {
      if (e && typeof e === 'object') {
        return {
          company: e.company || '',
          title: e.role || e.title || '',
          start: '', end: '',
          description: Array.isArray(e.responsibilities) ? e.responsibilities.join('; ')
            : (e.duration ? String(e.duration) : (e.description || '')),
        };
      }
      return { company: '', title: '', start: '', end: '', description: String(e || '') };
    });
  }

  function mapEducation(list) {
    return asArray(list).map((e) => {
      if (e && typeof e === 'object') return { institution: e.institution || e.school || '', degree: e.degree || '', year: e.year || '' };
      return { institution: String(e || ''), degree: '', year: '' };
    });
  }

  function resumeDataToParsedData(resumeData, opts) {
    const r = resumeData || {};
    const o = opts || {};
    const experience = mapExperience(r.experience);
    return {
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      location: r.location || '',
      headline: experience.length ? experience[0].title : (r.headline || ''),
      totalExperienceYears: num(r.totalIndustrialExperienceYears != null ? r.totalIndustrialExperienceYears : r.totalExperienceYears),
      skills: asArray(r.skills).map((s) => String(s).trim()).filter(Boolean),
      experience,
      education: mapEducation(r.education),
      source: o.source || 'pdf',
      sourceUrl: o.sourceUrl || '',
      rawText: r.rawText || '',
    };
  }

  return { resumeDataToParsedData };
});
