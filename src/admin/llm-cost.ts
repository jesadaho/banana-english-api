/** Standard Cloud Billing export table: project.dataset.table */
const TABLE_ID =
  /^[A-Za-z][A-Za-z0-9-]{5,29}\.[A-Za-z_][A-Za-z0-9_]{0,1023}\.[A-Za-z_][A-Za-z0-9_]{0,1023}$/;

export function billingTableId(raw: string | undefined): string | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!TABLE_ID.test(value)) {
    throw new Error('invalid_billing_table');
  }
  return value;
}

const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

/**
 * BILLING_PROJECTS: comma list of GCP project ids to count. The export covers the
 * whole billing account (other apps included); empty means every project.
 */
export function billingProjects(raw: string | undefined): string[] {
  const ids = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const id of ids) {
    if (!PROJECT_ID.test(id)) throw new Error('invalid_billing_projects');
  }
  return [...new Set(ids)];
}

/**
 * Gemini Developer API bills as "Generative Language API".
 * Vertex and Cloud TTS Gemini models show up on the SKU name.
 * Groq is not a Google Cloud charge.
 */
export const GEMINI_BILLING_FILTER = `
    service.description IN ('Generative Language API', 'Gemini API')
    OR REGEXP_CONTAINS(IFNULL(sku.description, ''), r'(?i)gemini')
`;

/** Gemini net by Asia/Bangkok month. Same charges as the daily Cost report. */
export function geminiMonthlySql(table: string): string {
  const id = billingTableId(table);
  if (!id) throw new Error('invalid_billing_table');
  return `
SELECT
  FORMAT_DATE('%Y-%m', DATE(usage_start_time, 'Asia/Bangkok')) AS day,
  '' AS service,
  '' AS sku,
  SUM(cost) AS cost,
  SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0)) AS credit,
  ANY_VALUE(currency) AS currency,
  0 AS usage_amount,
  '' AS usage_unit
FROM \`${id}\`
WHERE usage_start_time >= @from
  AND usage_start_time <= @to
  AND IFNULL(cost_type, 'regular') = 'regular'
  AND (ARRAY_LENGTH(@projects) = 0 OR project.id IN UNNEST(@projects))
  AND (
${GEMINI_BILLING_FILTER}
  )
GROUP BY day
`;
}

export function geminiBillingSql(table: string): string {
  const id = billingTableId(table);
  if (!id) throw new Error('invalid_billing_table');
  return `
SELECT
  FORMAT_DATE('%Y-%m-%d', DATE(usage_start_time)) AS day,
  service.description AS service,
  sku.description AS sku,
  SUM(cost) AS cost,
  SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0)) AS credit,
  ANY_VALUE(currency) AS currency,
  SUM(usage.amount) AS usage_amount,
  ANY_VALUE(usage.unit) AS usage_unit
FROM \`${id}\`
WHERE usage_start_time >= @from
  AND usage_start_time <= @to
  AND IFNULL(cost_type, 'regular') = 'regular'
  AND (ARRAY_LENGTH(@projects) = 0 OR project.id IN UNNEST(@projects))
  AND (
${GEMINI_BILLING_FILTER}
  )
GROUP BY day, service, sku
`;
}

export type BillingUsageRow = {
  day: string;
  service: string;
  sku: string;
  cost: number;
  credit: number;
  currency: string;
  usageAmount: number;
  usageUnit: string;
};

export type GeminiBillSummary = {
  configured: true;
  from: string;
  to: string;
  currency: string;
  netCost: number;
  grossCost: number;
  credit: number;
  daily: { day: string; netCost: number }[];
  services: { service: string; netCost: number }[];
  skus: {
    service: string;
    sku: string;
    netCost: number;
    usageAmount: number;
    usageUnit: string;
  }[];
};

function money(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/** Net = list cost plus credits (credits are negative in the export). */
export function summarizeGeminiBill(
  rows: BillingUsageRow[],
  from: string,
  to: string,
): GeminiBillSummary {
  let gross = 0;
  let credit = 0;
  const currencyWeight = new Map<string, number>();
  const daily = new Map<string, number>();
  const skus = new Map<
    string,
    {
      service: string;
      sku: string;
      net: number;
      usageAmount: number;
      usageUnit: string;
    }
  >();

  for (const row of rows) {
    const net = row.cost + row.credit;
    gross += row.cost;
    credit += row.credit;
    const currency = row.currency || 'USD';
    currencyWeight.set(currency, (currencyWeight.get(currency) ?? 0) + Math.abs(net));
    daily.set(row.day, (daily.get(row.day) ?? 0) + net);
    const key = `${row.service}\0${row.sku}`;
    const current = skus.get(key) ?? {
      service: row.service,
      sku: row.sku,
      net: 0,
      usageAmount: 0,
      usageUnit: row.usageUnit,
    };
    current.net += net;
    current.usageAmount += row.usageAmount;
    if (row.usageUnit) current.usageUnit = row.usageUnit;
    skus.set(key, current);
  }

  const currency =
    [...currencyWeight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';

  const skuRows = [...skus.values()]
    .map((row) => ({
      service: row.service,
      sku: row.sku,
      netCost: money(row.net),
      usageAmount: money(row.usageAmount),
      usageUnit: row.usageUnit,
    }))
    .sort((a, b) => b.netCost - a.netCost || a.sku.localeCompare(b.sku));

  const serviceTotals = new Map<string, number>();
  for (const row of skuRows) {
    serviceTotals.set(row.service, (serviceTotals.get(row.service) ?? 0) + row.netCost);
  }

  return {
    configured: true,
    from,
    to,
    currency,
    netCost: money(gross + credit),
    grossCost: money(gross),
    credit: money(credit),
    daily: [...daily.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, netCost]) => ({ day, netCost: money(netCost) })),
    services: [...serviceTotals.entries()]
      .map(([service, netCost]) => ({ service, netCost: money(netCost) }))
      .sort((a, b) => b.netCost - a.netCost),
    skus: skuRows,
  };
}
