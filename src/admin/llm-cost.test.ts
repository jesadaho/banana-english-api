import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  billingProjects,
  billingTableId,
  geminiBillingSql,
  geminiMonthlySql,
  summarizeGeminiBill,
} from './llm-cost';

describe('billing export table id', () => {
  it('accepts a standard project.dataset.table id', () => {
    assert.equal(
      billingTableId(
        ' banana-english.billing_export.gcp_billing_export_v1_01ABCD_23EFGH_456IJK ',
      ),
      'banana-english.billing_export.gcp_billing_export_v1_01ABCD_23EFGH_456IJK',
    );
  });

  it('rejects blank and anything that is not a table id', () => {
    assert.equal(billingTableId('  '), null);
    assert.throws(() => billingTableId('billing_export.table'));
    assert.throws(() => billingTableId('proj.dataset.table`; DROP TABLE x'));
  });
});

describe('billingProjects', () => {
  it('parses a comma list and rejects bad ids', () => {
    assert.deepEqual(billingProjects(undefined), []);
    assert.deepEqual(billingProjects(' banana-english-ecf11 , gen-lang-client-0559706827,banana-english-ecf11 '), [
      'banana-english-ecf11',
      'gen-lang-client-0559706827',
    ]);
    assert.throws(() => billingProjects("x'; DROP"));
  });
});

describe('gemini billing sql', () => {
  it('keeps the query on Gemini charges and the named date params', () => {
    const sql = geminiBillingSql(
      'banana-english.billing_export.gcp_billing_export_v1_01ABCD_23EFGH_456IJK',
    );
    assert.match(sql, /Generative Language API/);
    assert.match(sql, /gemini/i);
    assert.match(sql, /@from/);
    assert.match(sql, /@to/);
    assert.match(sql, /project\.id IN UNNEST\(@projects\)/);
    assert.doesNotMatch(sql, /Groq/);
  });

  it('rolls Gemini charges into a Bangkok month', () => {
    const sql = geminiMonthlySql(
      'banana-english.billing_export.gcp_billing_export_v1_01ABCD_23EFGH_456IJK',
    );
    assert.match(sql, /DATE\(usage_start_time, 'Asia\/Bangkok'\)/);
    assert.match(sql, /Generative Language API/);
    assert.match(sql, /@from/);
    assert.doesNotMatch(sql, /Groq/);
  });
});

describe('summarizeGeminiBill', () => {
  it('nets credits and rolls up by day and sku', () => {
    const bill = summarizeGeminiBill(
      [
        {
          day: '2026-12-02',
          service: 'Generative Language API',
          sku: 'Gemini 2.5 Flash Text Output',
          cost: 2,
          credit: -0.5,
          currency: 'USD',
          usageAmount: 800_000,
          usageUnit: 'count',
        },
        {
          day: '2026-12-01',
          service: 'Generative Language API',
          sku: 'Gemini 2.5 Flash Text Input',
          cost: 1,
          credit: 0,
          currency: 'USD',
          usageAmount: 4_000_000,
          usageUnit: 'count',
        },
        {
          day: '2026-12-02',
          service: 'Generative Language API',
          sku: 'Gemini 2.5 Flash Text Output',
          cost: 1,
          credit: 0,
          currency: 'USD',
          usageAmount: 200_000,
          usageUnit: 'count',
        },
      ],
      '2026-12-01',
      '2026-12-02',
    );

    assert.equal(bill.netCost, 3.5);
    assert.equal(bill.grossCost, 4);
    assert.equal(bill.credit, -0.5);
    assert.equal(bill.currency, 'USD');
    assert.deepEqual(
      bill.daily.map((d) => d.day),
      ['2026-12-01', '2026-12-02'],
    );
    assert.equal(bill.daily[1].netCost, 2.5);
    assert.equal(bill.skus[0].sku, 'Gemini 2.5 Flash Text Output');
    assert.equal(bill.skus[0].netCost, 2.5);
    assert.equal(bill.skus[0].usageAmount, 1_000_000);
    assert.equal(bill.services[0].netCost, 3.5);
  });
});
