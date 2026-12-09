import { createSign, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Logger,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminAuthGuard } from './admin-auth.guard';
import { parseDateRange } from './admin-metrics.util';
import {
  billingProjects,
  billingTableId,
  geminiBillingSql,
  geminiMonthlySql,
  summarizeGeminiBill,
  type BillingUsageRow,
} from './llm-cost';

type QueryField = { v?: string | null };
type QueryRow = { f?: QueryField[] };
type QueryResponse = {
  jobComplete?: boolean;
  jobReference?: { jobId?: string; location?: string };
  rows?: QueryRow[];
  pageToken?: string;
  error?: { message?: string };
  errors?: { message?: string }[];
};

/**
 * Admin → Cost. Reads the Cloud Billing standard-usage BigQuery export
 * (`BILLING_BQ_TABLE=project.dataset.gcp_billing_export_v1_...`) and keeps
 * Gemini / Generative Language charges. The service account
 * (`BILLING_BQ_CREDENTIALS_JSON`, else the GA or Firebase admin key) needs
 * bigquery.jobUser on that project and bigquery.dataViewer on the dataset.
 */
@Injectable()
export class BillingExportService {
  private readonly logger = new Logger(BillingExportService.name);
  private token: { value: string; expiresAt: number } | null = null;
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private static readonly CACHE_MS = 10 * 60_000;

  constructor(private readonly config: ConfigService) {}

  async report(from: Date, to: Date) {
    let table: string | null;
    try {
      table = billingTableId(this.config.get<string>('BILLING_BQ_TABLE'));
    } catch {
      throw new ServiceUnavailableException('billing_table_invalid');
    }
    if (!table) {
      return {
        configured: false as const,
        reason: 'billing_export_unset',
        message:
          'Set BILLING_BQ_TABLE to the Cloud Billing standard usage export (project.dataset.gcp_billing_export_v1_...).',
      };
    }

    let projects: string[];
    try {
      projects = billingProjects(this.config.get<string>('BILLING_PROJECTS'));
    } catch {
      throw new ServiceUnavailableException('billing_projects_invalid');
    }

    const fromKey = from.toISOString().slice(0, 10);
    const toKey = to.toISOString().slice(0, 10);
    const cacheKey = `${table}|${projects.join(',')}|${fromKey}|${toKey}`;
    const hit = this.cache.get(cacheKey);
    if (hit && Date.now() - hit.at < BillingExportService.CACHE_MS) return hit.value;

    const projectId = table.split('.')[0]!;
    const location = this.location();
    const rows = await this.query(projectId, location, geminiBillingSql(table), from, to, projects);
    const summary = summarizeGeminiBill(rows, fromKey, toKey);
    this.cache.set(cacheKey, { at: Date.now(), value: summary });
    return summary;
  }

  /** Gemini net by Bangkok month. Missing export does not throw. */
  async geminiMonths(from: Date, to: Date) {
    let table: string | null;
    try {
      table = billingTableId(this.config.get<string>('BILLING_BQ_TABLE'));
    } catch {
      return { configured: false as const, reason: 'billing_table_invalid' };
    }
    if (!table) return { configured: false as const, reason: 'billing_export_unset' };

    let projects: string[];
    try {
      projects = billingProjects(this.config.get<string>('BILLING_PROJECTS'));
    } catch {
      return { configured: false as const, reason: 'billing_projects_invalid' };
    }

    const cacheKey = `month|${table}|${projects.join(',')}|${from.toISOString()}|${to.toISOString()}`;
    const hit = this.cache.get(cacheKey);
    if (hit && Date.now() - hit.at < BillingExportService.CACHE_MS) {
      return hit.value as {
        configured: true;
        currency: string;
        months: { month: string; netUsd: number }[];
      };
    }

    const projectId = table.split('.')[0]!;
    const rows = await this.query(
      projectId,
      this.location(),
      geminiMonthlySql(table),
      from,
      to,
      projects,
    );
    const currencyWeight = new Map<string, number>();
    const months = rows
      .filter((row) => /^\d{4}-\d{2}$/.test(row.day))
      .map((row) => {
        const netUsd = Math.round((row.cost + row.credit) * 1_000_000) / 1_000_000;
        const currency = row.currency || 'USD';
        currencyWeight.set(currency, (currencyWeight.get(currency) ?? 0) + Math.abs(netUsd));
        return { month: row.day, netUsd };
      });
    const value = {
      configured: true as const,
      currency: [...currencyWeight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD',
      months,
    };
    this.cache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  private location(): string {
    const raw = this.config.get<string>('BILLING_BQ_LOCATION')?.trim() || 'US';
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(raw)) {
      throw new ServiceUnavailableException('billing_location_invalid');
    }
    return raw;
  }

  private creds(): { client_email: string; private_key: string } | null {
    const raw = this.config.get<string>('BILLING_BQ_CREDENTIALS_JSON')?.trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { client_email?: string; private_key?: string };
        if (parsed.client_email && parsed.private_key) {
          return {
            client_email: parsed.client_email,
            private_key: parsed.private_key.replace(/\\n/g, '\n'),
          };
        }
      } catch {
        this.logger.warn('Invalid BILLING_BQ_CREDENTIALS_JSON');
      }
    }
    const ga = this.config.get<string>('GA_SERVICE_ACCOUNT_JSON')?.trim();
    if (ga) {
      try {
        const parsed = JSON.parse(ga) as { client_email?: string; private_key?: string };
        if (parsed.client_email && parsed.private_key) {
          return {
            client_email: parsed.client_email,
            private_key: parsed.private_key.replace(/\\n/g, '\n'),
          };
        }
      } catch {
        this.logger.warn('Invalid GA_SERVICE_ACCOUNT_JSON');
      }
    }
    const email = this.config.get<string>('FIREBASE_CLIENT_EMAIL')?.trim();
    const key = this.config.get<string>('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g, '\n').trim();
    return email && key ? { client_email: email, private_key: key } : null;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const creds = this.creds();
    if (!creds) throw new ServiceUnavailableException('billing_not_configured');
    const now = Math.floor(Date.now() / 1000);
    const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/bigquery',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
      jti: randomUUID(),
    })}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    const jwt = `${unsigned}.${signer.sign(creds.private_key).toString('base64url')}`;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!res.ok || !data.access_token) {
      throw new ServiceUnavailableException(`billing_token_failed_${res.status}`);
    }
    this.token = {
      value: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  }

  private async query(
    projectId: string,
    location: string,
    query: string,
    from: Date,
    to: Date,
    projects: string[],
  ): Promise<BillingUsageRow[]> {
    const token = await this.accessToken();
    const res = await fetch(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          useLegacySql: false,
          location,
          timeoutMs: 20_000,
          parameterMode: 'NAMED',
          queryParameters: [
            {
              name: 'from',
              parameterType: { type: 'TIMESTAMP' },
              parameterValue: { value: from.toISOString() },
            },
            {
              name: 'to',
              parameterType: { type: 'TIMESTAMP' },
              parameterValue: { value: to.toISOString() },
            },
            {
              name: 'projects',
              parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } },
              parameterValue: { arrayValues: projects.map((value) => ({ value })) },
            },
          ],
        }),
      },
    );
    const data = (await res.json().catch(() => ({}))) as QueryResponse;
    if (!res.ok) {
      const message = data.error?.message ?? `billing_query_failed_${res.status}`;
      this.logger.warn(`Billing export query failed: ${message.slice(0, 240)}`);
      throw new ServiceUnavailableException(
        res.status === 403 ? 'billing_no_access' : 'billing_query_failed',
      );
    }
    const finished = data.jobComplete === false ? await this.wait(token, projectId, data) : data;
    return this.readRows(finished);
  }

  private async wait(
    token: string,
    projectId: string,
    started: QueryResponse,
  ): Promise<QueryResponse> {
    const jobId = started.jobReference?.jobId;
    const location = started.jobReference?.location;
    if (!jobId) throw new ServiceUnavailableException('billing_query_failed');
    const url = new URL(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(jobId)}`,
    );
    if (location) url.searchParams.set('location', location);
    url.searchParams.set('timeoutMs', '20000');
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = (await res.json().catch(() => ({}))) as QueryResponse;
    if (!res.ok || data.jobComplete === false) {
      throw new ServiceUnavailableException('billing_query_failed');
    }
    return data;
  }

  private readRows(data: QueryResponse): BillingUsageRow[] {
    const error = data.errors?.[0]?.message ?? data.error?.message;
    if (error) {
      this.logger.warn(`Billing export query error: ${error.slice(0, 240)}`);
      throw new ServiceUnavailableException('billing_query_failed');
    }
    return (data.rows ?? []).map((row) => ({
      day: this.cell(row, 0),
      service: this.cell(row, 1),
      sku: this.cell(row, 2),
      cost: this.num(row, 3),
      credit: this.num(row, 4),
      currency: this.cell(row, 5) || 'USD',
      usageAmount: this.num(row, 6),
      usageUnit: this.cell(row, 7),
    }));
  }

  private cell(row: QueryRow, index: number): string {
    const value = row.f?.[index]?.v;
    return value == null ? '' : String(value);
  }

  private num(row: QueryRow, index: number): number {
    const value = Number(this.cell(row, index));
    return Number.isFinite(value) ? value : 0;
  }
}

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminLlmCostController {
  constructor(private readonly billing: BillingExportService) {}

  @Get('llm-cost')
  async llmCost(@Query('from') from?: string, @Query('to') to?: string) {
    let range: { from: Date; to: Date };
    try {
      range = parseDateRange(from, to);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid from/to date',
      );
    }
    return this.billing.report(range.from, range.to);
  }
}
