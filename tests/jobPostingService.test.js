const assert = require('assert');
const { buildExternalPostingPlan, applyChannelPostingResult } = require('../services/externalJobPostingService');

(async () => {
  const plan = buildExternalPostingPlan({ title: 'Senior Engineer', channels: ['linkedin', 'indeed'] }, { companyName: 'Acme' });
  assert.ok(plan.length === 2, 'expected two channel steps');
  assert.ok(plan[0].name === 'linkedin', 'expected first channel to be linkedin');
  assert.ok(plan[1].name === 'indeed', 'expected second channel to be indeed');

  const result = applyChannelPostingResult(plan[0], { status: 'posted', reference: 'REF-1', url: 'https://example.com/1' });
  assert.ok(result.status === 'posted', 'posting result should be posted');
  assert.ok(result.reference === 'REF-1', 'posting result should preserve reference');

  console.log('job posting service tests passed');
})();
