const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseKpiKra, formatKpiKra } = require('../../utils/kpiParser');

test('a KRA block with its KPIs is parsed into one structured area', () => {
  const text = [
    'KRA: Production Efficiency',
    '- Achieve 95% overall equipment effectiveness',
    '- Reduce unplanned downtime by 10%',
  ].join('\n');

  assert.deepEqual(parseKpiKra(text), [
    {
      kra: 'Production Efficiency',
      kpis: ['Achieve 95% overall equipment effectiveness', 'Reduce unplanned downtime by 10%'],
    },
  ]);
});

test('multiple KRA blocks are kept separate and in order', () => {
  const text = [
    'KRA: Safety',
    '- Zero lost-time incidents',
    '',
    'KRA: Cost Control',
    '- Stay within 2% of budget',
  ].join('\n');

  const out = parseKpiKra(text);
  assert.equal(out.length, 2);
  assert.equal(out[0].kra, 'Safety');
  assert.equal(out[1].kra, 'Cost Control');
});

test('markdown decoration from the model is stripped', () => {
  const text = ['**KRA: Quality**', '* Reduce defect rate below 0.5%', '• Close all audit findings'].join('\n');

  assert.deepEqual(parseKpiKra(text), [
    { kra: 'Quality', kpis: ['Reduce defect rate below 0.5%', 'Close all audit findings'] },
  ]);
});

test('a numbered KRA heading is recognised', () => {
  const text = ['1. KRA: Delivery', '- On-time dispatch above 98%'].join('\n');
  assert.equal(parseKpiKra(text)[0].kra, 'Delivery');
});

test('"Key Result Area" spelled out is recognised too', () => {
  const text = ['Key Result Area: People', '- Attrition below 8%'].join('\n');
  assert.equal(parseKpiKra(text)[0].kra, 'People');
});

test('bullets appearing before any KRA heading are not silently dropped', () => {
  const text = ['- An orphan measure', 'KRA: Real Area', '- A real measure'].join('\n');
  const out = parseKpiKra(text);

  assert.equal(out.length, 2);
  assert.equal(out[0].kra, 'General');
  assert.deepEqual(out[0].kpis, ['An orphan measure']);
});

test('a KRA with no measures under it is still reported, not discarded', () => {
  const out = parseKpiKra('KRA: Empty Area');
  assert.deepEqual(out, [{ kra: 'Empty Area', kpis: [] }]);
});

test('empty or non-string input yields an empty list rather than throwing', () => {
  assert.deepEqual(parseKpiKra(''), []);
  assert.deepEqual(parseKpiKra(null), []);
  assert.deepEqual(parseKpiKra(undefined), []);
  assert.deepEqual(parseKpiKra(42), []);
});

test('formatting round-trips back into parseable text', () => {
  const areas = [
    { kra: 'Safety', kpis: ['Zero incidents'] },
    { kra: 'Quality', kpis: ['Defects below 1%', 'Audit closure 100%'] },
  ];

  assert.deepEqual(parseKpiKra(formatKpiKra(areas)), areas);
});

test('formatting an empty list produces an empty string, not the word undefined', () => {
  assert.equal(formatKpiKra([]), '');
  assert.equal(formatKpiKra(null), '');
});
