const storageService = require('./storageService');
const SqlModels = require('../models/sequelize');

/**
 * Unified Document File Service
 * Handles all file operations for document collections with proper error handling
 */
class DocumentFileService {
  /**
   * Generate a signed URL for file viewing (inline display)
   */
  async generateViewUrl(s3Key, filename, mimeType) {
    try {
      console.log('🔗 [FILE SERVICE] Generating view URL:', { s3Key, filename, mimeType });

      const signedUrl = await storageService.getSignedViewUrl(s3Key, filename, mimeType, 3600);

      console.log('✅ [FILE SERVICE] View URL generated successfully');
      return {
        success: true,
        url: signedUrl,
        mode: 'view',
        filename,
        expiresIn: 3600
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error generating view URL:', error);
      throw new Error(`Failed to generate view URL: ${error.message}`);
    }
  }

  /**
   * Generate a signed URL for file downloading
   */
  async generateDownloadUrl(s3Key, filename) {
    try {
      console.log('📥 [FILE SERVICE] Generating download URL:', { s3Key, filename });

      const signedUrl = await storageService.getSignedDownloadUrl(s3Key, filename, 1800); // 30 minutes

      console.log('✅ [FILE SERVICE] Download URL generated successfully');
      return {
        success: true,
        url: signedUrl,
        mode: 'download',
        filename,
        expiresIn: 1800
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error generating download URL:', error);
      throw new Error(`Failed to generate download URL: ${error.message}`);
    }
  }

  /**
   * Get file metadata from Blob storage (verify file exists)
   */
  async getFileMetadata(s3Key) {
    return storageService.getFileMetadata(s3Key);
  }

  /**
   * Verify all documents in a collection exist in Blob storage
   */
  async verifyDocumentCollection(documentCollectionId) {
    try {
      console.log('🔍 [FILE SERVICE] Verifying document collection:', documentCollectionId);

      const collection = await SqlModels.DocumentCollection.findByPk(documentCollectionId);
      if (!collection) {
        throw new Error('Document collection not found');
      }

      const verificationResults = [];

      for (const doc of collection.documents) {
        try {
          const metadata = await this.getFileMetadata(doc.s3Key);
          verificationResults.push({
            name: doc.name,
            s3Key: doc.s3Key,
            exists: metadata.exists,
            size: metadata.size || doc.size,
            contentType: metadata.contentType || doc.type,
            databaseSize: doc.size,
            actualSize: metadata.size,
            sizeMatch: doc.size === metadata.size
          });
        } catch (error) {
          verificationResults.push({
            name: doc.name,
            s3Key: doc.s3Key,
            exists: false,
            error: error.message
          });
        }
      }

      const allExist = verificationResults.every(result => result.exists);

      console.log('📊 [FILE SERVICE] Verification complete:', {
        total: verificationResults.length,
        existing: verificationResults.filter(r => r.exists).length,
        missing: verificationResults.filter(r => !r.exists).length,
        allExist
      });

      return {
        collectionId: documentCollectionId,
        allExist,
        details: verificationResults,
        summary: {
          total: verificationResults.length,
          existing: verificationResults.filter(r => r.exists).length,
          missing: verificationResults.filter(r => !r.exists).length
        }
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error verifying document collection:', error);
      throw error;
    }
  }

  /**
   * Generate multiple file URLs at once (bulk operation)
   */
  async generateBulkUrls(documents, mode = 'view') {
    try {
      console.log('📦 [FILE SERVICE] Generating bulk URLs:', { count: documents.length, mode });

      const results = await Promise.allSettled(
        documents.map(async (doc, index) => {
          try {
            const result = mode === 'download'
              ? await this.generateDownloadUrl(doc.s3Key, doc.name)
              : await this.generateViewUrl(doc.s3Key, doc.name, doc.type);

            return {
              index,
              name: doc.name,
              s3Key: doc.s3Key,
              ...result
            };
          } catch (error) {
            return {
              index,
              name: doc.name,
              s3Key: doc.s3Key,
              success: false,
              error: error.message
            };
          }
        })
      );

      const successful = results.filter(r => r.status === 'fulfilled' && r.value.success);
      const failed = results.filter(r => r.status === 'rejected' || !r.value.success);

      console.log('📊 [FILE SERVICE] Bulk URL generation complete:', {
        total: documents.length,
        successful: successful.length,
        failed: failed.length
      });

      return {
        success: true,
        mode,
        results: results.map(r => r.status === 'fulfilled' ? r.value : { success: false, error: r.reason }),
        summary: {
          total: documents.length,
          successful: successful.length,
          failed: failed.length
        }
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error in bulk URL generation:', error);
      throw error;
    }
  }

  /**
   * List all files in a candidate's document folder
   */
  async listCandidateDocuments(candidateName, date = null) {
    try {
      const datePrefix = date || new Date().toISOString().split('T')[0];
      const safeCandidateName = candidateName.replace(/[^a-zA-Z0-9]/g, '_');
      const prefix = `candidate-documents/${datePrefix}/${safeCandidateName}/`;

      console.log('📁 [FILE SERVICE] Listing candidate documents:', { candidateName, prefix });

      const blobs = await storageService.listByPrefix(prefix);

      const files = blobs.map(obj => ({
        key: obj.key,
        size: obj.size,
        lastModified: obj.lastModified,
        documentType: this.extractDocumentType(obj.key),
        filename: this.extractFilename(obj.key)
      }));

      console.log('📊 [FILE SERVICE] Listed files:', { count: files.length, prefix });

      return {
        success: true,
        prefix,
        files,
        count: files.length
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error listing candidate documents:', error);
      throw error;
    }
  }

  /**
   * Enhanced file viewing strategy - always a signed URL against Blob storage
   * (there is no browser-console fallback URL like MinIO had)
   */
  async generateEnhancedViewUrl(s3Key, filename, mimeType) {
    try {
      console.log('🔗 [FILE SERVICE] Generating enhanced view URL:', { s3Key, filename, mimeType });

      // Detect proper MIME type
      const detectedMimeType = this.detectMimeType(filename) || mimeType || 'application/octet-stream';

      const signedUrlResult = await this.generateViewUrl(s3Key, filename, detectedMimeType);
      const preferredStrategy = this.determineViewingStrategy(filename, detectedMimeType);

      return {
        success: true,
        primaryUrl: signedUrlResult.url,
        fallbackUrl: null,
        preferredStrategy,
        mimeType: detectedMimeType,
        filename,
        mode: 'view',
        strategies: {
          signedUrl: signedUrlResult.url,
          directMinIO: null,
          recommended: preferredStrategy
        }
      };
    } catch (error) {
      console.error('❌ [FILE SERVICE] Error generating enhanced view URL:', error);
      throw error;
    }
  }

  /**
   * Determine the best viewing strategy based on file type.
   * All file types resolve to a signed URL against Blob storage.
   */
  determineViewingStrategy(filename, mimeType) {
    const ext = filename.toLowerCase().split('.').pop();

    if (ext === 'pdf' || mimeType === 'application/pdf') {
      return 'signed-url';
    }

    if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) {
      return 'signed-url';
    }

    if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'].includes(ext)) {
      return 'signed-url';
    }

    return 'signed-url-with-fallback';
  }

  /**
   * Enhanced MIME type detection based on file extension
   */
  detectMimeType(filename) {
    const ext = filename.toLowerCase().split('.').pop();
    const mimeTypes = {
      // Documents
      'pdf': 'application/pdf',
      'doc': 'application/msword',
      'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'xls': 'application/vnd.ms-excel',
      'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'ppt': 'application/vnd.ms-powerpoint',
      'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'txt': 'text/plain',
      'rtf': 'application/rtf',

      // Images
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'png': 'image/png',
      'gif': 'image/gif',
      'bmp': 'image/bmp',
      'webp': 'image/webp',
      'svg': 'image/svg+xml',

      // Archives
      'zip': 'application/zip',
      'rar': 'application/x-rar-compressed',
      '7z': 'application/x-7z-compressed',

      // Other
      'json': 'application/json',
      'xml': 'application/xml',
      'csv': 'text/csv'
    };

    return mimeTypes[ext] || null;
  }

  /**
   * Enhanced path analysis for candidate-documents keys
   */
  analyzeDocumentPath(s3Key) {
    try {
      const parts = s3Key.split('/');

      if (parts.length >= 4 && parts[0] === 'candidate-documents') {
        return {
          isValidPath: true,
          date: parts[1],
          candidateName: parts[2],
          documentType: parts[3],
          filename: parts.slice(4).join('/'),
          path: s3Key
        };
      }

      return {
        isValidPath: false,
        path: s3Key,
        error: 'Invalid document path structure'
      };
    } catch (error) {
      return {
        isValidPath: false,
        path: s3Key,
        error: error.message
      };
    }
  }

  /**
   * Helper method to extract document type from object key
   */
  extractDocumentType(s3Key) {
    const parts = s3Key.split('/');
    return parts.length >= 4 ? parts[3] : 'unknown';
  }

  /**
   * Helper method to extract filename from object key
   */
  extractFilename(s3Key) {
    const parts = s3Key.split('/');
    const filename = parts[parts.length - 1];
    // Remove timestamp prefix if present
    return filename.replace(/^\d+_/, '');
  }
}

module.exports = new DocumentFileService();
