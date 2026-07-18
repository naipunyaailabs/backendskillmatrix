const storageService = require('../services/storageService');

async function getS3ReadStream(s3Key) {
  try {
    const { stream, contentLength, contentType } = await storageService.getReadStream(s3Key);

    if (!stream) {
      throw new Error('No body in Blob response');
    }

    return {
      stream,
      contentLength,
      contentType: contentType || 'application/octet-stream'
    };
  } catch (error) {
    console.error('Error getting Blob read stream:', {
      error: error.message,
      s3Key
    });
    throw error;
  }
}

function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error(`Stream timeout after ${process.env.WHISPER_TIMEOUT || 60000}ms`));
    }, process.env.WHISPER_TIMEOUT || 60000);

    stream.on('data', chunk => chunks.push(chunk));
    stream.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
  });
}

async function uploadToS3(fileData, key, contentType) {
  try {
    const result = await storageService.upload(key, fileData, contentType);
    console.log(`Blob Upload Success: ${key} to container ${storageService.containerName}`);
    return result;
  } catch (error) {
    console.error('Blob Upload Error:', {
      message: error.message,
      key,
      contentType,
    });
    throw error;
  }
}

async function getSignedUrlForS3(key) {
  return storageService.getSignedViewUrl(key);
}

async function presign(command, opts = {}) {
  return storageService.presignCommand(command, opts);
}

module.exports = {
  getS3ReadStream,
  streamToBuffer,
  uploadToS3,
  getSignedUrlForS3,
  presign,
  GetObjectCommand: storageService.GetObjectCommand,
  storageService,
};
