/**
 * HR data source — Odoo HR-module reads via the shared `odoo.client`
 * service (published by @idaria/integration-odoo). Returns the same
 * shape the templates render so the route handlers don't care whether
 * the data is real or mocked.
 *
 * Errors are caught by the route handler — an Odoo outage surfaces as a
 * fixed banner with the code `odoo_read_failed` instead of breaking the
 * Tab.
 */

export interface Birthday {
  readonly name: string;
  readonly department: string;
  /** ISO date `YYYY-MM-DD` — Odoo's stored format. */
  readonly dateOfBirth: string;
}

export interface Absence {
  readonly name: string;
  readonly department: string;
  /** ISO date `YYYY-MM-DD` inclusive. */
  readonly fromDate: string;
  /** ISO date `YYYY-MM-DD` inclusive. */
  readonly toDate: string;
  readonly substitute?: string;
  /** Odoo's `number_of_days` (may be fractional, e.g. 0.5) when set. */
  readonly durationDays?: number;
}

/**
 * Minimal Odoo executor contract. Matches the `execute(req)` signature
 * the integration-odoo plugin's `OdooClient` exposes. Declaring it
 * locally avoids a hard TypeScript dependency on @idaria/integration-
 * odoo — the runtime dependency is already declared in manifest.yaml's
 * depends_on chain.
 */
export interface OdooExecutor {
  execute(req: {
    model: string;
    method: string;
    positionalArgs: unknown[];
    kwargs: Record<string, unknown>;
  }): Promise<unknown>;
}

/* ---------- Birthdays ----------------------------------------------- */

interface OdooEmployeeRow {
  id: number;
  name: string;
  birthday: string | false;
  department_id: [number, string] | false;
}

export async function fetchBirthdays(
  client: OdooExecutor,
): Promise<readonly Birthday[]> {
  // Pull active employees with a stored birthday. Odoo can't filter "in
  // the next 30 days" server-side because the year embedded in `birthday`
  // is the birth year — we filter client-side after re-projecting day
  // and month against the current year.
  const raw = (await client.execute({
    model: 'hr.employee',
    method: 'search_read',
    positionalArgs: [
      [
        ['active', '=', true],
        ['birthday', '!=', false],
      ],
    ],
    kwargs: {
      fields: ['id', 'name', 'birthday', 'department_id'],
      limit: 500,
      order: 'name asc',
    },
  })) as OdooEmployeeRow[];

  return raw.map(
    (r): Birthday => ({
      name: r.name,
      department: Array.isArray(r.department_id)
        ? (r.department_id[1] ?? '—')
        : '—',
      dateOfBirth: typeof r.birthday === 'string' ? r.birthday : '',
    }),
  ).filter((b) => b.dateOfBirth.length > 0);
}

/* ---------- Absences ------------------------------------------------ */

interface OdooLeaveRow {
  id: number;
  employee_id: [number, string] | false;
  date_from: string | false;
  date_to: string | false;
  state: string;
  department_id?: [number, string] | false;
  number_of_days?: number | false;
}

export async function fetchAbsences(
  client: OdooExecutor,
): Promise<readonly Absence[]> {
  // Surface validated leaves that overlap a 30-day window centred on
  // today. The Tab template later splits them into "today" vs "upcoming".
  const today = new Date().toISOString().slice(0, 10);
  const horizon = (() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 60);
    return d.toISOString().slice(0, 10);
  })();
  const raw = (await client.execute({
    model: 'hr.leave',
    method: 'search_read',
    positionalArgs: [
      [
        ['state', 'in', ['validate', 'validate1']],
        ['date_to', '>=', today],
        ['date_from', '<=', horizon],
      ],
    ],
    kwargs: {
      // No `holiday_status_id`: the leave type (sick leave is health data,
      // Art. 9 GDPR) is never read, so no page can show it.
      fields: [
        'id',
        'employee_id',
        'date_from',
        'date_to',
        'state',
        'department_id',
        'number_of_days',
      ],
      limit: 200,
      order: 'date_from asc',
    },
  })) as OdooLeaveRow[];

  return raw
    .map((r): Absence | null => {
      if (!Array.isArray(r.employee_id)) return null;
      if (typeof r.date_from !== 'string' || typeof r.date_to !== 'string') {
        return null;
      }
      return {
        name: r.employee_id[1] ?? '—',
        department: Array.isArray(r.department_id)
          ? (r.department_id[1] ?? '—')
          : '—',
        // Odoo returns datetime ('YYYY-MM-DD HH:MM:SS') — strip the time
        // since the Tab template renders date-only.
        fromDate: r.date_from.slice(0, 10),
        toDate: r.date_to.slice(0, 10),
        ...(typeof r.number_of_days === 'number' && r.number_of_days > 0
          ? { durationDays: r.number_of_days }
          : {}),
      };
    })
    .filter((a): a is Absence => a !== null);
}


/* ---------- Helpers shared by the route templates ------------------- */

export function isToday(dateOfBirth: string, now: Date = new Date()): boolean {
  const [, m, d] = dateOfBirth.split('-');
  const todayM = String(now.getUTCMonth() + 1).padStart(2, '0');
  const todayD = String(now.getUTCDate()).padStart(2, '0');
  return m === todayM && d === todayD;
}

export function daysUntilBirthday(
  dateOfBirth: string,
  now: Date = new Date(),
): number {
  const [, m, d] = dateOfBirth.split('-');
  if (!m || !d) return Number.POSITIVE_INFINITY;
  const year = now.getUTCFullYear();
  const candidate = new Date(Date.UTC(year, Number(m) - 1, Number(d)));
  if (candidate.getTime() < now.getTime() - 24 * 3600 * 1000) {
    candidate.setUTCFullYear(year + 1);
  }
  const ms = candidate.getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / (24 * 3600 * 1000)));
}

export function isAbsentToday(
  absence: Pick<Absence, 'fromDate' | 'toDate'>,
  now: Date = new Date(),
): boolean {
  const todayIso = now.toISOString().slice(0, 10);
  return absence.fromDate <= todayIso && todayIso <= absence.toDate;
}

export function formatGermanDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}

export function formatGermanDayMonth(iso: string): string {
  const [, m, d] = iso.split('-');
  if (!m || !d) return iso;
  return `${d}.${m}.`;
}

export function formatDuration(days: number): string {
  const n = Number.isInteger(days) ? String(days) : days.toFixed(1).replace('.', ',');
  return days === 1 ? '1 Tag' : `${n} Tage`;
}
