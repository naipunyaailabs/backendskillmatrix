/**
 * ocrService.js - OCR fallback for scanned / image-only PDFs.
 *
 * The external matcher extracts a PDF's text layer (no OCR), so scanned resumes
 * yield 0 characters and fail. This service renders such a PDF to page images
 * (pdf-to-img -> @napi-rs/canvas, no system deps), runs Tesseract OCR, and
 * rebuilds a clean text-based PDF the matcher CAN read.
 *
 * Note: on first use Tesseract downloads the English model (~15 MB) from its CDN
 * and caches it. In an offline deployment, pre-seed the cache or set a langPath.
 */
const PDFDocument = require('pdfkit');
const { pdf } = require('pdf-to-img');
const { createWorker } = require('tesseract.js');

const TEXT_ERROR_RE = /extract|0 characters|text extraction|unreadable|no text|no readable/i;

// True when a matcher error means "the PDF had no readable text" (worth OCR).
function isTextExtractionError(detail) {
  return TEXT_ERROR_RE.test(String(detail || ''));
}

// Render a PDF buffer to page images and OCR them into plain text.
async function ocrPdfToText(buffer, options) {
  const maxPages = (options && options.maxPages) || 6;
  const scale = (options && options.scale) || 2;
  const document = await pdf(buffer, { scale });
  const worker = await createWorker('eng');
  try {
    let text = '';
    let n = 0;
    for await (const pageImage of document) {
      n += 1;
      const { data } = await worker.recognize(pageImage);
      text += (data.text || '') + '\n';
      if (n >= maxPages) break;
    }
    return text.trim();
  } finally {
    await worker.terminate();
  }
}

// Wrap OCR'd text in a simple text-based PDF the matcher can read.
function buildTextPdf(text, title) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (title) doc.fontSize(14).text(String(title));
    doc.moveDown(0.5);
    doc.fontSize(11).text(text || '', { align: 'left', lineGap: 2 });
    doc.end();
  });
}

module.exports = { isTextExtractionError, ocrPdfToText, buildTextPdf };
