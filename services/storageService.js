const {
  BlobServiceClient,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
  SASProtocol,
} = require('@azure/storage-blob');
const { DefaultAzureCredential } = require('@azure/identity');

/**
 * Single shared Azure Blob Storage adapter, replacing the ~8 duplicated
 * S3Client instances that used to talk to MinIO. Every call site in this
 * codebase already stores/reads bare object keys (never full URLs), so the
 * only thing that changes here is how a key turns into bytes or a signed URL.
 */

const ACCOUNT_NAME = process.env.AZURE_STORAGE_ACCOUNT_NAME;
const CONTAINER_NAME = process.env.AZURE_STORAGE_CONTAINER || process.env.MINIO_BUCKET_NAME || 'skillmatrix';
const CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;

let blobServiceClient;
let usingConnectionString = false;

if (CONNECTION_STRING) {
  // Local dev / Azurite emulator: DefaultAzureCredential doesn't work against
  // Azurite, so a connection string (account key based) is used instead.
  blobServiceClient = BlobServiceClient.fromConnectionString(CONNECTION_STRING);
  usingConnectionString = true;
} else if (ACCOUNT_NAME) {
  // Real Azure: managed identity, no account key ever handled by this app.
  blobServiceClient = new BlobServiceClient(
    `https://${ACCOUNT_NAME}.blob.core.windows.net`,
    new DefaultAzureCredential()
  );
} else {
  throw new Error(
    'Storage not configured: set AZURE_STORAGE_CONNECTION_STRING (local dev/Azurite) ' +
    'or AZURE_STORAGE_ACCOUNT_NAME (managed identity in Azure).'
  );
}

const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);

// Azurite serves over plain HTTP; real Azure Storage is always HTTPS. Detect the
// emulator from the endpoint scheme rather than from "was a connection string
// used", because a real account can also be configured with a connection string
// and must still get HTTPS-only signed URLs.
const isEmulator = blobServiceClient.url.startsWith('http://');

// Local dev only: Azurite's write endpoint is a Docker-internal hostname
// (e.g. "azurite:10000") that a browser outside the compose network can't
// resolve - the exact same problem MinIO's MINIO_PUBLIC_ENDPOINT solved.
// Real Azure never needs this (one globally-resolvable account hostname).
const PUBLIC_BLOB_ENDPOINT = process.env.AZURE_STORAGE_PUBLIC_BLOB_ENDPOINT;
function toPublicUrl(url) {
  if (!PUBLIC_BLOB_ENDPOINT) return url;
  const target = new URL(url);
  const pub = new URL(PUBLIC_BLOB_ENDPOINT);
  target.protocol = pub.protocol;
  target.host = pub.host;
  return target.toString();
}

// User-delegation SAS keys are valid up to 7 days; cache to avoid re-fetching per request.
let delegationKeyCache = null; // { key, expiresOn }
async function getDelegationKey() {
  const now = Date.now();
  if (delegationKeyCache && delegationKeyCache.expiresOn.getTime() - now > 5 * 60 * 1000) {
    return delegationKeyCache.key;
  }
  const startsOn = new Date(now - 5 * 60 * 1000); // clock-skew safety margin
  const expiresOn = new Date(now + 7 * 24 * 60 * 60 * 1000 - 60 * 1000); // just under the 7-day cap
  const key = await blobServiceClient.getUserDelegationKey(startsOn, expiresOn);
  delegationKeyCache = { key, expiresOn };
  return key;
}

function bufferize(fileData) {
  if (Buffer.isBuffer(fileData)) return Promise.resolve(fileData);
  if (fileData && typeof fileData.pipe === 'function') {
    return new Promise((resolve, reject) => {
      const chunks = [];
      fileData.on('data', (chunk) => chunks.push(chunk));
      fileData.on('error', reject);
      fileData.on('end', () => resolve(Buffer.concat(chunks)));
    });
  }
  if (typeof fileData === 'string') return Promise.resolve(Buffer.from(fileData));
  return Promise.reject(new Error('Unsupported fileData type for upload'));
}

async function upload(key, fileData, contentType) {
  if (!fileData) throw new Error('No file data provided');
  const buffer = await bufferize(fileData);
  const blockBlobClient = containerClient.getBlockBlobClient(key);
  const result = await blockBlobClient.uploadData(buffer, {
    blobHTTPHeaders: { blobContentType: contentType || 'application/octet-stream' },
  });
  return { key, etag: result.etag, size: buffer.length };
}

async function buildSasUrl(key, { disposition, contentType, expiresInSeconds }) {
  const blockBlobClient = containerClient.getBlockBlobClient(key);
  const startsOn = new Date(Date.now() - 5 * 60 * 1000);
  const expiresOn = new Date(Date.now() + expiresInSeconds * 1000);

  const sasOptions = {
    containerName: CONTAINER_NAME,
    blobName: key,
    permissions: BlobSASPermissions.parse('r'),
    startsOn,
    expiresOn,
    // Restricting the SAS to HTTPS-only against an HTTP emulator would make
    // every signed URL fail locally, so only the emulator gets the relaxation.
    protocol: isEmulator ? SASProtocol.HttpsAndHttp : SASProtocol.Https,
    contentDisposition: disposition,
    contentType,
    cacheControl: 'no-cache',
  };

  const sas = usingConnectionString
    ? generateBlobSASQueryParameters(sasOptions, blobServiceClient.credential)
    : generateBlobSASQueryParameters(sasOptions, await getDelegationKey(), ACCOUNT_NAME);

  return toPublicUrl(`${blockBlobClient.url}?${sas.toString()}`);
}

async function getSignedViewUrl(key, filename, mimeType, expiresInSeconds = 3600) {
  const safeFilename = filename || key.split('/').pop();
  return buildSasUrl(key, {
    disposition: `inline; filename="${encodeURIComponent(safeFilename)}"`,
    contentType: mimeType,
    expiresInSeconds,
  });
}

async function getSignedDownloadUrl(key, filename, expiresInSeconds = 1800) {
  const safeFilename = filename || key.split('/').pop();
  return buildSasUrl(key, {
    disposition: `attachment; filename="${encodeURIComponent(safeFilename)}"`,
    expiresInSeconds,
  });
}

async function getFileMetadata(key) {
  try {
    const props = await containerClient.getBlockBlobClient(key).getProperties();
    return {
      exists: true,
      size: props.contentLength,
      lastModified: props.lastModified,
      contentType: props.contentType,
      etag: props.etag,
    };
  } catch (error) {
    if (error.statusCode === 404) return { exists: false };
    throw error;
  }
}

async function listByPrefix(prefix) {
  const results = [];
  for await (const blob of containerClient.listBlobsFlat({ prefix })) {
    results.push({
      key: blob.name,
      size: blob.properties.contentLength,
      lastModified: blob.properties.lastModified,
    });
  }
  return results;
}

async function getReadStream(key) {
  const response = await containerClient.getBlockBlobClient(key).download();
  return {
    stream: response.readableStreamBody,
    contentLength: response.contentLength,
    contentType: response.contentType || 'application/octet-stream',
  };
}

async function del(key) {
  const result = await containerClient.getBlockBlobClient(key).deleteIfExists();
  return result.succeeded;
}

async function checkConnection() {
  await containerClient.getProperties();
  return true;
}

/**
 * Back-compat shim: lets code written against the AWS S3 SDK shape
 * (`new GetObjectCommand({ Bucket, Key, ResponseContentDisposition, ... })`)
 * keep its exact current syntax. Only `presignCommand()` below interprets it -
 * every call site that builds one of these and hands it to `presign()` needs
 * zero changes.
 */
class GetObjectCommand {
  constructor(input) {
    this.input = input;
  }
}

function presignCommand(command, opts = {}) {
  const { Key, ResponseContentDisposition, ResponseContentType } = command.input;
  const expiresInSeconds = opts.expiresIn || 3600;
  const isAttachment = typeof ResponseContentDisposition === 'string'
    && ResponseContentDisposition.startsWith('attachment');
  const filenameMatch = typeof ResponseContentDisposition === 'string'
    && ResponseContentDisposition.match(/filename="([^"]+)"/);
  const filename = filenameMatch ? decodeURIComponent(filenameMatch[1]) : undefined;

  return isAttachment
    ? getSignedDownloadUrl(Key, filename, expiresInSeconds)
    : getSignedViewUrl(Key, filename, ResponseContentType, expiresInSeconds);
}

module.exports = {
  upload,
  getSignedViewUrl,
  getSignedDownloadUrl,
  getFileMetadata,
  listByPrefix,
  getReadStream,
  delete: del,
  checkConnection,
  GetObjectCommand,
  presignCommand,
  containerName: CONTAINER_NAME,
};
