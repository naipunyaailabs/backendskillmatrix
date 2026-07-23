(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).linkedin = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');

  function parseLinkedInProfile(doc, opts) {
    const o = opts || {};
    const q = (sel, ctx) => (ctx || doc).querySelector(sel);
    const qa = (sel, ctx) => Array.from((ctx || doc).querySelectorAll(sel));

    const name = t(q('.pv-top-card h1') || q('main h1') || q('h1'));
    const headline = t(q('.pv-top-card .text-body-medium') || q('.text-body-medium'));
    const location = t(q('.pv-location') || q('.pv-top-card .text-body-small'));

    const experience = qa('#experience .experience-item, section#experience li').map((li) => ({
      company: t(li.querySelector('.exp-company')),
      title: t(li.querySelector('.exp-title')),
      start: '', end: '',
      description: t(li.querySelector('.exp-dates')),
    })).filter((e) => e.title || e.company);

    const skills = qa('#skills .skill-item, section#skills li').map(t).filter(Boolean);

    return {
      name, email: '', phone: '', location,
      headline: headline || (experience[0] && experience[0].title) || '',
      totalExperienceYears: 0,
      skills, experience, education: [],
      source: 'linkedin',
      sourceUrl: o.url || (typeof location !== 'undefined' && doc.location ? doc.location.href : '') || '',
      rawText: t(doc.querySelector('main')) || '',
    };
  }

  return { parseLinkedInProfile };
});
