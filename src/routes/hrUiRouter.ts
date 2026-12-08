import { Router } from 'express';
import { html, htmlDoc, renderRoute, safe } from '@idaria/plugin-ui-helpers';
import type { HtmlFragment } from '@idaria/plugin-ui-helpers';

import {
  daysUntilBirthday,
  fetchAbsences,
  fetchBirthdays,
  formatGermanDate,
  formatGermanDayMonth,
  formatDuration,
  isAbsentToday,
  isToday,
  type Absence,
  type Birthday,
  type OdooExecutor,
} from './hrDataSource.js';

export interface HrUiRouterOptions {
  /** Shared OdooClient (the integration-odoo plugin's `odoo.client`
   *  service). Required — the plugin's activate() refuses to mount
   *  these routes without it. */
  readonly odooClient: OdooExecutor;
  /** Optional logger — defaults to console.log. */
  readonly log?: (...args: unknown[]) => void;
}

/**
 * Plugin-served HR dashboards for the BROWSER (operator session). Mounted
 * under `/p/agent-odoo-hr` with `auth: 'session'`. Teams tabs use the
 * shell under `/p/agent-odoo-hr/teams` and the `auth: 'teams-sso'` data
 * router from `createHrTeamsDataRouter` instead (idaria#1620).
 *
 * Each route SSR-fetches its data from Odoo HR on every request. With
 * `refreshSeconds: 60` the Tab self-fills — a vacation entered in
 * Odoo surfaces in the Tab within a minute, with zero client-side JS.
 *
 * Errors during the Odoo fetch render an inline banner instead of a
 * crashed 500 — the Tab degrades gracefully when the integration is
 * misconfigured or Odoo is reachable-but-slow.
 */
export function createHrUiRouter(opts: HrUiRouterOptions): Router {
  const router = Router();
  router.get('/birthdays', birthdaysHandler(opts));
  router.get('/absences', absencesHandler(opts));
  return router;
}

/**
 * The Teams-tab data pages (mounted under `/p/agent-odoo-hr/teams/_data`,
 * `auth: 'teams-sso'`): the same pages as the browser view. Absences carry
 * no leave type on either surface. Sick leave is health data (Art. 9 GDPR):
 * `fetchAbsences` does not read it from Odoo, and every row passes
 * `absenceRow`, an allowlist projection.
 */
export function createHrTeamsDataRouter(opts: HrUiRouterOptions): Router {
  const router = Router();
  router.get('/birthdays', birthdaysHandler(opts));
  router.get('/absences', absencesHandler(opts));
  return router;
}

/** What the absences template renders — nothing more reaches the HTML. */
export interface AbsenceRow {
  readonly name: string;
  readonly department: string;
  readonly fromDate: string;
  readonly toDate: string;
  readonly substitute?: string;
  readonly durationDays?: number;
}

/**
 * Allowlist projection — person, department, from–to, duration, substitute.
 * New Absence fields stay out unless added here on purpose.
 */
export function absenceRow(a: Absence): AbsenceRow {
  return {
    name: a.name,
    department: a.department,
    fromDate: a.fromDate,
    toDate: a.toDate,
    ...(a.substitute ? { substitute: a.substitute } : {}),
    ...(typeof a.durationDays === 'number' ? { durationDays: a.durationDays } : {}),
  };
}

function birthdaysHandler(opts: HrUiRouterOptions) {
  const log = opts.log ?? ((m: unknown) => console.log(m));
  return renderRoute(async () => {
      let items: readonly Birthday[] = [];
      let fetchFailed = false;
      try {
        items = await fetchBirthdays(opts.odooClient);
      } catch (err) {
        fetchFailed = true;
        logFetchFailure(log, 'birthdays', err);
      }
      const now = new Date();
      const today = items.filter((b) => isToday(b.dateOfBirth, now));
      const upcoming = [...items]
        .filter((b) => !isToday(b.dateOfBirth, now))
        .map((b) => ({ ...b, in: daysUntilBirthday(b.dateOfBirth, now) }))
        .sort((a, b) => a.in - b.in)
        .slice(0, 10);

      return htmlDoc({
        title: 'HR — Geburtstage',
        refreshSeconds: 60,
        body: html`
          <main class="max-w-2xl mx-auto p-6 space-y-6">
            <header>
              <h1 class="text-2xl font-semibold tracking-tight">Geburtstage</h1>
              <p class="text-sm text-slate-500">
                Heute &amp; nächste 4 Wochen. Aktualisiert sich alle 60 s
                aus Odoo HR.
              </p>
            </header>

            ${fetchFailed ? errorBanner() : ''}

            <section>
              <h2 class="text-sm uppercase tracking-wider text-slate-500 mb-2">
                Heute
              </h2>
              ${today.length === 0
                ? safe(
                    '<p class="text-sm text-slate-400 italic">Heute hat niemand Geburtstag.</p>',
                  )
                : html`
                    <ul class="space-y-2">
                      ${today.map(
                        (b) => html`
                          <li
                            class="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
                          >
                            <div>
                              <div class="text-base font-medium text-amber-900">
                                🎉 ${b.name}
                              </div>
                              <div class="text-xs text-amber-700/80 mt-0.5">
                                ${b.department}
                              </div>
                            </div>
                            <div class="text-xs uppercase tracking-wider text-amber-700">
                              heute
                            </div>
                          </li>
                        `,
                      )}
                    </ul>
                  `}
            </section>

            <section>
              <h2 class="text-sm uppercase tracking-wider text-slate-500 mb-2">
                Demnächst
              </h2>
              ${upcoming.length === 0
                ? safe(
                    '<p class="text-sm text-slate-400 italic">Keine Geburtstage in den nächsten Wochen.</p>',
                  )
                : html`
                    <ul class="space-y-2">
                      ${upcoming.map(
                        (b) => html`
                          <li
                            class="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3"
                          >
                            <div>
                              <div class="text-sm font-medium text-slate-900">
                                ${b.name}
                              </div>
                              <div class="text-xs text-slate-500 mt-0.5">
                                ${b.department}
                              </div>
                            </div>
                            <div class="text-right">
                              <div class="text-sm font-mono text-slate-700">
                                ${formatGermanDayMonth(b.dateOfBirth)}
                              </div>
                              <div class="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
                                in ${b.in === 1 ? '1 Tag' : `${b.in} Tagen`}
                              </div>
                            </div>
                          </li>
                        `,
                      )}
                    </ul>
                  `}
            </section>

            <footer class="text-[10px] uppercase tracking-wider text-slate-400 pt-4 border-t border-slate-200">
              Quelle: Odoo HR · hr.employee · ${new Date().toISOString().slice(11, 19)} UTC
            </footer>
          </main>
        `,
      });
    });
}

function absencesHandler(opts: HrUiRouterOptions) {
  const log = opts.log ?? ((m: unknown) => console.log(m));
  return renderRoute(async () => {
    let rows: readonly AbsenceRow[] = [];
    let fetchFailed = false;
    try {
      rows = (await fetchAbsences(opts.odooClient)).map(absenceRow);
    } catch (err) {
      fetchFailed = true;
      logFetchFailure(log, 'absences', err);
    }
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const todayList = rows.filter((a) => isAbsentToday(a, now));
    const upcoming = rows
      .filter((a) => !isAbsentToday(a, now) && a.fromDate > todayIso)
      .sort((a, b) => a.fromDate.localeCompare(b.fromDate))
      .slice(0, 10);

    return htmlDoc({
      title: 'HR — Abwesenheiten',
      refreshSeconds: 60,
      body: html`
        <main class="max-w-2xl mx-auto p-6 space-y-6">
          <header>
            <h1 class="text-2xl font-semibold tracking-tight">
              Abwesenheiten
            </h1>
            <p class="text-sm text-slate-500">
              Wer ist heute weg, wer kommt als Nächstes. Aktualisiert sich
              alle 60 s aus Odoo HR.
            </p>
          </header>

          ${fetchFailed ? errorBanner() : ''}

          <section>
            <h2 class="text-sm uppercase tracking-wider text-slate-500 mb-2">
              Heute weg (${todayList.length})
            </h2>
            ${todayList.length === 0
              ? safe(
                  '<p class="text-sm text-slate-400 italic">Niemand ist heute abwesend.</p>',
                )
              : html`
                  <ul class="space-y-2">
                    ${todayList.map(
                      (a) => html`
                        <li
                          class="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4"
                        >
                          <div>
                            <div class="text-base font-medium text-slate-900">
                              ${a.name}
                            </div>
                            <div class="text-xs text-slate-500 mt-0.5">
                              ${a.department}
                            </div>
                            ${a.substitute
                              ? html`
                                  <div class="text-xs text-slate-600 mt-2">
                                    Vertretung:
                                    <span class="font-medium">${a.substitute}</span>
                                  </div>
                                `
                              : ''}
                          </div>
                          <div class="text-right shrink-0">
                            <div class="text-xs font-mono text-slate-500">
                              bis ${formatGermanDate(a.toDate)}
                            </div>
                            ${duration(a)}
                          </div>
                        </li>
                      `,
                    )}
                  </ul>
                `}
          </section>

          <section>
            <h2 class="text-sm uppercase tracking-wider text-slate-500 mb-2">
              Demnächst (${upcoming.length})
            </h2>
            ${upcoming.length === 0
              ? safe(
                  '<p class="text-sm text-slate-400 italic">Keine geplanten Abwesenheiten.</p>',
                )
              : html`
                  <ul class="space-y-2">
                    ${upcoming.map(
                      (a) => html`
                        <li
                          class="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3"
                        >
                          <div>
                            <div class="text-sm font-medium text-slate-900">
                              ${a.name}
                            </div>
                            <div class="text-xs text-slate-500 mt-0.5">
                              ${a.department}
                            </div>
                          </div>
                          <div class="text-right">
                            <div class="text-xs font-mono text-slate-500">
                              ${formatGermanDate(a.fromDate)} –
                              ${formatGermanDate(a.toDate)}
                            </div>
                            ${duration(a)}
                          </div>
                        </li>
                      `,
                    )}
                  </ul>
                `}
          </section>

          <footer class="text-[10px] uppercase tracking-wider text-slate-400 pt-4 border-t border-slate-200">
            Quelle: Odoo HR · hr.leave · ${new Date().toISOString().slice(11, 19)} UTC
          </footer>
        </main>
      `,
    });
  });
}


function duration(a: AbsenceRow): HtmlFragment | '' {
  if (typeof a.durationDays !== 'number') return '';
  return html`
    <div class="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
      ${formatDuration(a.durationDays)}
    </div>
  `;
}

/**
 * ADR 0406 applied to the pages: a failed Odoo read shows a stable code and a
 * fixed sentence; the original error goes to the plugin log under the same
 * code. Odoo's text never reaches the page.
 */
export const FETCH_FAILED_CODE = 'odoo_read_failed';

function logFetchFailure(
  log: (...args: unknown[]) => void,
  page: 'birthdays' | 'absences',
  err: unknown,
): void {
  const name = err instanceof Error ? err.name : typeof err;
  const message = err instanceof Error ? err.message : String(err);
  log(`[agent-odoo-hr] ${page} fetch failed (${FETCH_FAILED_CODE}): ${name}: ${message}`);
}

function errorBanner(): HtmlFragment {
  return html`
    <div
      class="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
    >
      <strong class="block text-sm font-semibold mb-1">
        Odoo HR konnte nicht gelesen werden
      </strong>
      <p class="text-rose-900/80">
        Code <code>${FETCH_FAILED_CODE}</code>. Die Ursache steht im Server-Log.
      </p>
      <p class="mt-2 text-rose-700/80">
        Das Tab versucht die Abfrage in 60 s erneut.
      </p>
    </div>
  `;
}
