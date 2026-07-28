(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).linkedin = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');
  // LinkedIn's current markup uses build-hashed classes that rotate on every
  // deploy (e.g. `_687a5045`), so they can't be selected by class at all.
  // Section heading TEXT ("Experience", "Education", "Skills", ...) stays
  // stable, so unmatched-class profiles fall back to extracting content by
  // position relative to those <h2> landmarks instead.
  const NOISE = /^(message|connect|follow|more|show all|endorse|edit|add|see more|see less|contact info|\d+\+? connections?|\d+\+? endorsements?|\d+(st|nd|rd|th))$/i;
  const PRONOUN = /she\/her|he\/him|they\/them/i;

  function parseLinkedInProfile(doc, opts) {
    const o = opts || {};
    const main = doc.querySelector('main') || doc;
    const q = (sel, ctx) => (ctx || doc).querySelector(sel);
    const qa = (sel, ctx) => Array.from((ctx || doc).querySelectorAll(sel));
    const dedupe = (arr) => arr.filter((v, i) => arr.indexOf(v) === i);

    // Legacy class-based selectors (older LinkedIn markup) tried first.
    const legacyName = t(q('.pv-top-card h1') || q('main h1') || q('h1'));
    const legacyHeadline = t(q('.pv-top-card .text-body-medium') || q('.text-body-medium'));
    const legacyLocation = t(q('.pv-location') || q('.pv-top-card .text-body-small'));
    const legacyExperience = qa('#experience .experience-item, section#experience li').map((li) => ({
      company: t(li.querySelector('.exp-company')),
      title: t(li.querySelector('.exp-title')),
      start: '', end: '',
      description: t(li.querySelector('.exp-dates')),
    })).filter((e) => e.title || e.company);
    const legacySkills = qa('#skills .skill-item, section#skills li').map(t).filter(Boolean);

    const headings = qa('h2', main);
    const nameHeading = headings[0];
    const headingIndex = (label) => headings.findIndex((h) => t(h).toLowerCase().startsWith(label.toLowerCase()));

    // LinkedIn prefixes connection-degree text with a middle-dot bullet
    // ("· 1st", "· 2nd") that isn't part of the bare "1st"/"2nd" NOISE match.
    const stripBullet = (s) => s.replace(/^[·••\s]+|[·••\s]+$/g, '');

    function leavesBetweenRaw(startEl, endEl) {
      if (!startEl) return [];
      const all = qa('*', main);
      const si = all.indexOf(startEl);
      if (si === -1) return [];
      const ei = endEl ? all.indexOf(endEl) : all.length;
      return all.slice(si + 1, ei === -1 ? all.length : ei)
        .filter((el) => el.children.length === 0)
        .map(t)
        .map(stripBullet)
        .filter(Boolean);
    }
    function leavesBetween(startEl, endEl) {
      return leavesBetweenRaw(startEl, endEl).filter((s) => !NOISE.test(s) && !PRONOUN.test(s));
    }

    // Each skill on LinkedIn's Skills section (esp. the /details/skills/ page)
    // renders as: [skill name], zero or more associated project/company lines,
    // then an "Endorse" button -- e.g. "Natural Language Processing (NLP)" /
    // "AI Career Guidance & Resume Analyzer" / [Endorse]. Only the first leaf
    // in each Endorse-delimited group is the real skill name; everything else
    // in the group is a project/experience association, not a skill. The
    // condensed main-profile widget has no Endorse buttons at all, so fall
    // back to the flat list there.
    function extractSkillNames(startEl, endEl) {
      const leaves = leavesBetweenRaw(startEl, endEl);
      if (!leaves.some((s) => /^endorse$/i.test(s))) {
        return dedupe(leaves.filter((s) => !NOISE.test(s) && !PRONOUN.test(s)))
          .filter((s) => s.length >= 2 && s.length <= 50);
      }
      const names = [];
      let groupStart = 0;
      for (let i = 0; i < leaves.length; i++) {
        if (/^endorse$/i.test(leaves[i])) {
          const group = leaves.slice(groupStart, i).filter((s) => !NOISE.test(s) && !PRONOUN.test(s));
          if (group[0]) names.push(group[0]);
          groupStart = i + 1;
        }
      }
      const tail = leaves.slice(groupStart).filter((s) => !NOISE.test(s) && !PRONOUN.test(s));
      if (tail[0]) names.push(tail[0]);
      return dedupe(names).filter((s) => s.length >= 2 && s.length <= 50);
    }

    const highlightsIdx = headingIndex('Highlights');
    const introLeaves = nameHeading ? leavesBetween(nameHeading, headings[highlightsIdx !== -1 ? highlightsIdx : 1]) : [];

    const name = legacyName || t(nameHeading);
    const headline = legacyHeadline || introLeaves[0] || '';
    const location = legacyLocation || introLeaves.find((s) => /,/.test(s) && s.length < 60) || '';

    const expIdx = headingIndex('Experience');
    const experience = legacyExperience.length ? legacyExperience : (expIdx !== -1
      ? dedupe(leavesBetween(headings[expIdx], headings[expIdx + 1]))
          .slice(0, 20)
          .map((line) => ({ title: line, company: '', start: '', end: '', description: '' }))
      : []);

    const skillsIdx = headingIndex('Skills');
    const skills = legacySkills.length ? legacySkills : (skillsIdx !== -1
      ? extractSkillNames(headings[skillsIdx], headings[skillsIdx + 1]).slice(0, 60)
      : []);

    if (o.debug && typeof console !== 'undefined') {
      console.log('[SMX debug] headings:', headings.map(t));
      console.log('[SMX debug] skillsIdx:', skillsIdx, 'boundary end:', headings[skillsIdx + 1] ? t(headings[skillsIdx + 1]) : '(end of doc)');
      if (skillsIdx !== -1) {
        const rawLeaves = leavesBetweenRaw(headings[skillsIdx], headings[skillsIdx + 1]);
        console.log('[SMX debug] raw leaves in skills section:', rawLeaves.length, rawLeaves);
        console.log('[SMX debug] "Endorse" occurrences:', rawLeaves.filter((s) => /^endorse$/i.test(s)).length);
      }
      console.log('[SMX debug] legacySkills:', legacySkills);
      console.log('[SMX debug] final skills:', skills.length, skills);
    }

    return {
      name, email: '', phone: '', location,
      headline: headline || (experience[0] && experience[0].title) || '',
      totalExperienceYears: 0,
      skills, experience, education: [],
      source: 'linkedin',
      sourceUrl: o.url || '',
      rawText: t(main),
    };
  }

  // The "Contact info" overlay (a client-side SPA route, e.g.
  // /overlay/contact-info/, not a real ARIA dialog) renders as a flat
  // label-then-value sequence: "Phone" / "9948876071 (Home)" / "Email" /
  // "name@example.com" / "Birthday" / ... . Find the "Contact info" heading
  // as an anchor and read the value immediately following each label.
  function extractContactInfo(doc) {
    const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');
    const all = Array.from(doc.querySelectorAll('*'));
    const headingIdx = all.findIndex((el) => el.children.length === 0 && /^contact info$/i.test(t(el)));
    if (headingIdx === -1) return { email: '', phone: '' };
    const leaves = all.slice(headingIdx + 1, headingIdx + 80)
      .filter((el) => el.children.length === 0)
      .map(t)
      .filter(Boolean);
    const valueAfterLabel = (label) => {
      const i = leaves.findIndex((s) => new RegExp(`^${label}$`, 'i').test(s));
      return i !== -1 && leaves[i + 1] ? leaves[i + 1] : '';
    };
    const email = valueAfterLabel('Email');
    const phone = valueAfterLabel('Phone').replace(/\s*\([^)]*\)\s*$/, '').trim();
    return { email, phone };
  }

  return { parseLinkedInProfile, extractContactInfo };
});
