/**
 * Teams-tab surface (byte5ai/idaria#1620): data-free shell, fail-closed
 * teams-sso data mount, manifest declaration — and the privacy rule that the
 * Teams absences view never carries the leave type (sick leave = health data).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';

import { TEAMS_MOUNT_PATH, UI_MOUNT_PATH } from '../src/plugin.js';
import { createHrTeamsDataRouter, createHrUiRouter } from '../src/routes/hrUiRouter.js';
import type { OdooExecutor } from '../src/routes/hrDataSource.js';
import { TEAMS_TAB_DATA_SEGMENT, createTeamsTabRouters } from '../src/routes/teamsTabRouter.js';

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
  const calls: string[] = [];
  const leaveFields: unknown[] = [];
  let server: Server;
  let base: string;

  before(async () => {
    const opts = { odooClient: fakeOdoo(calls, leaveFields), log: () => {} };
    const teams = createTeamsTabRouters({
      mountPath: TEAMS_MOUNT_PATH,
      dataSegment: TEAMS_TAB_DATA_SEGMENT,
      pages: [
        { path: '/birthdays', title: 'Geburtstage' },
        { path: '/absences', title: 'Abwesenheiten' },
      ],
      dataRouter: createHrTeamsDataRouter(opts),
    });
    const app = express();
    // Stand-in for the kernel: `x-test-sso: 1` marks a verified Teams user.
    app.use(
      TEAMS_MOUNT_PATH + TEAMS_TAB_DATA_SEGMENT,
      (req, _res, next) => {
        if (req.header('x-test-sso') === '1') {
          (req as { teamsSsoUser?: unknown }).teamsSsoUser = { oid: 'o', tenantId: 't', appId: 'a' };
        }
        next();
      },
      teams.data,
    );
    app.use(TEAMS_MOUNT_PATH, teams.shell);
    app.use(UI_MOUNT_PATH, createHrUiRouter(opts));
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
      assert.ok(body.includes(`"${TEAMS_MOUNT_PATH}/_data${page}"`), 'shell fetches its data path');
    }
  });

  it('data router answers 401 without req.teamsSsoUser', async () => {
    for (const page of ['/birthdays', '/absences']) {
      const before = calls.length;
      const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data${page}`);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { code: 'auth.teams_sso_required' });
      assert.equal(calls.length, before, 'no Odoo read before auth');
    }
  });

  it('Teams birthdays are served unchanged', async () => {
    const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/birthdays`, { headers: { 'x-test-sso': '1' } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Erika Mustermann/);
  });

  it('Teams absences omit the leave type (no label, badge, attribute or raw name)', async () => {
    const res = await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/absences`, { headers: { 'x-test-sso': '1' } });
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
    const res = await fetch(`${base}${UI_MOUNT_PATH}/absences`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /Erika Mustermann/);
    assert.ok(!body.includes(LEAVE_TYPE_NAME));
    for (const marker of LEAVE_TYPE_MARKERS) assert.doesNotMatch(body, marker);
  });

  it('reads only the allowlisted hr.leave fields (no leave type, no free text)', async () => {
    leaveFields.length = 0;
    await (await fetch(`${base}${UI_MOUNT_PATH}/absences`)).text();
    await (await fetch(`${base}${TEAMS_MOUNT_PATH}/_data/absences`, { headers: { 'x-test-sso': '1' } })).text();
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

  // The floor is the exact plugin-api devDependency (ADR 0405 §8); 1.121.0 is
  // above 1.78.0 (capability plugins) and 1.51.0 (auth: teams-sso).
  it('requires a core with capability plugins and auth: teams-sso (>= 1.121.0)', () => {
    assert.match(manifest, /^ {2}core: ">=1\.121\.0 <2\.0"$/m);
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
    app.use(
      TEAMS_MOUNT_PATH + TEAMS_TAB_DATA_SEGMENT,
      (req, _res, next) => {
        (req as { teamsSsoUser?: unknown }).teamsSsoUser = { oid: 'o', tenantId: 't', appId: 'a' };
        next();
      },
      createHrTeamsDataRouter(opts),
    );
    app.use(UI_MOUNT_PATH, createHrUiRouter(opts));
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  after(() => {
    server.close();
  });

  it('shows a fixed sentence and a code, never the Odoo error text; logs the original', async () => {
    logged.length = 0;
    for (const path of [
      `${TEAMS_MOUNT_PATH}/_data/birthdays`,
      `${TEAMS_MOUNT_PATH}/_data/absences`,
      `${UI_MOUNT_PATH}/birthdays`,
      `${UI_MOUNT_PATH}/absences`,
    ]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
      const body = await res.text();
      assert.match(body, /Odoo HR konnte nicht gelesen werden/, path);
      assert.match(body, /odoo_read_failed/, path);
      assert.doesNotMatch(body, /acme-prod|AccessError|uid 42|does not exist/, `${path}: Odoo text reached the page`);
    }
    const lines = logged.map((args) => args.map(String).join(' '));
    assert.equal(lines.length, 4);
    assert.ok(lines.every((l) => l.includes('odoo_read_failed') && l.includes(ODOO_TEXT)));
  });
});
