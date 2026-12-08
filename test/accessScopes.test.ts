/**
 * ADR 0424 — access scopes: the manifest declares exactly the scopes the code
 * uses, the kernel's own reader accepts every entry, and activate() registers
 * nothing without ctx.accessScopes and every page and tool with its scope.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseAccessScopesDeclaration } from '@idaria/plugin-api';
import type {
  AccessScopesAccessor,
  LocalSubAgentTool,
  PluginContext,
  RouteRegisterOptions,
  ToolRegistrationOptions,
} from '@idaria/plugin-api';

import { HR_ACCESS_SCOPES } from '../src/accessScopes.js';
import { activate, TEAMS_DATA_PATH, TEAMS_MOUNT_PATH, UI_MOUNT_PATH } from '../src/plugin.js';
import type { OdooExecutor } from '../src/routes/hrDataSource.js';
import { HR_TOOL_NAMES } from '../src/toolDocs.js';

const manifest = readFileSync(join(process.cwd(), 'manifest.yaml'), 'utf8');

/**
 * Reads `permissions.access_scopes` from manifest.yaml. The repo has no YAML
 * parser; the block has one fixed shape (id, label and reason as en/de maps),
 * and a drift from it makes this reader return fewer entries, which the
 * tests below catch.
 */
function declaredAccessScopes(): unknown[] {
  const block = manifest.match(/^ {2}access_scopes:\n((?: {4}.*\n|\n)+)/m)?.[1] ?? '';
  return block
    .split(/^ {4}- /m)
    .slice(1)
    .map((entry) => {
      const id = entry.match(/^id: "([^"]*)"/)?.[1];
      const text = (key: string): Record<string, string> => {
        const map = entry.match(new RegExp(`^ {6}${key}:\\n((?: {8}[a-z]{2}: ".*"\\n)+)`, 'm'))?.[1] ?? '';
        return Object.fromEntries([...map.matchAll(/^ {8}([a-z]{2}): "(.*)"$/gm)].map((m) => [m[1], m[2]]));
      };
      return { id, label: text('label'), reason: text('reason') };
    });
}

describe('manifest permissions.access_scopes', () => {
  it('declares exactly the scopes the code uses, all valid for the kernel', () => {
    const raw = declaredAccessScopes();
    const parsed = parseAccessScopesDeclaration(raw);
    assert.deepEqual(parsed.rejected, []);
    assert.deepEqual(
      parsed.scopes.map((s) => s.id).sort(),
      Object.values(HR_ACCESS_SCOPES).sort(),
    );
    for (const scope of parsed.scopes) {
      assert.deepEqual(Object.keys(scope.label).sort(), ['de', 'en'], `${scope.id}: label en + de`);
      assert.deepEqual(Object.keys(scope.reason).sort(), ['de', 'en'], `${scope.id}: reason en + de`);
    }
  });
});

interface RouteCall {
  readonly prefix: string;
  readonly options: RouteRegisterOptions | undefined;
}

interface ToolCall {
  readonly name: string;
  readonly options: ToolRegistrationOptions | undefined;
}

const tool = (name: string): LocalSubAgentTool => ({
  spec: { name, description: name, input_schema: { type: 'object', properties: {}, required: [] } },
  handle: async () => 'ok',
});

const accessScopes: AccessScopesAccessor = {
  routeCallerHolds: async () => ({ outcome: 'refused', reason: 'no_caller' }),
  turnAudienceHolds: async () => ({ outcome: 'refused', reason: 'unattributed' }),
};

function fakeCtx(withAccessScopes: boolean, failRouteAt = -1): {
  ctx: PluginContext;
  routes: RouteCall[];
  tools: ToolCall[];
  uiRoutes: string[];
  live: () => number;
} {
  const routes: RouteCall[] = [];
  const tools: ToolCall[] = [];
  const uiRoutes: string[] = [];
  let live = 0;
  const handle = (): (() => void) => {
    live += 1;
    return () => {
      live -= 1;
    };
  };
  const odooClient: OdooExecutor = { execute: async () => [] };
  const ctx = {
    log: () => {},
    services: {
      get: (name: string) =>
        name === 'odoo.agentToolkit.hr'
          ? { tools: [tool('query_graph'), tool('odoo_execute')] }
          : name === 'odoo.client'
            ? odooClient
            : undefined,
    },
    routes: {
      register: (prefix: string, _router: unknown, options?: RouteRegisterOptions) => {
        if (routes.length === failRouteAt) throw new Error(`scope not declared: ${prefix}`);
        routes.push({ prefix, options });
        return handle();
      },
    },
    uiRoutes: {
      register: (d: { path: string }) => {
        uiRoutes.push(d.path);
        return handle();
      },
    },
    tools: {
      register: (spec: { name: string }, _h: unknown, options?: ToolRegistrationOptions) => {
        tools.push({ name: spec.name, options });
        return handle();
      },
    },
    ...(withAccessScopes ? { accessScopes } : {}),
  } as unknown as PluginContext;
  return { ctx, routes, tools, uiRoutes, live: () => live };
}

describe('activate() and access scopes', () => {
  it('registers nothing and fails without ctx.accessScopes (kernel without scope checks)', async () => {
    const f = fakeCtx(false);
    await assert.rejects(activate(f.ctx), /does not enforce access scopes/);
    assert.equal(f.routes.length + f.tools.length + f.uiRoutes.length, 0);
  });

  it('registers every data page and tool with its scope, the shell without one', async () => {
    const f = fakeCtx(true);
    const handle = await activate(f.ctx);
    // Data routes first, the public shell last: the shell never exists
    // without the scoped data routes behind it.
    assert.equal(f.routes.at(-1)?.prefix, TEAMS_MOUNT_PATH);
    const byPrefix = Object.fromEntries(f.routes.map((r) => [r.prefix, r.options]));
    assert.deepEqual(byPrefix, {
      [`${UI_MOUNT_PATH}/birthdays`]: { auth: 'session', scope: 'hr.birthdays' },
      [`${UI_MOUNT_PATH}/absences`]: { auth: 'session', scope: 'hr.absences' },
      [`${TEAMS_DATA_PATH}/birthdays`]: { auth: 'teams-sso', scope: 'hr.birthdays' },
      [`${TEAMS_DATA_PATH}/absences`]: { auth: 'teams-sso', scope: 'hr.absences' },
      [TEAMS_MOUNT_PATH]: { auth: 'public' },
    });
    assert.deepEqual(
      f.tools.map((t) => [t.name, t.options?.accessScope]),
      [
        [HR_TOOL_NAMES.graph, 'hr.records'],
        [HR_TOOL_NAMES.execute, 'hr.records'],
      ],
    );
    assert.deepEqual(f.uiRoutes, ['/teams/birthdays', '/teams/absences']);
    await handle.close();
    assert.equal(f.live(), 0, 'close() disposes every registration');
  });

  it('disposes what it registered when the kernel refuses a later route', async () => {
    const f = fakeCtx(true, 2);
    await assert.rejects(activate(f.ctx), /scope not declared/);
    assert.equal(f.routes.length, 2, 'precondition: two routes went through');
    assert.equal(f.live(), 0);
    assert.equal(f.tools.length, 0);
  });
});
