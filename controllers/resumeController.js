const { Op } = require('sequelize');
const JSZip = require('jszip');
const { Resume } = require('../models/sequelize');
const { storageService, getS3ReadStream, streamToBuffer, uploadToS3 } = require('../utils/storage');

exports.getResume = async (req, res, next) => {
  try {
    const { resumeId } = req.params;

    const resume = await Resume.findByPk(resumeId);
    if (!resume) return res.status(404).json({ error: 'Resume not found' });
    if (!resume.s3Key) return res.status(404).json({ error: 'Resume file not found in storage' });

    const url = await storageService.getSignedViewUrl(resume.s3Key, resume.filename);

    res.json({ success: true, url, filename: resume.filename });
  } catch (error) {
    console.error('Error retrieving resume:', error);
    let errorMessage = 'Failed to retrieve resume';
    if (error.name === 'NoSuchKey') errorMessage = 'Resume file not found in storage';
    else if (error.name === 'AccessDenied') errorMessage = 'Access to resume denied';
    res.status(500).json({ success: false, error: errorMessage });
  }
};

exports.bulkDownload = async (req, res, next) => {
  try {
    const { resumeIds, candidates } = req.body;

    if (!resumeIds || !Array.isArray(resumeIds) || resumeIds.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or empty resume IDs provided' });
    }
    if (resumeIds.length > 50) {
      return res.status(400).json({ success: false, error: 'Maximum 50 resumes can be downloaded at once' });
    }

    const resumes = await Resume.findAll({ where: { id: { [Op.in]: resumeIds }, userId: req.user.id } });

    if (resumes.length === 0) {
      return res.status(404).json({ success: false, error: 'No accessible resumes found' });
    }

    const zip = new JSZip();
    let successCount = 0;
    let failureCount = 0;
    const downloadResults = [];

    for (let i = 0; i < resumes.length; i++) {
      const resume = resumes[i];
      try {
        const { stream } = await getS3ReadStream(resume.s3Key);
        const buffer = await streamToBuffer(stream);

        const candidateInfo = candidates?.find(c =>
          c.resumeId === resume.id
        );

        const safeName = candidateInfo?.name
          ? candidateInfo.name.replace(/[^a-zA-Z0-9]/g, '_')
          : `Candidate_${i + 1}`;
        const fileExt = resume.filename ? resume.filename.split('.').pop() || 'pdf' : 'pdf';
        const zipFilename = candidateInfo?.matchingPercentage
          ? `${safeName}_${candidateInfo.matchingPercentage}%.${fileExt}`
          : `${safeName}.${fileExt}`;

        zip.file(zipFilename, buffer);
        successCount++;
        downloadResults.push({ resumeId: resume.id, filename: resume.filename, zipFilename, success: true });
      } catch (error) {
        failureCount++;
        downloadResults.push({ resumeId: resume.id, filename: resume.filename, success: false, error: error.message });
      }
    }

    if (successCount === 0) {
      return res.status(500).json({ success: false, error: 'Failed to process any resumes', details: downloadResults });
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const zipKey = `bulk-downloads/${req.user.id}/${Date.now()}_resumes.zip`;
    await uploadToS3(zipBuffer, zipKey, 'application/zip');

    const downloadUrl = await storageService.getSignedDownloadUrl(zipKey, `bulk_resumes_${new Date().toISOString().split('T')[0]}.zip`, 3600);

    res.json({
      success: true, downloadUrl,
      summary: { total: resumeIds.length, successful: successCount, failed: failureCount }
    });
  } catch (error) {
    console.error('Bulk download failed:', error);
    res.status(500).json({ success: false, error: 'Failed to create bulk download' });
  }
};
