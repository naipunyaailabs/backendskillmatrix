const { PDFDocument } = require('pdf-lib');
const storageService = require('./storageService');
const SqlModels = require('../models/sequelize');

async function uploadToS3(fileData, key, contentType) {
  return storageService.upload(key, fileData, contentType);
}

async function downloadPDFFromS3(s3Key) {
  try {
    console.log(`📥 [MERGED PDF] Downloading PDF from Blob storage: ${s3Key}`);
    const { stream } = await storageService.getReadStream(s3Key);
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    console.log(`✅ [MERGED PDF] Downloaded PDF: ${s3Key}, Size: ${buffer.length} bytes`);
    return buffer;
  } catch (error) {
    console.error(`❌ [MERGED PDF] Error downloading PDF from Blob storage: ${s3Key}`, error);
    throw new Error(`Failed to download PDF: ${error.message}`);
  }
}

// Builds the candidate pack the hiring manager receives: CV + assessment report
// + the job description they are being measured against (client item 8).
//
// jdBuffer is optional — a JD that is missing or unreadable must degrade to the
// original two-document pack rather than failing the whole merge, since the pack
// is still useful without it.
async function mergePDFs(resumeBuffer, reportBuffer, metadata, jdBuffer = null) {
  try {
    console.log('🔄 [MERGED PDF] Starting PDF merge process...');
    const mergedPdf = await PDFDocument.create();
    mergedPdf.setTitle(`${metadata.candidateEmail} - Complete Assessment Package`);
    mergedPdf.setSubject(`Resume and Assessment Report for ${metadata.jobTitle}`);
    mergedPdf.setCreator('SkillMatrix - Merged Document Service');
    mergedPdf.setProducer('SkillMatrix Assessment Platform');
    mergedPdf.setCreationDate(new Date());

    console.log('📄 [MERGED PDF] Loading resume PDF...');
    const resumePdf = await PDFDocument.load(resumeBuffer);
    const resumePages = await mergedPdf.copyPages(resumePdf, resumePdf.getPageIndices());
    resumePages.forEach((page) => mergedPdf.addPage(page));
    console.log(`✅ [MERGED PDF] Added ${resumePages.length} resume pages`);

    console.log('📊 [MERGED PDF] Loading report PDF...');
    const reportPdf = await PDFDocument.load(reportBuffer);
    const reportPages = await mergedPdf.copyPages(reportPdf, reportPdf.getPageIndices());
    reportPages.forEach((page) => mergedPdf.addPage(page));
    console.log(`✅ [MERGED PDF] Added ${reportPages.length} report pages`);

    if (jdBuffer) {
      try {
        console.log('📋 [MERGED PDF] Loading job description PDF...');
        const jdPdf = await PDFDocument.load(jdBuffer);
        const jdPages = await mergedPdf.copyPages(jdPdf, jdPdf.getPageIndices());
        jdPages.forEach((page) => mergedPdf.addPage(page));
        console.log(`✅ [MERGED PDF] Added ${jdPages.length} job description pages`);
      } catch (jdErr) {
        // Never fail the pack over the JD — CV + report still stand alone.
        console.warn('⚠️ [MERGED PDF] Job description could not be merged, continuing without it:', jdErr.message);
      }
    }

    const mergedPdfBuffer = await mergedPdf.save();
    console.log(`🎯 [MERGED PDF] Merge completed. Final size: ${mergedPdfBuffer.length} bytes`);
    return mergedPdfBuffer;
  } catch (error) {
    console.error('❌ [MERGED PDF] Error merging PDFs:', error);
    throw new Error(`PDF merge failed: ${error.message}`);
  }
}

async function generateMergedPDF(assessmentSessionId, userId) {
  let mergedDoc = null;

  try {
    console.log(`🚀 [MERGED PDF] Starting merged PDF generation for session: ${assessmentSessionId}`);

    const session = await SqlModels.AssessmentSession.findByPk(assessmentSessionId);
    if (!session) {
      throw new Error('Assessment session not found');
    }

    const [resume, report, jobDescription] = await Promise.all([
      session.resumeId ? SqlModels.Resume.findByPk(session.resumeId) : null,
      SqlModels.Report.findOne({ where: { assessmentSessionId } }),
      session.jobDescriptionId ? SqlModels.JobDescription.findByPk(session.jobDescriptionId) : null
    ]);

    if (!resume || !resume.s3Key) {
      throw new Error('Resume not found for this session');
    }
    if (!report || !report.s3Key) {
      throw new Error('Assessment report not found for this session');
    }

    const existingMerged = await SqlModels.MergedDocument.findOne({
      where: { assessmentSessionId, status: 'completed' }
    });

    if (existingMerged) {
      console.log(`✅ [MERGED PDF] Merged document already exists: ${existingMerged.id}`);
      return {
        success: true,
        mergedDocumentId: existingMerged.id,
        s3Key: existingMerged.s3Key,
        filename: existingMerged.filename,
        existed: true
      };
    }

    const candidateEmail = session.candidateEmail;
    const timestamp = Date.now();
    const filename = `merged_${candidateEmail.replace(/[^a-zA-Z0-9]/g, '_')}_${timestamp}.pdf`;
    const s3Key = `merged-resumes/${userId}/${filename}`;

    mergedDoc = await SqlModels.MergedDocument.create({
      assessmentSessionId,
      resumeId: resume.id,
      reportId: report.id,
      s3Key,
      filename,
      userId,
      candidateEmail,
      jobTitle: session.jobTitle,
      status: 'generating'
    });
    console.log(`📝 [MERGED PDF] Created merged document record: ${mergedDoc.id}`);

    console.log('📥 [MERGED PDF] Downloading source documents...');
    const [resumeBuffer, reportBuffer, jdBuffer] = await Promise.all([
      downloadPDFFromS3(resume.s3Key),
      downloadPDFFromS3(report.s3Key),
      // The JD completes the pack the hiring manager reviews. Optional by
      // design: older sessions may have no JD, and it must not block the merge.
      jobDescription?.s3Key
        ? downloadPDFFromS3(jobDescription.s3Key).catch((e) => {
            console.warn('⚠️ [MERGED PDF] Could not download job description:', e.message);
            return null;
          })
        : Promise.resolve(null),
    ]);

    const mergedBuffer = await mergePDFs(resumeBuffer, reportBuffer, {
      candidateEmail,
      jobTitle: session.jobTitle
    }, jdBuffer);

    console.log(`📤 [MERGED PDF] Uploading merged PDF to S3: ${s3Key}`);
    await uploadToS3(mergedBuffer, s3Key, 'application/pdf');

    await mergedDoc.update({ fileSize: mergedBuffer.length, status: 'completed' });

    console.log(`🎉 [MERGED PDF] Successfully generated merged PDF: ${mergedDoc.id}`);

    return {
      success: true,
      mergedDocumentId: mergedDoc.id,
      s3Key,
      filename,
      fileSize: mergedBuffer.length,
      created: true
    };

  } catch (error) {
    console.error(`❌ [MERGED PDF] Error generating merged PDF for session ${assessmentSessionId}:`, error);

    if (mergedDoc) {
      try {
        await mergedDoc.update({ status: 'failed' });
      } catch (updateError) {
        console.error('❌ [MERGED PDF] Error updating failed status:', updateError);
      }
    }

    throw error;
  }
}

async function getMergedDocuments(userId, options = {}) {
  try {
    const { page = 1, limit = 20, status = 'completed' } = options;

    const where = { userId };
    if (status !== 'all') {
      where.status = status;
    }

    const mergedDocs = await SqlModels.MergedDocument.findAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: limit * 1,
      offset: (page - 1) * limit
    });

    const total = await SqlModels.MergedDocument.count({ where });

    return {
      documents: mergedDocs,
      pagination: {
        current: page,
        pages: Math.ceil(total / limit),
        total
      }
    };
  } catch (error) {
    console.error('❌ [MERGED PDF] Error getting merged documents:', error);
    throw error;
  }
}

async function deleteMergedDocument(mergedDocumentId, userId) {
  try {
    const mergedDoc = await SqlModels.MergedDocument.findOne({
      where: { id: mergedDocumentId, userId }
    });

    if (!mergedDoc) {
      throw new Error('Merged document not found or access denied');
    }

    await SqlModels.MergedDocument.destroy({ where: { id: mergedDocumentId } });

    console.log(`🗑️ [MERGED PDF] Deleted merged document: ${mergedDocumentId}`);
    return true;
  } catch (error) {
    console.error('❌ [MERGED PDF] Error deleting merged document:', error);
    throw error;
  }
}

module.exports = {
  MergedDocument: SqlModels.MergedDocument,
  generateMergedPDF,
  getMergedDocuments,
  deleteMergedDocument,
  mergePDFs,
  downloadPDFFromS3
};
