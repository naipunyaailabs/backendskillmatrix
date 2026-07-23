(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).naukri = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');

  function parseNaukriProfile(doc, opts) {
    const o = opts || {};
    const q = (sel) => doc.querySelector(sel);
    const qa = (sel) => Array.from(doc.querySelectorAll(sel));

    const name = t(q('.profile-name') || q('[itemprop="name"]') || q('h1'));
    const headline = t(q('.profile-headline') || q('.designation-headline'));
    const location = t(q('.profile-loc') || q('.loc'));
    const email = t(q('.profile-email'));
    const phone = t(q('.profile-phone'));
    const skills = qa('.key-skills .chip, .key-skills span').map(t).filter(Boolean);

    const experience = qa('.experience-block .exp-row').map((row) => ({
      company: t(row.querySelector('.org')),
      title: t(row.querySelector('.designation')),
      start: '', end: '',
      description: t(row.querySelector('.dur')),
    })).filter((e) => e.title || e.company);

    return {
      name, email, phone, location,
      headline: headline || (experience[0] && experience[0].title) || '',
      totalExperienceYears: 0,
      skills, experience, education: [],
      source: 'naukri',
      sourceUrl: o.url || '',
      rawText: t(q('.naukri-profile')) || t(q('body')) || '',
    };
  }

  return { parseNaukriProfile };
});
