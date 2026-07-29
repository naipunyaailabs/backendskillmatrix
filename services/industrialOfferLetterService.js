const storageService = require('./storageService');
const SqlModels = require('../models/sequelize');
const letterheadService = require('./letterheadService');
const pdfMergeService = require('./pdfMergeService');
const { generatePDFFromHTML, generateProfessionalTemplate } = require('./offerLetterService');
const { sendOfferLetterToBoth } = require('./fixedOfferEmailService');

/**
 * Industrial-Grade Offer Letter Service
 * Implements the complete production procedure as specified in the blueprint
 */
class IndustrialOfferLetterService {
  /**
   * Generate offer letter HTML template with proper spacing for letterhead
   * @param {Object} offerData - Offer letter data
   * @returns {string} HTML template
   */
  generateOfferLetterTemplate(offerData) {
    // Validate required fields
    if (!offerData.salary || parseFloat(offerData.salary) <= 0) {
      throw new Error('Valid salary (gross CTC) is required and must be greater than 0');
    }
    
    // Ensure all required data fields are present with proper defaults
    const enhancedOfferData = {
      ...offerData,
      companyName: (offerData.companyName || 'Cognibotz').trim(),
      hrName: (offerData.hrName || 'HR Manager').trim(),
      hrTitle: (offerData.hrTitle || 'Human Resources').trim(),
      hrEmail: (offerData.hrEmail || offerData.hrContact || '').trim(),
      hrPhone: (offerData.hrPhone || '').trim(),
      hrContact: (offerData.hrContact || offerData.hrEmail || '').trim(),
      
      // Calculate offer validity date (default 7 days from now)
      offerDate: offerData.offerDate || new Date(),
      offerValidUntil: offerData.offerValidUntil || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      
      // Auto-calculate CTC breakdown if not provided
      // This ensures the template always shows proper salary breakdown
      basic: offerData.basic || Math.round(parseFloat(offerData.salary) * 0.40),
      hra: offerData.hra || Math.round(parseFloat(offerData.salary) * 0.20),
      allowance: offerData.allowance || Math.round(parseFloat(offerData.salary) * 0.30),
      employerPf: offerData.employerPf || Math.round((offerData.basic || parseFloat(offerData.salary) * 0.40) * 0.12)
    };
    
    return generateProfessionalTemplate(enhancedOfferData);
  }

  /**
   * Convert HTML to PDF with proper A4 formatting
   * @param {string} htmlContent - HTML content
   * @returns {Promise<Buffer>} PDF buffer
   */
  async generateContentPDF(htmlContent) {
    try {
      console.log('🖨️ [OFFER LETTER] Generating content PDF...');
      const pdfBuffer = await generatePDFFromHTML(htmlContent);
      console.log('✅ [OFFER LETTER] Content PDF generated successfully');
      return pdfBuffer;
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error generating content PDF:', error);
      throw new Error(`Failed to generate content PDF: ${error.message}`);
    }
  }

  /**
   * Generate complete offer letter with letterhead merging
   * @param {Object} offerData - Offer letter data
   * @param {string} companyId - Company ID
   * @returns {Promise<Object>} Generated offer letter details
   */
  async generateOfferLetter(offerData, companyId) {
    try {
      console.log('🚀 [OFFER LETTER] Starting industrial-grade offer letter generation...');
      
      // Step 1: Generate HTML template
      console.log('📝 [OFFER LETTER] Generating HTML template...');
      const htmlTemplate = this.generateOfferLetterTemplate(offerData);
      
      // Step 2: Convert HTML to content PDF
      const contentPdfBuffer = await this.generateContentPDF(htmlTemplate);
      
      // Step 3: Get active letterhead for company
      console.log('🔍 [OFFER LETTER] Checking for active letterhead...');
      const letterhead = await letterheadService.getActiveLetterhead(companyId);
      
      let finalPdfBuffer = contentPdfBuffer;
      let letterheadId = null;
      
      // Step 4: Merge with letterhead if available
      if (letterhead) {
        console.log('🔗 [OFFER LETTER] Merging with letterhead...');
        finalPdfBuffer = await pdfMergeService.mergeWithLetterhead(
          contentPdfBuffer, 
          letterhead.s3Key
        );
        letterheadId = letterhead.id;
      } else {
        console.log('⚠️ [OFFER LETTER] No active letterhead found, using content-only PDF');
      }
      
      // Step 5: Upload final PDF to Blob storage with proper structure
      console.log('📤 [OFFER LETTER] Uploading final PDF to Blob storage...');
      const timestamp = Date.now();
      const safeCandidateName = offerData.candidateName.replace(/[^a-zA-Z0-9]/g, '_');
      const filename = `offer_${safeCandidateName}_${timestamp}.pdf`;
      // Follow the required key structure: offers/{company_id}/{candidate_id}/offer.pdf
      const s3Key = `offers/${companyId}/${offerData.candidateId || 'unknown'}/${filename}`;

      await storageService.upload(s3Key, finalPdfBuffer, 'application/pdf');
      
      // Step 6: Save offer letter metadata to database
      console.log('💾 [OFFER LETTER] Saving offer letter metadata...');
      const offerLetter = await SqlModels.OfferLetter.create({
        candidateId: offerData.candidateId,
        assessmentSessionId: offerData.assessmentSessionId,
        companyId: companyId,
        letterheadId: letterheadId,
        s3Key: s3Key,
        filename: filename,
        fileSize: finalPdfBuffer.length,
        candidateName: offerData.candidateName,
        candidateEmail: offerData.candidateEmail,
        position: offerData.position,
        salary: offerData.salary,
        startDate: offerData.startDate,
        offerDetails: offerData,
        status: 'generated'
      });
      
      console.log('🎉 [OFFER LETTER] Industrial-grade offer letter generation completed successfully');
      
      return {
        success: true,
        offerLetterId: offerLetter.id,
        s3Key: s3Key,
        filename: filename,
        fileSize: finalPdfBuffer.length
      };
      
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error in industrial-grade offer letter generation:', error);
      throw new Error(`Offer letter generation failed: ${error.message}`);
    }
  }

  /**
   * Generate signed URL for offer letter download
   * @param {string} s3Key - S3 key of the offer letter
   * @param {number} expiresIn - Expiry time in seconds (default: 15 minutes)
   * @returns {Promise<string>} Signed URL
   */
  async generateDownloadUrl(s3Key, expiresIn = 900) {
    try {
      console.log('🔗 [OFFER LETTER] Generating download URL...');
      const signedUrl = await storageService.getSignedDownloadUrl(s3Key, undefined, expiresIn);
      console.log('✅ [OFFER LETTER] Download URL generated successfully');
      return signedUrl;
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error generating download URL:', error);
      throw new Error(`Failed to generate download URL: ${error.message}`);
    }
  }

  /**
   * Get offer letter by ID
   * @param {string} offerLetterId - Offer letter ID
   * @param {string} companyId - Company ID for authorization
   * @returns {Promise<Object>} Offer letter details
   */
  async getOfferLetter(offerLetterId, companyId) {
    try {
      console.log(`🔍 [OFFER LETTER] Retrieving offer letter: ${offerLetterId}`);
      const offerLetter = await SqlModels.OfferLetter.findOne({
        where: { id: offerLetterId, companyId }
      });
      
      if (!offerLetter) {
        throw new Error('Offer letter not found');
      }
      
      console.log('✅ [OFFER LETTER] Offer letter retrieved successfully');
      return offerLetter;
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error retrieving offer letter:', error);
      throw new Error(`Failed to retrieve offer letter: ${error.message}`);
    }
  }

  /**
   * Get all offer letters for a company with pagination
   * @param {string} companyId - Company ID
   * @param {Object} options - Query options
   * @returns {Promise<Object>} Paginated offer letters
   */
  async getOfferLetters(companyId, options = {}) {
    try {
      const { page = 1, limit = 20, status = 'all' } = options;
      
      const where = { companyId };
      if (status !== 'all') {
        where.status = status;
      }
      
      const { rows: offerLetters, count: total } = await SqlModels.OfferLetter.findAndCountAll({
        where,
        order: [['createdAt', 'DESC']],
        limit: limit * 1,
        offset: (page - 1) * limit
      });
      
      return {
        offerLetters,
        pagination: {
          current: page,
          pages: Math.ceil(total / limit),
          total
        }
      };
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error retrieving offer letters:', error);
      throw new Error(`Failed to retrieve offer letters: ${error.message}`);
    }
  }

  /**
   * Update offer letter status
   * @param {string} offerLetterId - Offer letter ID
   * @param {string} companyId - Company ID for authorization
   * @param {Object} updateData - Update data
   * @returns {Promise<Object>} Updated offer letter
   */
  async updateOfferLetter(offerLetterId, companyId, updateData) {
    try {
      console.log(`🔄 [OFFER LETTER] Updating offer letter: ${offerLetterId}`);
      
      const updatedOfferLetter = await SqlModels.OfferLetter.findOne({
        where: { id: offerLetterId, companyId }
      });
      if (updatedOfferLetter) {
        await updatedOfferLetter.update(updateData);
      }
      
      if (!updatedOfferLetter) {
        throw new Error('Offer letter not found or access denied');
      }
      
      console.log('✅ [OFFER LETTER] Offer letter updated successfully');
      return updatedOfferLetter;
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error updating offer letter:', error);
      throw new Error(`Failed to update offer letter: ${error.message}`);
    }
  }

  /**
   * Delete offer letter (soft delete by updating status)
   * @param {string} offerLetterId - Offer letter ID
   * @param {string} companyId - Company ID for authorization
   * @returns {Promise<boolean>} Success status
   */
  async deleteOfferLetter(offerLetterId, companyId) {
    try {
      console.log(`🗑️ [OFFER LETTER] Deleting offer letter: ${offerLetterId}`);
      
      const deletedOfferLetter = await SqlModels.OfferLetter.findOne({
        where: { id: offerLetterId, companyId }
      });
      if (deletedOfferLetter) {
        await deletedOfferLetter.update({ status: 'deleted' });
      }
      
      if (!deletedOfferLetter) {
        throw new Error('Offer letter not found or access denied');
      }
      
      console.log('✅ [OFFER LETTER] Offer letter deleted successfully');
      return true;
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error deleting offer letter:', error);
      throw new Error(`Failed to delete offer letter: ${error.message}`);
    }
  }

  /**
   * Send offer letter email to candidate and HR
   * @param {string} offerLetterId - Offer letter ID
   * @param {string} companyId - Company ID for authorization
   * @returns {Promise<Object>} Email send result
   */
  async sendOfferLetterEmail(offerLetterId, companyId) {
    try {
      console.log(`📧 [OFFER LETTER] Sending offer letter email: ${offerLetterId}`);
      
      // Get offer letter details
      const offerLetter = await this.getOfferLetter(offerLetterId, companyId);
      
      if (!offerLetter) {
        throw new Error('Offer letter not found');
      }
      
      // Send email to both candidate and HR
      const emailResult = await sendOfferLetterToBoth(offerLetter.offerDetails, offerLetter.s3Key);

      // Record the dispatch through the shared path so this offer picks up a
      // sentAt clock and a token-gated acceptance link like every other offer.
      // (Previously this wrote status/sentAt directly — and sentAt was not even a
      // column, so the send timestamp was silently dropped.)
      const { recordOfferSent } = require('./offerRecordService');
      await recordOfferSent({
        offerLetterId,
        companyId,
        s3Key: offerLetter.s3Key,
        filename: offerLetter.filename,
        candidateName: offerLetter.candidateName,
        candidateEmail: offerLetter.candidateEmail,
        position: offerLetter.position,
      });
      
      console.log('✅ [OFFER LETTER] Email sent successfully');
      
      return {
        success: true,
        candidateEmailSent: emailResult.candidateEmailSent,
        hrEmailSent: emailResult.hrEmailSent,
        signedUrl: emailResult.signedUrl
      };
    } catch (error) {
      console.error('❌ [OFFER LETTER] Error sending email:', error);
      throw new Error(`Failed to send offer letter email: ${error.message}`);
    }
  }
}

module.exports = new IndustrialOfferLetterService();