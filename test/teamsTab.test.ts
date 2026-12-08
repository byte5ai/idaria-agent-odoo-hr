/**
 * Teams-tab surface (byte5ai/idaria#1620): data-free shell, fail-closed
 * teams-sso data mount, access scope per page (ADR 0424), manifest
 * declaration — and the privacy rule that the Teams absences view never
 * carries the leave type (sick leave = health data).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { Express, RequestHandler } from 'express';

import { PAGES, TEAMS_DATA_PATH, TEAMS_MOUNT_PATH, UI_MOUNT_PATH } from '../src/plugin.js';
import { createHrPageRouter, type HrUiRouterOptions } from '../src/routes/hrUiRouter.js';
import type { OdooExecutor } from '../src/routes/hrDataSource.js';
import { scopedRouter } from '../src/routes/scopedRouter.js';
import {
  NO_ACCESS_TEXT,
  TEAMS_TAB_DATA_SEGMENT,
  createTeamsTabShell,
  teamsSsoOnly,
} from '../src/routes/teamsTabRouter.js';

const ALL_SCOPES = 'hr.birthdays,hr.absences';

/**
 * Stand-in for the kernel: `x-test-sso: 1` marks a verified Teams user;
 * `x-test-scopes` lists the scopes the kernel states on `req.idariaCaller`.
 * Without that header the kernel stated no caller.
 */
const standInKernel: RequestHandler = (req, _res, next) => {
  if (req.header('x-test-sso') === '1') {
    (req as { teamsSsoUser?: unknown }).teamsSsoUser = { oid: 'o', tenantId: 't', appId: 'a' };
  }
  const scopes = req.header('x-test-scopes');
  if (scopes !== undefined) {
    (req as { idariaCaller?: unknown }).idariaCaller = Object.freeze({
      kind: req.header('x-test-sso') === '1' ? 'teams-sso' : 'session',
      principal: 'user:erika.mustermann@example.test',
      administrator: false,
      scopes: scopes
        .split(',')
        .filter((id) => id.length > 0)
        .map((id) => ({ id, via: 'binding' })),
    });
  }
  next();
};

/** Mounts the pages the way activate() registers them: one prefix per page
 *  and surface, each behind its scope. */
function mountPages(app: Express, opts: HrUiRouterOptions): void {
  for (const p of PAGES) {
    app.use(
      TEAMS_DATA_PATH + p.path,
      standInKernel,
      teamsSsoOnly(scopedRouter(p.scope, createHrPageRouter(p.routeId, opts), opts.log ?? (() => {}))),
    );
    app.use(
      UI_MOUNT_PATH + p.path,
      standInKernel,
      scopedRouter(p.scope, createHrPageRouter(p.routeId, opts), opts.log ?? (() => {})),
    );
  }
}

const SSO = { 'x-test-sso': '1', 'x-test-scopes': ALL_SCOPES };
const SESSION = { 'x-test-scopes': ALL_SCOPES };

const LEAVE_TYPE_NAME = 'Krankheit (AU-Bescheinigung)';

function isoDay(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Fake Odoo: one sick leave running today, one sick leave next week. */
/** The only hr.leave fields the absences pages may request. */
const LEAVE_FIELDS = ['id', 'employee_id', 'date_from', 'date_to', 'state', 'department_id', 'number_of_days'];

function fakeOdoo(calls: string[], leaveFields: unknown[] = []): OdooExecutor {
  return {
    async execute(req) {
      calls.push(req.model);
      if (req.model === 'hr.leave') leaveFields.push(req.kwargs['fields']);
      if (req.model === 'hr.leave') {
        return [
          {
            id: 1,
            employee_id: [7, 'Erika Mustermann'],
            holiday_status_id: [3, LEAVE_TYPE_NAME],
            date_from: `${isoDay(-1)} 07:00:00`,
            date_to: `${isoDay(1)} 16:00:00`,
            state: 'validate',
            department_id: [2, 'Engineering'],
            number_of_days: 3,
          },
          {
            id: 2,
            employee_id: [8, 'Max Beispiel'],
            holiday_status_id: [3, LEAVE_TYPE_NAME],
            date_from: `${isoDay(7)} 07:00:00`,
            date_to: `${isoDay(7)} 16:00:00`,
            state: 'validate',
            department_id: [2, 'Engineering'],
            number_of_days: 0.5,
          },
        ];
      }
      if (req.model === 'hr.employee') {
        return [
          { id: 7, name: 'Erika Mustermann', birthday: `1990-${isoDay(3).slice(5)}`, department_id: [2, 'Engineering'] },
        ];
      }
      throw new Error(`unexpected model ${req.model}`);
    },
  };
}

/** Every leave-type label and badge class an absences page could carry. */
const LEAVE_TYPE_MARKERS = [
  /krank/i,
  /sick/i,
  /urlaub/i,
  /fortbildung/i,
  /elternzeit/i,
  /remote/i,
  /bg-(emerald|rose|indigo|violet|sky)-100/,
  /holiday_status/i,
];

describe('Teams tab surface', () => {
  const guardLog: string[] = [];
  const calls: string[] = [];
  const leaveFields: unknown[] = [];
  let server: Server;
  let base: string;

  before(async () => {
    const opts = { odooClient: fakeOdoo(calls, leaveFields), log: (...args: unknown[]) => void guardLog.push(args.map(String).join(' ')) };
    const shell = createTeamsTabShell({
      mountPath: TEAMS_MOUNT_PATH,
      dataSegment: TEAMS_TAB_DATA_SEGMENT,
      pages: [
        { path: '/birthdays', title: 'Geburtstage' },
        { path: '/absences', title: 'Abwesenheiten' },
      ],
    });
    const app = express();
    mountPages(app, opts);
    app.use(TEAMS_MOUNT_PATH, shell);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  after(() => {
    server.close();
  });

  it('shell pages contain no data and never touch Odoo', async () => {
    for (const page of ['/birthdays', '/absences']) {
      const before = calls.length;
      const res = await fetch(`${base}${TEAMS_MOUNT_PATH}${page}`);
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.equal(calls.length, before, 'shell must not query Odoo');
      assert.doesNotMatch(body, /Erika|Max Beispiel|Engineering/);
      assert.match(body, /sha384-brW9AazbKR2dYw2DucGgWCCcmrm2oBFV4HQidyuyZRI\/TnAkmOOnTARSTdps3Hwt/);
      // A 403 reads as a request for access, in German or English; no scope named.
      assert.ok(body.includes(NO_ACCESS_TEXT.de) && body.includes(NO_ACCESS_TEXT.en), 'shell carries the no-access text');
      assert.doesNotMatch(body, /hr\.(birthdays|absences|records)/);
      assert.ok(body.includes(`"${TEAMS_MOUNT_PATH}/_data${page}"`), 'shell fetches its data path');
    }
  });

  it('data router answers 401 without req.teamsSsoUser', async () => {
    for (const page of ['/birthdays', '/absences']) {
      const before = calls.length;
      const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data${page}`, { headers: SESSION });
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { code: 'auth.teams_sso_required' });
      assert.equal(calls.length, before, 'no Odoo read before auth');
    }
  });

  it('refuses every page when the kernel stated no caller (fail closed) and logs route and reason, not the caller', async () => {
    guardLog.length = 0;
    for (const path of [
      `${TEAMS_DATA_PATH}/birthdays`,
      `${TEAMS_DATA_PATH}/absences`,
      `${UI_MOUNT_PATH}/birthdays`,
      `${UI_MOUNT_PATH}/absences`,
    ]) {
      const before = calls.length;
      const res = await fetch(`${base}${path}`, { headers: { 'x-test-sso': '1' } });
      assert.equal(res.status, 403, path);
      const body = (await res.json()) as { code: string; message: string };
      assert.equal(body.code, 'access.scope_required', path);
      assert.doesNotMatch(JSON.stringify(body), /hr\./, `${path}: the refusal names a scope`);
      assert.equal(calls.length, before, `${path}: Odoo read without the scope`);
    }
    assert.equal(guardLog.length, 4);
    assert.ok(guardLog.every((l) => /refused \/p\/agent-odoo-hr\/.+ \(access\.scope_required\): scope=hr\.\w+ reason=no_caller/.test(l)), guardLog.join('\n'));
  });

  it('serves each page only to a caller who holds its own scope', async () => {
    const onlyBirthdays = { 'x-test-sso': '1', 'x-test-scopes': 'hr.birthdays' };
    assert.equal((await fetch(`${base}${TEAMS_DATA_PATH}/birthdays`, { headers: onlyBirthdays })).status, 200);
    const before = calls.length;
    const refused = await fetch(`${base}${TEAMS_DATA_PATH}/absences`, { headers: onlyBirthdays });
    assert.equal(refused.status, 403);
    assert.equal(calls.length, before, 'no Odoo read for the refused page');

    const onlyAbsences = { 'x-test-scopes': 'hr.absences' };
    assert.equal((await fetch(`${base}${UI_MOUNT_PATH}/absences`, { headers: onlyAbsences })).status, 200);
    assert.equal((await fetch(`${base}${UI_MOUNT_PATH}/birthdays`, { headers: onlyAbsences })).status, 403);

    const scopeOfOtherTools = { 'x-test-sso': '1', 'x-test-scopes': 'hr.records' };
    assert.equal((await fetch(`${base}${TEAMS_DATA_PATH}/birthdays`, { headers: scopeOfOtherTools })).status, 403);
  });

  it('Teams birthdays are served unchanged', async () => {
    const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/birthdays`, { headers: SSO });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Erika Mustermann/);
  });

  it('Teams absences omit the leave type (no label, badge, attribute or raw name)', async () => {
    const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/absences`, { headers: SSO });
    assert.equal(res.status, 200);
    const body = await res.text();
    // Person, from–to and duration are there …
    assert.match(body, /Erika Mustermann/);
    assert.match(body, /Max Beispiel/);
    const [y, m, d] = isoDay(7).split('-');
    assert.ok(body.includes(`${d}.${m}.${y}`), 'from–to date rendered');
    assert.match(body, /3 Tage/);
    assert.match(body, /0,5 Tage/);
    // … the leave type is not, in any form.
    assert.ok(!body.includes(LEAVE_TYPE_NAME));
    for (const marker of LEAVE_TYPE_MARKERS) assert.doesNotMatch(body, marker);
  });

  it('the browser view carries no leave type either', async () => {
    const res = await fetch(`${base}${UI_MOUNT_PATH}/absences`, { headers: SESSION });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /Erika Mustermann/);
    assert.ok(!body.includes(LEAVE_TYPE_NAME));
    for (const marker of LEAVE_TYPE_MARKERS) assert.doesNotMatch(body, marker);
  });

  it('reads only the allowlisted hr.leave fields (no leave type, no free text)', async () => {
    leaveFields.length = 0;
    await (await fetch(`${base}${UI_MOUNT_PATH}/absences`, { headers: SESSION })).text();
    await (await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/absences`, { headers: SSO })).text();
    assert.equal(leaveFields.length, 2, 'precondition: both absences queries ran');
    for (const requested of leaveFields) assert.deepEqual(requested, LEAVE_FIELDS);
  });
});

describe('manifest', () => {
  const manifest = readFileSync(join(process.cwd(), 'manifest.yaml'), 'utf8');

  it('declares the Teams mount under permissions.public_paths', () => {
    const block = manifest.match(/^permissions:\n((?:[ #].*\n|\n)*)/m)?.[1] ?? '';
    const paths = block.match(/^ {2}public_paths:\n((?: {4}- .*\n)+)/m)?.[1] ?? '';
    assert.ok(paths.includes(`- "${TEAMS_MOUNT_PATH}"`), `public_paths must list ${TEAMS_MOUNT_PATH}`);
  });

  // The floor is the exact plugin-api devDependency (ADR 0405 §8); 1.135.0 is
  // the first core that enforces access scopes at routes and tools and
  // publishes ctx.accessScopes (ADR 0424 §11), above 1.78.0 (capability
  // plugins) and 1.51.0 (auth: teams-sso).
  it('requires a core that enforces access scopes (>= 1.135.0)', () => {
    assert.match(manifest, /^ {2}core: ">=1\.135\.0 <2\.0"$/m);
  });
});

describe('Odoo failure on a page', () => {
  const ODOO_TEXT = 'database "acme-prod" does not exist; AccessError: hr.leave for uid 42';
  const logged: unknown[][] = [];
  let server: Server;
  let base: string;

  before(async () => {
    const failing: OdooExecutor = {
      async execute() {
        throw new Error(ODOO_TEXT);
      },
    };
    const opts = { odooClient: failing, log: (...args: unknown[]) => void logged.push(args) };
    const app = express();
    mountPages(app, opts);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  after(() => {
    server.close();
  });

  it('shows a fixed sentence and a code, never the Odoo error text; logs code and error name only', async () => {
    logged.length = 0;
    for (const [path, headers] of [
      [`${TEAMS_MOUNT_PATH}/_data/birthdays`, SSO],
      [`${TEAMS_MOUNT_PATH}/_data/absences`, SSO],
      [`${UI_MOUNT_PATH}/birthdays`, SESSION],
      [`${UI_MOUNT_PATH}/absences`, SESSION],
    ] as const) {
      const res = await fetch(`${base}${path}`, { headers });
      assert.equal(res.status, 200, path);
      const body = await res.text();
      assert.match(body, /Odoo HR konnte nicht gelesen werden/, path);
      assert.match(body, /odoo_read_failed/, path);
      assert.doesNotMatch(body, /acme-prod|AccessError|uid 42|does not exist/, `${path}: Odoo text reached the page`);
    }
    const lines = logged.map((args) => args.map(String).join(' '));
    assert.equal(lines.length, 4);
    assert.ok(lines.every((l) => l.includes('odoo_read_failed') && l.endsWith(': Error')), lines.join('\n'));
    assert.ok(lines.every((l) => !l.includes(ODOO_TEXT) && !/acme-prod|uid 42/.test(l)), 'the Odoo message stays out of the log');
  });
});
