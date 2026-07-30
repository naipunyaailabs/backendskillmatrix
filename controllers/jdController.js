const axios = require('axios');
const FormData = require('form-data');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { v4: uuidv4 } = require('uuid');
const {
  JobDescription,
  ApiResponse,
  JobPosting,
  AssessmentSession,
  ScheduledTest,
} = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { uploadToS3, storageService } = require('../utils/storage');
const { parseJdMeta } = require('../utils/jdMeta');

exports.list = async (req, res, next) => {
  try {
    const jds = await JobDescription.findAll({
      where: { userId: req.user.id },
      order: [['uploadedAt', 'DESC']],
      attributes: ['id', 'title', 'filename', 'uploadedAt'],
    });
    // Expose `_id` alongside `id` — the frontend still keys off the legacy Mongo field.
    res.status(200).json(jds.map((jd) => ({ ...jd.toJSON(), _id: jd.id })));
  } catch (error) {
    console.error('Error fetching JDs:', error);
    res.status(500).json({ error: 'Failed to fetch job descriptions' });
  }
};

exports.getById = async (req, res, next) => {
  try {
    const jd = await JobDescription.findByPk(req.params.jobDescriptionId);
    if (!jd) return res.status(404).json({ error: 'Job description not found.' });
    // ?download=1 must force a Content-Disposition: attachment link, not just
    // reopen the same inline-view URL the "View" button already uses.
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    const url = wantsDownload
      ? await storageService.getSignedDownloadUrl(jd.s3Key, jd.filename)
      : await storageService.getSignedViewUrl(jd.s3Key, jd.filename);
    res.status(200).json({ url });
  } catch (error) {
    console.error('Error retrieving JD:', error.message);
    res.status(500).json({ error: 'Failed to retrieve job description.' });
  }
};

exports.getContent = async (req, res, next) => {
  try {
    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ error: 'Job description not found' });

    // Stream straight out of storage. getSignedViewUrl() rewrites the host to
    // AZURE_STORAGE_PUBLIC_BLOB_ENDPOINT so the *browser* can reach it - that
    // host is not resolvable from inside this container, so fetching the signed
    // URL server-side dies with ECONNREFUSED.
    const { stream, contentLength, contentType } = await storageService.getReadStream(jd.s3Key);
    console.log(`[JD content] ${jd.id} -> streaming ${contentLength} bytes (${jd.s3Key})`);

    res.setHeader('Content-Type', contentType || 'application/pdf');
    if (contentLength) res.setHeader('Content-Length', contentLength);

    let sent = 0;
    stream.on('data', (chunk) => { sent += chunk.length; });
    stream.on('end', () => console.log(`[JD content] ${jd.id} -> sent ${sent}/${contentLength} bytes`));
    res.on('close', () => {
      if (!res.writableEnded) console.warn(`[JD content] ${jd.id} -> client aborted after ${sent} bytes`);
    });

    stream.on('error', (err) => {
      console.error('Error streaming JD content:', err);
      if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch JD content' });
      else res.destroy(err);
    });

    stream.pipe(res);
  } catch (error) {
    if (error.code === 'BlobNotFound' || error.statusCode === 404) {
      console.error('JD blob missing from storage:', req.params.id);
      return res.status(404).json({ error: 'Job description file is missing from storage' });
    }
    console.error('Error fetching JD content:', error);
    res.status(500).json({ error: 'Failed to fetch JD content' });
  }
};

exports.getDetails = async (req, res, next) => {
  try {
    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });
    res.json({
      success: true,
      details: {
        id: jd.id, title: jd.title, companyName: jd.companyName || '',
        location: jd.location || '', experience: jd.experience || '',
        employmentType: jd.employmentType || '', department: jd.department || '',
        skillsRequired: jd.skillsRequired || [],
        hiringManagerName: jd.hiringManagerName || '',
        hiringManagerEmail: jd.hiringManagerEmail || '',
        managerNotifyThreshold: jd.managerNotifyThreshold ?? null,
        kpiKra: jd.kpiKra || [],
        kpiKraGeneratedAt: jd.kpiKraGeneratedAt || null,
        salaryBand: {
          min: jd.salaryBandMin === null || jd.salaryBandMin === undefined ? null : Number(jd.salaryBandMin),
          max: jd.salaryBandMax === null || jd.salaryBandMax === undefined ? null : Number(jd.salaryBandMax),
        },
        hasParsedFields: !!(jd.companyName || jd.location || jd.experience || jd.employmentType || jd.department),
      },
    });
  } catch (error) {
    console.error('Error fetching JD details:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch JD details' });
  }
};

exports.updateTitle = async (req, res, next) => {
  try {
    const { title } = req.body;
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ error: 'Valid title is required' });
    }
    const [count] = await JobDescription.update({ title }, { where: { id: req.params.id } });
    if (!count) return res.status(404).json({ error: 'Job description not found' });
    const updatedJd = await JobDescription.findByPk(req.params.id);
    res.status(200).json(updatedJd);
  } catch (error) {
    console.error('Error updating JD title:', error);
    res.status(500).json({ error: 'Failed to update JD title' });
  }
};

// Generates KPIs/KRAs for a role from its job description (client item 3 —
// required at the offer-approval stage). Reuses the same LLM path as JD
// generation so there is one place where the provider/model is configured.
exports.generateKpiKra = async (req, res, next) => {
  try {
    if (!process.env.OPENROUTER_API_KEY && !process.env.GROQ_API_KEY) {
      return res.status(500).json({ success: false, error: 'AI not configured (set OPENROUTER_API_KEY or GROQ_API_KEY)' });
    }

    const { jdText, jobDescriptionId, title } = req.body;

    // Either raw text (straight after generating a JD) or an existing saved JD.
    let sourceText = jdText;
    let roleTitle = title;
    if (!sourceText && jobDescriptionId) {
      const jd = await JobDescription.findByPk(jobDescriptionId);
      if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });
      sourceText = jd.descriptionText;
      roleTitle = roleTitle || jd.title;
      if (!sourceText) {
        return res.status(400).json({
          success: false,
          error: 'This job description has no stored text to derive KPIs from. Regenerate it, or paste the text.',
        });
      }
    }
    if (!sourceText) return res.status(400).json({ success: false, error: 'jdText or jobDescriptionId is required' });

    const system = 'You are an experienced HR business partner. You translate job descriptions into measurable Key Result Areas (KRAs) and their Key Performance Indicators (KPIs). KPIs must be specific and measurable — include a number, percentage, frequency or deadline wherever possible. Never invent responsibilities that are not implied by the job description.';
    const userPrompt = `From the job description below, derive 4-6 Key Result Areas, each with 2-4 measurable KPIs.

Return PLAIN TEXT in exactly this shape, with no preamble and no markdown bold:
KRA: <area name>
- <measurable KPI>
- <measurable KPI>

KRA: <area name>
- <measurable KPI>

JOB TITLE: ${roleTitle || 'the role'}

JOB DESCRIPTION:
${sourceText}`;

    const raw = await groqChat(system, userPrompt, { temperature: 0.4, max_tokens: 1200 });
    if (!raw.trim()) return res.status(502).json({ success: false, error: 'AI returned an empty response' });

    const { parseKpiKra } = require('../utils/kpiParser');
    const kpiKra = parseKpiKra(raw);
    if (!kpiKra.length) {
      // Hand back the raw text so the recruiter is not left with nothing.
      return res.status(502).json({ success: false, error: 'Could not read KPIs from the AI response', raw });
    }

    // Persist immediately when generated against a saved JD.
    if (jobDescriptionId) {
      await JobDescription.update(
        { kpiKra, kpiKraGeneratedAt: new Date() },
        { where: { id: jobDescriptionId } }
      );
    }

    res.json({ success: true, kpiKra, raw });
  } catch (error) {
    console.error('KPI/KRA generate error:', error.response?.data || error.message);
    res.status(500).json({ success: false, error: 'Failed to generate KPIs/KRAs' });
  }
};

// Saves a hand-edited KPI/KRA set against a JD.
exports.updateKpiKra = async (req, res, next) => {
  try {
    const { kpiKra } = req.body;
    if (!Array.isArray(kpiKra)) {
      return res.status(400).json({ success: false, error: 'kpiKra must be an array of { kra, kpis }' });
    }

    const cleaned = kpiKra
      .filter((a) => a && typeof a.kra === 'string' && a.kra.trim())
      .map((a) => ({
        kra: a.kra.trim(),
        kpis: Array.isArray(a.kpis) ? a.kpis.filter((k) => typeof k === 'string' && k.trim()).map((k) => k.trim()) : [],
      }));

    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });

    await jd.update({ kpiKra: cleaned, kpiKraGeneratedAt: new Date() });
    res.json({ success: true, kpiKra: cleaned });
  } catch (error) {
    console.error('KPI/KRA update error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to save KPIs/KRAs' });
  }
};

// Sets / clears the compensation band for a role (client item 13). Advisory —
// offers outside it are flagged for approval, never blocked.
exports.updateSalaryBand = async (req, res, next) => {
  try {
    const { validateBand } = require('../utils/compBand');
    const band = validateBand(req.body || {});
    if (!band.ok) return res.status(400).json({ success: false, error: band.error });

    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });

    await jd.update({
      salaryBandMin: band.value ? band.value.min : null,
      salaryBandMax: band.value ? band.value.max : null,
    });

    res.json({ success: true, salaryBand: band.value || { min: null, max: null } });
  } catch (error) {
    console.error('Salary band update error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to save the compensation band' });
  }
};

// Assigns / clears the hiring manager on an existing JD. Separate from
// updateTitle so JDs created before this feature can be given a manager without
// regenerating them — otherwise every pre-existing role is permanently unable to
// route a candidate for review.
exports.updateHiringManager = async (req, res, next) => {
  try {
    const { hiringManagerName, hiringManagerEmail, managerNotifyThreshold } = req.body;
    const { resolveManagerRecipient, validateNotifyThreshold } = require('../utils/managerRouting');

    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });

    // An explicit empty email clears the assignment.
    let manager = { email: null, name: null };
    if (hiringManagerEmail && String(hiringManagerEmail).trim()) {
      const resolved = resolveManagerRecipient({ explicitEmail: hiringManagerEmail, explicitName: hiringManagerName });
      if (!resolved.ok) return res.status(400).json({ success: false, error: resolved.error });
      manager = resolved;
    }

    const threshold = validateNotifyThreshold(managerNotifyThreshold);
    if (!threshold.ok) return res.status(400).json({ success: false, error: threshold.error });

    await jd.update({
      hiringManagerName: manager.name,
      hiringManagerEmail: manager.email,
      managerNotifyThreshold: threshold.value,
    });

    res.json({
      success: true,
      hiringManager: {
        name: jd.hiringManagerName || '',
        email: jd.hiringManagerEmail || '',
        notifyThreshold: jd.managerNotifyThreshold ?? null,
      },
    });
  } catch (error) {
    console.error('Error updating hiring manager:', error.message);
    res.status(500).json({ success: false, error: 'Failed to update hiring manager' });
  }
};

exports.remove = async (req, res, next) => {
  try {
    const jd = await JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ error: 'Job description not found' });

    // Every FK pointing at JobDescriptions is NO_ACTION, so destroying a JD that
    // still has evaluations, postings, sessions or scheduled tests attached
    // raises a constraint violation. Check first and say what is blocking it,
    // rather than surfacing an opaque 500.
    const [evaluations, postings, sessions, scheduledTests] = await Promise.all([
      ApiResponse.count({ where: { jobDescriptionId: jd.id } }),
      JobPosting.count({ where: { jobDescriptionId: jd.id } }),
      AssessmentSession.count({ where: { jobDescriptionId: jd.id } }),
      ScheduledTest.count({ where: { jobDescriptionId: jd.id } }),
    ]);

    const blockers = { evaluations, postings, sessions, scheduledTests };
    const total = evaluations + postings + sessions + scheduledTests;
    if (total > 0) {
      const parts = Object.entries(blockers)
        .filter(([, n]) => n > 0)
        .map(([name, n]) => `${n} ${name}`);
      return res.status(409).json({
        error: `Cannot delete this job description: ${parts.join(', ')} still reference it.`,
        blockers,
      });
    }

    await jd.destroy();
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error deleting JD:', error);
    res.status(500).json({ error: 'Failed to delete JD' });
  }
};

exports.upload = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' });
    if (req.file.mimetype !== 'application/pdf') return res.status(400).json({ success: false, error: 'Only PDF files are allowed' });

    const baseName = (req.body.title || req.file.originalname.replace(/\.pdf$/i, '')).trim();
    const safeName = baseName.replace(/[^a-z0-9]+/gi, '_').slice(0, 60) || 'jd';
    const hash = calculateHash(req.file.buffer);

    let jdDoc = await JobDescription.findOne({ where: { hash } });
    if (!jdDoc) {
      const s3Key = `job_descriptions/uploaded_${Date.now()}_${safeName}.pdf`;
      await uploadToS3(req.file.buffer, s3Key, 'application/pdf');
      jdDoc = await JobDescription.create({
        title: baseName || req.file.originalname,
        s3Key,
        filename: req.file.originalname,
        hash,
        userId: req.user.id,
      });
    }

    res.json({ success: true, jobDescription: { id: jdDoc.id, title: jdDoc.title, filename: jdDoc.filename } });
  } catch (error) {
    console.error('JD upload error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to upload JD' });
  }
};

// Uses OpenRouter when a key is present, otherwise falls back to Groq. Both
// speak the OpenAI chat-completions shape, so only the URL, key and model differ.
async function groqChat(system, user, { temperature = 0.5, max_tokens = 1800 } = {}) {
  const useOpenRouter = !!process.env.OPENROUTER_API_KEY;
  const apiKey = useOpenRouter ? process.env.OPENROUTER_API_KEY : process.env.GROQ_API_KEY;
  const url = useOpenRouter
    ? `${process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1'}/chat/completions`
    : 'https://api.groq.com/openai/v1/chat/completions';
  const model = useOpenRouter
    ? (process.env.OPENROUTER_MODEL || 'openai/gpt-oss-120b')
    : (process.env.GROQ_MODEL || 'openai/gpt-oss-120b');

  const resp = await axios.post(
    url,
    { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature, max_tokens },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(useOpenRouter
          ? { 'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'https://skillmatrix.local', 'X-Title': 'SkillMatrix' }
          : {}),
      },
      timeout: 60000,
    }
  );
  return resp.data?.choices?.[0]?.message?.content || '';
}

function buildJdPdf(title, jdText) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const PAGE_W = doc.page.width;
    const PAGE_H = doc.page.height;
    const M = 50;
    const CW = PAGE_W - M * 2;
    const BRAND = '#2563eb';
    const DARK = '#0f172a';
    const GRAY = '#475569';

    const lines = String(jdText).split('\n').map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').replace(/\s+$/, ''));
    const metaKeys = ['Job Title', 'Company', 'Location', 'Employment Type', 'Department', 'Experience Required', 'Experience'];
    const headingWords = ['about the role', 'about the company', 'key responsibilities', 'responsibilities', 'required skills', 'skills & knowledge', 'required skills & knowledge', 'skills', 'good to have', 'nice to have', 'preferred', 'qualifications', 'education', 'requirements', 'what you', 'what we', 'benefits', 'perks', 'who we are', 'role overview'];
    const meta = {};
    const body = [];

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { body.push({ type: 'space' }); continue; }
      const kv = line.match(/^([A-Za-z /&]+):\s*(.+)$/);
      if (kv && metaKeys.some((k) => k.toLowerCase() === kv[1].trim().toLowerCase())) {
        meta[kv[1].trim()] = kv[2].trim(); continue;
      }
      if (/^[-•*]\s+/.test(line)) { body.push({ type: 'bullet', text: line.replace(/^[-•*]\s+/, '') }); continue; }
      const low = line.toLowerCase().replace(/:$/, '');
      const isHeading = headingWords.some((h) => low.startsWith(h)) ||
        (line.length < 46 && !/[.,]$/.test(line) && /^[A-Z]/.test(line) && line.split(' ').length <= 6 && body.length > 0);
      if (isHeading) { body.push({ type: 'heading', text: line.replace(/:$/, '') }); continue; }
      body.push({ type: 'para', text: line });
    }

    const headTitle = meta['Job Title'] || title;
    const company = meta['Company'] || '';
    doc.rect(0, 0, PAGE_W, 104).fill(BRAND);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text(headTitle, M, 30, { width: CW });
    if (company) doc.font('Helvetica').fontSize(12).fillColor('#dbeafe').text(company, M, doc.y + 2, { width: CW });

    let y = 122;
    let x = M;
    const chips = [];
    if (meta['Location']) chips.push(`Location: ${meta['Location']}`);
    if (meta['Employment Type']) chips.push(meta['Employment Type']);
    if (meta['Department']) chips.push(`Dept: ${meta['Department']}`);
    if (meta['Experience Required'] || meta['Experience']) chips.push(`Exp: ${meta['Experience Required'] || meta['Experience']}`);
    doc.font('Helvetica').fontSize(9.5);
    chips.forEach((c) => {
      const w = doc.widthOfString(c) + 18;
      if (x + w > PAGE_W - M) { x = M; y += 24; }
      doc.roundedRect(x, y, w, 18, 9).fill('#eff6ff');
      doc.fillColor('#1e40af').text(c, x + 9, y + 5);
      x += w + 8;
    });
    y += 34;
    doc.y = y;
    doc.x = M;

    for (const item of body) {
      if (doc.y > PAGE_H - 60) { doc.addPage({ margin: 0 }); doc.y = 50; doc.x = M; }
      if (item.type === 'space') { doc.moveDown(0.35); continue; }
      if (item.type === 'heading') {
        doc.moveDown(0.5);
        doc.font('Helvetica-Bold').fontSize(13).fillColor(DARK).text(item.text, M, doc.y, { width: CW });
        const ly = doc.y + 2;
        doc.moveTo(M, ly).lineTo(M + 42, ly).lineWidth(2.5).strokeColor(BRAND).stroke();
        doc.moveDown(0.5);
      } else if (item.type === 'bullet') {
        const by = doc.y;
        doc.circle(M + 3, by + 6, 1.8).fill(BRAND);
        doc.font('Helvetica').fontSize(10.5).fillColor(GRAY).text(item.text, M + 14, by, { width: CW - 14 });
        doc.moveDown(0.18);
      } else {
        doc.font('Helvetica').fontSize(10.5).fillColor(GRAY).text(item.text, M, doc.y, { width: CW, align: 'left' });
        doc.moveDown(0.25);
      }
    }

    doc.font('Helvetica').fontSize(8).fillColor('#94a3b8')
      .text('Generated with SkillMatrix AI', M, PAGE_H - 38, { width: CW, align: 'center' });
    doc.end();
  });
}

exports.generateJD = async (req, res, next) => {
  try {
    if (!process.env.OPENROUTER_API_KEY && !process.env.GROQ_API_KEY) {
      return res.status(500).json({ success: false, error: 'AI not configured (set OPENROUTER_API_KEY or GROQ_API_KEY)' });
    }

    const { roleType, jobFunction, company, location, experience, employmentType, skills, extra } = req.body;
    if (!roleType || !roleType.trim()) return res.status(400).json({ success: false, error: 'Role / title is required' });
    // No silent fallback to the recruiter's own account company — for an
    // agency/TA-practice user this role is very often being hired for a
    // client company, not for the account holder itself.
    if (!company || !company.trim()) return res.status(400).json({ success: false, error: 'Company is required' });
    const companyName = company.trim();

    // Recruiters routinely leave Function/Location/Experience sparse (or type
    // the role title itself into "Department" when nothing else fits, e.g.
    // "Department: Helper"). The model is the only thing that can turn a bare
    // "Hyderabad" / "1 year" / duplicated role name into something a hiring
    // manager can act on, so the prompt has to demand that explicitly rather
    // than let the model just echo back whatever was typed.
    const jobFunctionLooksLikeRoleTitle = jobFunction && roleType &&
      jobFunction.trim().toLowerCase() === roleType.trim().toLowerCase();
    const functionInstruction = (!jobFunction || jobFunctionLooksLikeRoleTitle)
      ? '(not given — infer a real functional department for this role, e.g. "Operations", "Warehouse & Logistics", "Facilities", "Housekeeping"; it must NOT be the same as the job title)'
      : jobFunction;

    const system = 'You are an expert HR copywriter. Write clear, professional, ATS-friendly job descriptions. ALWAYS include a Company name, a specific Location, Employment Type, a real functional Department, and a clear Experience requirement as plain text. Use clean section headings. Be realistic and concise.';
    const userPrompt = `Write a complete job description.
Role / Title: ${roleType}
Function / Department: ${functionInstruction}
Company: ${companyName}
Location: ${location || 'India (Hybrid)'}
Employment Type: ${employmentType || 'Full-Time'}
Experience: ${experience || '2-4 years'}
${skills ? `Key skills to emphasize: ${skills}` : ''}
${extra ? `Extra context: ${extra}` : ''}

Format as PLAIN TEXT (no markdown asterisks) with these sections in order:
Job Title:
Company:
Location: (be specific — if only a city was given, add the state/region, e.g. "Hyderabad, Telangana"; note Onsite/Hybrid/Remote if it can be reasonably inferred)
Employment Type:
Department: (a real functional department the role sits under — never just repeat the Job Title)
Experience Required: (a clear range, e.g. "1-2 years" — not a single bare number with no bound)
Skills: (a single line, comma-separated list of 6-12 CONCISE skill keywords or technologies ONLY — e.g. "Python, TensorFlow, PyTorch, AWS, NLP, Pandas" — no sentences, no descriptions)

About the Role
Key Responsibilities (use "- " bullets)
Required Skills (use "- " bullets)
Good to Have (use "- " bullets)
Education`;

    let jdText = await groqChat(system, userPrompt, { temperature: 0.5, max_tokens: 1800 });
    if (!jdText.trim()) return res.status(502).json({ success: false, error: 'AI returned an empty response' });

    jdText = jdText.replace(/^\s*(here is|here's|sure|certainly|below is)[^\n]*\n+/i, '').trim();
    res.json({ success: true, jdText, title: roleType.trim() });
  } catch (error) {
    console.error('JD generate error:', error.response?.data || error.message);
    res.status(500).json({ success: false, error: 'Failed to generate JD' });
  }
};

exports.saveJD = async (req, res, next) => {
  try {
    const { title, jdText, hiringManagerName, hiringManagerEmail, managerNotifyThreshold } = req.body;
    if (!title || !jdText) return res.status(400).json({ success: false, error: 'title and jdText are required' });

    // Hiring manager is optional at save time, but if given it must be usable —
    // an unsendable address here becomes a failed review request much later.
    const { resolveManagerRecipient, validateNotifyThreshold } = require('../utils/managerRouting');
    let manager = { email: null, name: null };
    if (hiringManagerEmail && String(hiringManagerEmail).trim()) {
      const resolved = resolveManagerRecipient({ explicitEmail: hiringManagerEmail, explicitName: hiringManagerName });
      if (!resolved.ok) return res.status(400).json({ success: false, error: resolved.error });
      manager = resolved;
    }

    const threshold = validateNotifyThreshold(managerNotifyThreshold);
    if (!threshold.ok) return res.status(400).json({ success: false, error: threshold.error });

    const pdfBuffer = await buildJdPdf(title, jdText);
    const safeName = String(title).replace(/[^a-z0-9]+/gi, '_').slice(0, 60) || 'jd';
    const s3Key = `job_descriptions/generated_${Date.now()}_${safeName}.pdf`;
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

    const hash = crypto.createHash('sha256').update(pdfBuffer.toString('base64') + Date.now() + uuidv4()).digest('hex');
    const parsed = parseJdMeta(jdText);
    const jdDoc = await JobDescription.create({
      title: String(title).trim(), s3Key, filename: `${safeName}.pdf`, hash, userId: req.user.id,
      companyName: parsed.companyName, location: parsed.location, experience: parsed.experience,
      employmentType: parsed.employmentType, department: parsed.department,
      skillsRequired: parsed.skillsRequired, descriptionText: jdText,
      hiringManagerName: manager.name, hiringManagerEmail: manager.email,
      managerNotifyThreshold: threshold.value,
    });

    res.json({ success: true, jobDescription: { id: jdDoc.id, title: jdDoc.title, filename: jdDoc.filename } });
  } catch (error) {
    console.error('JD save error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to save JD' });
  }
};
