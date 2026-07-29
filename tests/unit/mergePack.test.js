const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { mergePDFs } = require('../../services/mergedPDFService');

// Builds a real in-memory PDF with `pages` pages so the merge can be asserted on
// actual page counts rather than on mocks.
async function makePdf(pages) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

const meta = { candidateEmail: 'probe@example.com', jobTitle: 'Data Engineer' };
const pageCount = async (buf) => (await PDFDocument.load(buf)).getPageCount();

test('the manager pack is CV + report + job description, in that order', async () => {
  const merged = await mergePDFs(await makePdf(2), await makePdf(3), meta, await makePdf(1));
  assert.equal(await pageCount(merged), 6);
});

test('without a job description the pack is still CV + report', async () => {
  const merged = await mergePDFs(await makePdf(2), await makePdf(3), meta, null);
  assert.equal(await pageCount(merged), 5);
});

test('omitting the JD argument entirely keeps the original two-document behaviour', async () => {
  const merged = await mergePDFs(await makePdf(2), await makePdf(3), meta);
  assert.equal(await pageCount(merged), 5);
});

test('an unreadable job description degrades to CV + report instead of failing the pack', async () => {
  const junk = Buffer.from('this is definitely not a pdf');
  const merged = await mergePDFs(await makePdf(2), await makePdf(3), meta, junk);
  assert.equal(await pageCount(merged), 5);
});

test('a corrupt CV still fails loudly — the pack is worthless without it', async () => {
  const report = await makePdf(3);
  await assert.rejects(
    () => mergePDFs(Buffer.from('not a pdf'), report, meta, null),
    /PDF merge failed/
  );
});
