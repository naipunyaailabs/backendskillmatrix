const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const SqlModels = require('../models/sequelize');
const { Op } = require('sequelize');
const documentFileService = require('../services/documentFileService');
const { authenticateJWT } = require('../middleware/auth');

const router = express.Router();

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg',
      'image/png',
    ];
    if (allowedTypes.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Invalid file type. Only PDF, DOC, DOCX, JPG, and PNG files are allowed.'));
  },
});

const verifyDocumentCollectionOwnership = async (req, res, next) => {
  try {
    const { documentCollectionId } = req.params;
    const collection = await SqlModels.DocumentCollection.findByPk(documentCollectionId);
    if (!collection) return res.status(404).json({ success: false, error: 'Document collection not found' });
    if (req.user?.isAdmin) {
      req.documentCollection = collection;
      return next();
    }
    if (!collection.requestedById || collection.requestedById !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Access denied - You do not have permission to access this document collection' });
    }
    req.documentCollection = collection;
    next();
  } catch (error) {
    console.error('Error verifying document collection ownership:', error);
    res.status(500).json({ success: false, error: 'Internal server error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
};

const {
  getUserTemplates,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  getDefaultTemplate,
} = require('../services/documentTemplateService');

router.get('/', authenticateJWT, async (req, res) => {
  try {
    const where = req.user.isAdmin ? {} : { requestedById: req.user.id };
    const documentCollections = await SqlModels.DocumentCollection.findAll({
      where,
      include: [
        { model: SqlModels.User, as: 'requestedBy', attributes: ['fullName', 'email'] },
        { model: SqlModels.User, as: 'verifiedBy', attributes: ['fullName', 'email'] },
        { model: SqlModels.User, as: 'rejectedBy', attributes: ['fullName', 'email'] },
        { model: SqlModels.AssessmentSession, as: 'candidate', attributes: ['id', 'candidateEmail'] },
      ],
      order: [['createdAt', 'DESC']],
    });
    res.status(200).json({ success: true, data: documentCollections });
  } catch (error) {
    console.error('Error fetching document collections:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch document collections', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.post('/request', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, documentTypes, customMessage, template, requestedBy, candidateName, candidateEmail } = req.body;
    if (!candidateId || !assessmentSessionId || !documentTypes || !requestedBy) {
      return res.status(400).json({ success: false, error: 'Missing required fields: candidateId, assessmentSessionId, documentTypes, and requestedBy are required' });
    }

    let templateToUse = template;
    if (template && !['standard', 'formal', 'friendly'].includes(template)) {
      try {
        const userTemplate = await getTemplateById(template, requestedBy);
        if (!userTemplate) templateToUse = 'standard';
      } catch (error) {
        templateToUse = 'standard';
      }
    }

    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);
    const candidateNameToUse = candidateName || assessment?.candidateEmail || 'Candidate';
    const candidateEmailToUse = candidateEmail || assessment?.candidateEmail || '';

    const documentCollection = await SqlModels.DocumentCollection.create({
      candidateId,
      assessmentSessionId,
      requestedById: requestedBy,
      documentTypes,
      customMessage,
      template: templateToUse,
      status: 'requested',
      candidateName: candidateNameToUse,
      candidateEmail: candidateEmailToUse,
    });

    let emailSent = true;
    let emailError = null;
    try {
      const user = await SqlModels.User.findByPk(requestedBy);
      const { sendDocumentCollectionEmail } = require('../services/interviewService');
      await sendDocumentCollectionEmail({
        candidateName: candidateNameToUse,
        candidateEmail: candidateEmailToUse,
        companyName: user?.companyName || 'Your Company',
        documentTypes,
        customMessage,
        template: templateToUse,
        templateId: templateToUse !== 'standard' && templateToUse !== 'formal' && templateToUse !== 'friendly' ? templateToUse : undefined,
        userId: requestedBy,
        documentCollectionId: documentCollection.id,
      });
    } catch (err) {
      console.error('Error sending document collection email:', err);
      emailSent = false;
      emailError = err?.message || 'Unknown email error';
    }

    // The record is created either way, but the request only did its job if
    // the candidate's email actually went out — surface that instead of the
    // old behavior of swallowing send failures behind a false "success".
    res.status(201).json({
      success: true,
      message: emailSent
        ? 'Document collection request created successfully'
        : 'Document collection request created, but the notification email failed to send',
      emailSent,
      emailError: emailSent ? undefined : emailError,
      data: documentCollection,
    });
  } catch (error) {
    console.error('Error requesting documents:', error);
    res.status(500).json({ success: false, error: 'Failed to create document collection request', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.post('/upload', upload.array('documents'), async (req, res) => {
  try {
    const { documentCollectionId, candidateName, candidateEmail } = req.body;
    const files = req.files;
    if (!documentCollectionId) return res.status(400).json({ success: false, error: 'documentCollectionId is required' });
    if (!files || files.length === 0) return res.status(400).json({ success: false, error: 'No documents uploaded' });

    const maxSize = 10 * 1024 * 1024;
    for (const file of files) {
      if (file.size > maxSize) return res.status(400).json({ success: false, error: `File ${file.originalname} exceeds 10MB limit` });
    }

    const documentCollection = await SqlModels.DocumentCollection.findByPk(documentCollectionId);
    if (!documentCollection) return res.status(404).json({ success: false, error: 'Document collection record not found' });
    if (documentCollection.status === 'uploaded' || documentCollection.status === 'verified') {
      return res.status(400).json({ success: false, error: 'Documents have already been uploaded for this collection' });
    }

    if (candidateName) documentCollection.candidateName = candidateName;
    if (candidateEmail) documentCollection.candidateEmail = candidateEmail;

    const interviewService = require('../services/interviewService');
    const uploadedDocuments = [];

    const fileGroups = {};
    files.forEach((file, index) => {
      const documentType = documentCollection.documentTypes[index % documentCollection.documentTypes.length];
      if (!fileGroups[documentType]) fileGroups[documentType] = [];
      fileGroups[documentType].push(file);
    });

    for (const [documentType, typeFiles] of Object.entries(fileGroups)) {
      for (const file of typeFiles) {
        const fileExtension = file.originalname.split('.').pop();
        const timestamp = Date.now();
        const candidateIdentifier = documentCollection.candidateName || documentCollection.candidateEmail || documentCollectionId;
        const safeCandidateName = candidateIdentifier.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 50);
        const safeDocumentType = documentType.replace(/[^a-zA-Z0-9]/g, '_');
        const formattedDate = new Date().toISOString().split('T')[0];
        const s3Key = `candidate-documents/${formattedDate}/${safeCandidateName}/${safeDocumentType}/${timestamp}_${file.originalname}`;

        await interviewService.uploadToS3(file.buffer, s3Key, file.mimetype);

        uploadedDocuments.push({
          name: file.originalname,
          s3Key,
          type: file.mimetype,
          size: file.size,
          uploadedAt: new Date(),
        });
      }
    }

    documentCollection.documents = uploadedDocuments;
    documentCollection.status = 'uploaded';
    documentCollection.uploadedAt = new Date();
    await documentCollection.save();

    res.status(200).json({ success: true, message: 'Documents uploaded successfully', data: { documentCollectionId, documents: uploadedDocuments } });
  } catch (error) {
    console.error('Error uploading documents:', error);
    res.status(500).json({ success: false, error: 'Failed to upload documents', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

// Public — candidates reach this from an emailed link with no login session.
// The UUID itself is the access token, so no ownership/auth check here.
router.get('/:documentCollectionId', async (req, res) => {
  try {
    const documentCollection = await SqlModels.DocumentCollection.findByPk(req.params.documentCollectionId);
    if (!documentCollection) return res.status(404).json({ success: false, error: 'Document collection not found' });
    res.status(200).json({ success: true, data: documentCollection });
  } catch (error) {
    console.error('Error fetching document collection:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch document collection', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.get('/:documentCollectionId/documents/:documentIndex', authenticateJWT, verifyDocumentCollectionOwnership, async (req, res) => {
  try {
    const { documentCollectionId, documentIndex } = req.params;
    const { view, bulk } = req.query;
    const documentCollection = req.documentCollection;

    if (bulk === 'true') {
      const mode = view === 'true' ? 'view' : 'download';
      const bulkResult = await documentFileService.generateBulkUrls(documentCollection.documents, mode);
      return res.json({ success: true, mode, documentCollectionId, ...bulkResult });
    }

    const documentIndexNum = parseInt(documentIndex);
    if (isNaN(documentIndexNum) || documentIndexNum < 0 || documentIndexNum >= documentCollection.documents.length) {
      return res.status(400).json({ success: false, error: 'Invalid document index', details: { provided: documentIndex, availableRange: `0-${documentCollection.documents.length - 1}` } });
    }

    const document = documentCollection.documents[documentIndexNum];

    let result;
    if (view === 'true') {
      result = await documentFileService.generateEnhancedViewUrl(document.s3Key, document.name, document.type);
    } else {
      result = await documentFileService.generateDownloadUrl(document.s3Key, document.name);
    }

    const responseData = {
      success: true,
      documentCollectionId,
      documentIndex: documentIndexNum,
      document: { name: document.name, type: document.type, size: document.size, uploadedAt: document.uploadedAt },
      url: result.primaryUrl || result.url,
      mode: result.mode || (view === 'true' ? 'view' : 'download'),
      filename: result.filename || document.name,
      expiresIn: result.expiresIn,
    };
    if (result.fallbackUrl) responseData.fallbackUrl = result.fallbackUrl;
    if (result.preferredStrategy) responseData.preferredStrategy = result.preferredStrategy;
    if (result.strategies) responseData.strategies = result.strategies;
    if (result.mimeType) responseData.mimeType = result.mimeType;

    return res.json(responseData);
  } catch (error) {
    console.error('Error accessing document:', error);
    return res.status(500).json({ success: false, error: 'Failed to access document', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.put('/:documentCollectionId/verify', authenticateJWT, verifyDocumentCollectionOwnership, async (req, res) => {
  try {
    const { verifiedBy, verificationNotes } = req.body;
    const documentCollection = req.documentCollection;
    documentCollection.status = 'verified';
    documentCollection.verifiedAt = new Date();
    documentCollection.verifiedById = verifiedBy;
    documentCollection.verificationNotes = verificationNotes;
    await documentCollection.save();
    res.status(200).json({ success: true, message: 'Documents verified successfully', data: documentCollection });
  } catch (error) {
    console.error('Error verifying documents:', error);
    res.status(500).json({ success: false, error: 'Failed to verify documents', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.put('/:documentCollectionId/reject', authenticateJWT, verifyDocumentCollectionOwnership, async (req, res) => {
  try {
    const { rejectedBy, rejectionReason } = req.body;
    const documentCollection = req.documentCollection;
    documentCollection.status = 'rejected';
    documentCollection.rejectedAt = new Date();
    documentCollection.rejectedById = rejectedBy;
    documentCollection.rejectionReason = rejectionReason;
    await documentCollection.save();
    res.status(200).json({ success: true, message: 'Documents rejected successfully', data: documentCollection });
  } catch (error) {
    console.error('Error rejecting documents:', error);
    res.status(500).json({ success: false, error: 'Failed to reject documents', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

// Template Management Routes
router.get('/templates', authenticateJWT, async (req, res) => {
  try {
    const templates = await getUserTemplates(req.user.id);
    res.status(200).json({ success: true, data: templates });
  } catch (error) {
    console.error('Error fetching templates:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch templates', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.post('/templates', authenticateJWT, async (req, res) => {
  try {
    const template = await createTemplate(req.body, req.user.id);
    res.status(201).json({ success: true, message: 'Template created successfully', data: template });
  } catch (error) {
    console.error('Error creating template:', error);
    res.status(500).json({ success: false, error: 'Failed to create template', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.put('/templates/:templateId', authenticateJWT, async (req, res) => {
  try {
    const template = await updateTemplate(req.params.templateId, req.body, req.user.id);
    if (!template) return res.status(404).json({ success: false, error: 'Template not found' });
    res.status(200).json({ success: true, message: 'Template updated successfully', data: template });
  } catch (error) {
    console.error('Error updating template:', error);
    res.status(500).json({ success: false, error: 'Failed to update template', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.delete('/templates/:templateId', authenticateJWT, async (req, res) => {
  try {
    const result = await deleteTemplate(req.params.templateId, req.user.id);
    if (!result) return res.status(404).json({ success: false, error: 'Template not found' });
    res.status(200).json({ success: true, message: 'Template deleted successfully' });
  } catch (error) {
    console.error('Error deleting template:', error);
    res.status(500).json({ success: false, error: 'Failed to delete template', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.get('/:documentCollectionId/verify-files', authenticateJWT, verifyDocumentCollectionOwnership, async (req, res) => {
  try {
    const verificationResult = await documentFileService.verifyDocumentCollection(req.params.documentCollectionId);
    return res.json({ success: true, verification: verificationResult, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Error verifying document files:', error);
    return res.status(500).json({ success: false, error: 'Failed to verify document files', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

router.get('/:documentCollectionId/bulk-urls', authenticateJWT, verifyDocumentCollectionOwnership, async (req, res) => {
  try {
    const { mode = 'view' } = req.query;
    const documentCollection = req.documentCollection;
    const bulkResult = await documentFileService.generateBulkUrls(documentCollection.documents, mode);
    return res.json({ success: true, documentCollectionId: req.params.documentCollectionId, candidateName: documentCollection.candidateName, ...bulkResult, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Error generating bulk URLs:', error);
    return res.status(500).json({ success: false, error: 'Failed to generate bulk document URLs', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
});

module.exports = router;
