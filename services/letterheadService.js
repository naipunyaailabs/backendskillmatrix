const { Op } = require('sequelize');
const { Letterhead } = require('../models/sequelize');
const storageService = require('./storageService');
const multer = require('multer');

/**
 * Letterhead Service
 * Handles uploading, storing, and retrieving company letterheads for offer letter generation
 */
class LetterheadService {
  constructor() {
    this.upload = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: 2 * 1024 * 1024 // 2MB limit
      },
      fileFilter: (req, file, cb) => {
        // Only allow PDF files
        if (file.mimetype === 'application/pdf') {
          cb(null, true);
        } else {
          cb(new Error('Only PDF files are allowed'));
        }
      }
    });
  }

  /**
   * Upload letterhead to Blob storage and save metadata to database
   * @param {Object} file - Multer file object
   * @param {string} companyId - Company ID
   * @returns {Promise<Object>} - Letterhead document
   */
  async uploadLetterhead(file, companyId) {
    try {
      console.log('📤 [LETTERHEAD] Uploading letterhead:', {
        originalName: file.originalname,
        size: file.size,
        companyId
      });

      // Validate inputs
      if (!file) {
        throw new Error('No file provided');
      }

      if (!companyId) {
        throw new Error('Company ID is required');
      }

      // Validate file size (2MB limit)
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('File size exceeds 2MB limit');
      }

      // Validate file type
      if (file.mimetype !== 'application/pdf') {
        throw new Error('Only PDF files are allowed');
      }

      // Validate file content (basic PDF header check)
      if (!file.buffer || file.buffer.length < 4) {
        throw new Error('Invalid file content');
      }

      // Check PDF header
      const header = file.buffer.subarray(0, 4).toString();
      if (header !== '%PDF') {
        throw new Error('File is not a valid PDF');
      }

      // Generate object key: letterheads/{company_id}/letterhead_{timestamp}_{name}.pdf
      const timestamp = Date.now();
      const fileName = `letterhead_${timestamp}_${file.originalname.replace(/\s+/g, '_')}`;
      const s3Key = `letterheads/${companyId}/${fileName}`;

      await storageService.upload(s3Key, file.buffer, file.mimetype);

      // Deactivate any existing letterhead for this company
      await Letterhead.update(
        { isActive: false },
        { where: { companyId: companyId, isActive: true } }
      );

      // Save letterhead metadata to database
      const letterhead = await Letterhead.create({
        companyId,
        fileName,
        originalName: file.originalname,
        s3Key,
        fileSize: file.size
      });

      console.log('✅ [LETTERHEAD] Letterhead uploaded successfully:', {
        letterheadId: letterhead.id,
        s3Key
      });

      return {
        ...letterhead.get({ plain: true }),
        id: letterhead.id
      };
    } catch (error) {
      console.error('❌ [LETTERHEAD] Error uploading letterhead:', error);
      throw new Error(`Failed to upload letterhead: ${error.message}`);
    }
  }

  /**
   * Get active letterhead for a company
   * @param {string} companyId - Company ID
   * @returns {Promise<Object|null>} - Active letterhead or null
   */
  async getActiveLetterhead(companyId) {
    try {
      console.log('🔍 [LETTERHEAD] Looking for active letterhead for company:', companyId);

      const letterhead = await Letterhead.findOne({
        where: {
          companyId,
          isActive: true
        },
        order: [['uploadedAt', 'DESC']]
      });

      console.log('📊 [LETTERHEAD] Letterhead lookup result:', {
        found: !!letterhead,
        letterheadId: letterhead?.id,
        s3Key: letterhead?.s3Key,
        companyId: letterhead?.companyId
      });

      return letterhead;
    } catch (error) {
      console.error('❌ [LETTERHEAD] Error getting active letterhead:', error);
      throw new Error(`Failed to get active letterhead: ${error.message}`);
    }
  }

  /**
   * Generate signed URL for letterhead preview
   * @param {string} s3Key - Object key of the letterhead
   * @returns {Promise<string>} - Signed URL
   */
  async generatePreviewUrl(s3Key) {
    try {
      return await storageService.getSignedViewUrl(s3Key, undefined, 'application/pdf', 3600);
    } catch (error) {
      console.error('❌ [LETTERHEAD] Error generating preview URL:', error);
      throw new Error(`Failed to generate preview URL: ${error.message}`);
    }
  }

  /**
   * Get multer upload middleware
   * @returns {Function} - Multer upload middleware
   */
  getUploadMiddleware() {
    return this.upload.single('letterhead');
  }

  /**
   * Delete old letterheads to prevent storage buildup
   * @param {string} companyId - Company ID
   * @param {number} daysOld - Delete letterheads older than this many days
   * @returns {Promise<Object>} - Deletion result
   */
  async cleanupOldLetterheads(companyId, daysOld = 30) {
    try {
      console.log(`🧹 [LETTERHEAD] Cleaning up letterheads older than ${daysOld} days for company:`, companyId);

      const cutoffDate = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);

      // Find old letterheads
      const oldLetterheads = await Letterhead.findAll({
        where: {
          companyId: companyId,
          uploadedAt: { [Op.lt]: cutoffDate }
        }
      });

      if (oldLetterheads.length === 0) {
        console.log('🧹 [LETTERHEAD] No old letterheads to clean up');
        return { deleted: 0 };
      }

      // Delete from Blob storage
      for (const letterhead of oldLetterheads) {
        try {
          await storageService.delete(letterhead.s3Key);
          console.log('🗑️ [LETTERHEAD] Deleted letterhead from Blob storage:', letterhead.s3Key);
        } catch (blobError) {
          console.error('❌ [LETTERHEAD] Error deleting letterhead from Blob storage:', blobError);
        }
      }

      // Delete from database
      const result = await Letterhead.destroy({
        where: {
          companyId: companyId,
          uploadedAt: { [Op.lt]: cutoffDate }
        }
      });

      console.log('✅ [LETTERHEAD] Cleanup completed:', {
        deleted: result,
        cutoffDate
      });

      return { deleted: result };
    } catch (error) {
      console.error('❌ [LETTERHEAD] Error cleaning up old letterheads:', error);
      throw new Error(`Failed to cleanup old letterheads: ${error.message}`);
    }
  }
}

module.exports = new LetterheadService();
