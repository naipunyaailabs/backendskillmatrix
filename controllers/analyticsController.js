const { Op } = require('sequelize');
const {
  ScheduledTest,
  CandidateDecision,
  TestResult,
  JobPosting,
  JobPoster,
  JobPost,
  Application,
  JobDescription,
  ApiResponse,
} = require('../models/sequelize');
const { weekKey } = require('../utils/date');
const { resolveForUser, upsertIdentities } = require('../services/identityService');
const { groupPipelineRows } = require('../utils/groupCandidates');

exports.recruiter = async (req, res, next) => {
  try {
    const { range = '30d', from, to, q } = req.query;
    const now = new Date();
    let since = null;
    let until = now;
    if (from || to) {
      since = from ? new Date(from) : null;
      until = to ? new Date(to) : now;
    } else if (range !== 'all') {
      const days = range === '7d' ? 7 : range === '90d' ? 90 : range === '365d' ? 365 : 30;
      since = new Date(now.getTime() - days * 86400000);
    }
    const inRange = (d) => { if (!d) return false; const t = new Date(d).getTime(); if (since && t < since.getTime()) return false; if (until && t > until.getTime()) return false; return true; };

    const userId = req.user.id;

    const scheduledTests = await ScheduledTest.findAll({ where: { userId } });
    const decisions = await CandidateDecision.findAll({ where: { decidedById: userId } });
    const testResults = await TestResult.findAll();

    // Many JobDescription.title values are the raw uploaded filename
    // ("AI_Intern_Job_Description.pdf", "resume.docx.pdf"). Present a readable role
    // label: drop file extension(s), turn separators into spaces, collapse whitespace.
    const prettyTitle = (t) => {
      let s = String(t || '').trim();
      while (/\.(pdf|docx?|txt|rtf)$/i.test(s)) s = s.replace(/\.(pdf|docx?|txt|rtf)$/i, '');
      return s.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'N/A';
    };

    const jdIds = [...new Set(scheduledTests.map((st) => st.jobDescriptionId).filter(Boolean))];
    const jds = jdIds.length ? await JobDescription.findAll({ where: { id: { [Op.in]: jdIds } }, attributes: ['id', 'title'] }) : [];
    const jdTitleById = {};
    jds.forEach((jd) => { jdTitleById[String(jd.id)] = prettyTitle(jd.title); });

    const decBySession = {};
    decisions.forEach((d) => { decBySession[String(d.assessmentSessionId)] = d; });
    const trBySession = {};
    const trByEmail = {};
    testResults.forEach((tr) => { if (tr.assessmentSessionId) trBySession[String(tr.assessmentSessionId)] = tr; if (tr.candidateEmail) trByEmail[(tr.candidateEmail || '').toLowerCase()] = tr; });

    // Matched-resume pool: the count the "All Candidates" page shows (one row per
    // resume × JD match). Reported alongside the pipeline count so the two pages
    // reconcile — they measure different things, not the same thing inconsistently.
    let matchedResumes = 0;
    try { matchedResumes = await ApiResponse.count({ where: { userId } }); } catch (e) { }

    let jobsPosted = 0;
    try { jobsPosted += await JobPosting.count({ where: { userId } }); } catch (e) { }
    const poster = await JobPoster.findOne({ where: { email: req.user.email } });
    let applications = [];
    if (poster) {
      const jobs = await JobPost.findAll({ where: { postedById: poster.id } });
      jobsPosted += jobs.length;
      const jobMap = {};
      jobs.forEach((j) => { jobMap[String(j.id)] = j; });
      const apps = await Application.findAll({ where: { jobId: { [Op.in]: jobs.map((j) => j.id) } } });
      applications = apps.map((a) => ({
        id: 'app_' + a.id, name: a.candidateName || a.candidateEmail, email: (a.candidateEmail || '').toLowerCase(),
        jobTitle: prettyTitle(jobMap[String(a.jobId)]?.title) || 'N/A', stage: 'applied', status: 'applied', score: null,
        scheduledAt: a.appliedAt, interviewedAt: null, decidedAt: null, tatDays: null, source: 'job-application',
      }));
    }

    const rows = [];
    for (const st of scheduledTests) {
      const sid = String(st.assessmentSessionId || '');
      const email = (st.candidateEmail || '').toLowerCase();
      const dec = decBySession[sid];
      const tr = trBySession[sid] || trByEmail[email];
      const completed = st.status === 'completed' || !!st.completedAt || !!tr;
      const scheduledAt = st.createdAt || st.scheduledDateTime;
      const decidedAt = dec ? (dec.decidedAt || dec.createdAt) : null;
      let stage = 'scheduled';
      if (dec && dec.decision && dec.decision !== 'pending') stage = 'decided';
      else if (completed) stage = 'interviewed';
      const status = dec ? dec.decision : (completed ? 'interviewed' : (st.status || 'scheduled'));
      const tatDays = (decidedAt && scheduledAt) ? Math.max(0, Math.round((new Date(decidedAt) - new Date(scheduledAt)) / 86400000)) : null;
      rows.push({
        id: 'st_' + st.id, name: st.candidateName || st.candidateEmail, email,
        jobTitle: jdTitleById[String(st.jobDescriptionId)] || 'N/A', stage, status,
        // TestResults are written by two paths that disagree on the field: the MCQ path
        // sets `score` and leaves `combinedScore` null; the voice/combined path sets
        // `combinedScore` and leaves `score` 0. Prefer combinedScore, fall back to score,
        // so the KPI is non-zero whenever any result exists.
        score: (typeof tr?.combinedScore === 'number') ? tr.combinedScore
             : (typeof tr?.score === 'number') ? tr.score : null,
        scheduledAt, interviewedAt: st.completedAt || (tr ? tr.submittedAt : null), decidedAt, tatDays, source: 'ai-interview',
      });
    }

    const seen = new Set(rows.map((r) => r.email).filter(Boolean));
    for (const a of applications) {
      if (a.email && seen.has(a.email)) continue;
      if (a.email) seen.add(a.email);
      rows.push(a);
    }

    const timeFiltered = (since || from || to) ? rows.filter((r) => inRange(r.scheduledAt || r.decidedAt)) : rows;
    const ql = (q || '').trim().toLowerCase();
    const finalRows = ql ? timeFiltered.filter((r) => (r.name || '').toLowerCase().includes(ql) || (r.email || '').includes(ql) || (r.jobTitle || '').toLowerCase().includes(ql)) : timeFiltered;

    // Fold duplicate candidates (repeat tests, typo emails) into canonical identities.
    const identityLeaves = finalRows.map((r) => ({ email: r.email, name: r.name, activity: 2 }));
    try { await upsertIdentities(userId, identityLeaves); } catch (e) { /* non-fatal: fall back to ungrouped */ }
    const identityMap = await resolveForUser(userId).catch(() => new Map());
    const groupedCandidates = groupPipelineRows(finalRows, identityMap);

    const selected = finalRows.filter((r) => r.status === 'selected').length;
    const rejected = finalRows.filter((r) => r.status === 'rejected').length;
    const pending = finalRows.filter((r) => r.status === 'pending').length;
    const interviewsCompleted = finalRows.filter((r) => r.stage === 'interviewed' || r.stage === 'decided').length;
    const interviewsScheduled = finalRows.filter((r) => r.source === 'ai-interview').length;
    const totalCandidates = new Set(groupedCandidates.map((g) => g.id)).size;
    const decided = selected + rejected;
    const scored = finalRows.filter((r) => typeof r.score === 'number');
    const avgScore = scored.length ? Math.round(scored.reduce((a, b) => a + b.score, 0) / scored.length) : 0;
    const tats = finalRows.filter((r) => typeof r.tatDays === 'number');
    const avgTatDays = tats.length ? Math.round(tats.reduce((a, b) => a + b.tatDays, 0) / tats.length) : 0;

    const kpis = {
      jobsPosted, matchedResumes, totalCandidates, interviewsScheduled, interviewsCompleted,
      selected, rejected, pending,
      selectionRate: decided ? Math.round((selected / decided) * 100) : 0,
      offerRate: interviewsCompleted ? Math.round((selected / interviewsCompleted) * 100) : 0,
      avgScore, avgTatDays,
    };

    const funnel = [
      { key: 'candidates', label: 'In Pipeline', value: totalCandidates },
      { key: 'interviewed', label: 'Interviewed', value: interviewsCompleted },
      { key: 'decided', label: 'Evaluated', value: decided },
      { key: 'selected', label: 'Selected', value: selected },
    ];

    const spanDays = since ? Math.ceil((until - since) / 86400000) : 60;
    const useWeek = spanDays > 45;
    const bucketOf = (d) => (useWeek ? weekKey(d) : new Date(d).toISOString().slice(0, 10));
    const tsMap = {};
    finalRows.forEach((r) => {
      const d = r.interviewedAt || r.scheduledAt;
      if (!d) return;
      const k = bucketOf(d);
      tsMap[k] = tsMap[k] || { date: k, candidates: 0, interviews: 0, selected: 0 };
      tsMap[k].candidates += 1;
      if (r.stage === 'interviewed' || r.stage === 'decided') tsMap[k].interviews += 1;
      if (r.status === 'selected') tsMap[k].selected += 1;
    });
    const timeseries = Object.values(tsMap).sort((a, b) => (a.date < b.date ? -1 : 1));

    const jobAgg = {};
    finalRows.forEach((r) => { const t = r.jobTitle || 'N/A'; jobAgg[t] = (jobAgg[t] || 0) + 1; });
    const byJob = Object.entries(jobAgg).map(([title, count]) => ({ title, count })).sort((a, b) => b.count - a.count).slice(0, 8);

    res.json({ range, since, until, granularity: useWeek ? 'week' : 'day', kpis, funnel, timeseries, byJob, candidates: groupedCandidates });
  } catch (e) {
    console.error('Recruiter analytics error:', e);
    res.status(500).json({ error: 'Failed to build analytics' });
  }
};
