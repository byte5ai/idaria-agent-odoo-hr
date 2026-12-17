/**
 * Odoo HR capability plugin (kind `tool`, spec 2042 §5.10, ADR-0014) plus the
 * plugin-served HR dashboards.
 *
 * The toolkit (`query_graph` + `odoo_execute`, scope `hr`) is assembled once
 * in @idaria/integration-odoo and published as the `odoo.agentToolkit.hr`
 * service. This plugin registers each of its tools via `ctx.tools.register`
 * (`registerTools.ts`) under an instance-unique name and returns `{ close }`.
 * It has no personality, no system prompt and no helper: the former personality
 * ships as agent templates in manifest.yaml, the tool knowledge is in the
 * tool descriptions (`toolDocs.ts`).
 *
 * On top of the tools, the plugin mounts its own Teams dashboards (birthdays /
 * absences) — HR-specific UI, not shared agent plumbing.
 *
 * Every page and every tool sits behind an access scope (ADR 0424,
 * `accessScopes.ts`): the administrator binds it to people and groups, the kernel
 * checks it. A kernel that does not enforce scopes publishes no
 * `ctx.accessScopes`; then the plugin registers nothing and its activation
 * fails: this plugin never serves its HR data unchecked.
 *
 * Requires @idaria/integration-odoo >= 0.11.0 (first release for kernel 2.x; publishes odoo.agentToolkit.*).
 */

import type { LocalHelperTool, PluginContext } from '@idaria/plugin-api';

import { HR_ACCESS_SCOPES } from './accessScopes.js';
import { registerToolkitTools } from './registerTools.js';
import { HR_TOOL_DOCS, HR_TOOL_RENAME } from './toolDocs.js';
import { createHrPageRouter } from './routes/hrUiRouter.js';
import type { OdooExecutor } from './routes/hrDataSource.js';
import { scopedRouter } from './routes/scopedRouter.js';
import {
  TEAMS_TAB_DATA_SEGMENT,
  TEAMS_TAB_SEGMENT,
  createTeamsTabShell,
  teamsSsoOnly,
} from './routes/teamsTabRouter.js';

const AGENT_TOOLKIT_SERVICE = 'odoo.agentToolkit.hr';
const ODOO_CLIENT_SERVICE = 'odoo.client';

/** Browser mount (administrator session). */
export const UI_MOUNT_PATH = '/p/agent-odoo-hr';
/** Teams-tab mount — must equal the manifest's permissions.public_paths entry. */
export const TEAMS_MOUNT_PATH = UI_MOUNT_PATH + TEAMS_TAB_SEGMENT;
/** Teams-tab data pages: `<TEAMS_DATA_PATH>/<page>`, one `teams-sso` route each. */
export const TEAMS_DATA_PATH = TEAMS_MOUNT_PATH + TEAMS_TAB_DATA_SEGMENT;

export const PAGES = [
  {
    routeId: 'birthdays',
    scope: HR_ACCESS_SCOPES.birthdays,
    path: '/birthdays',
    title: 'Odoo-HR — Geburtstage',
    description:
      'Live aus Odoo HR (hr.employee): heute & nächste 4 Wochen. Auto-Refresh 60 s.',
    order: 10,
  },
  {
    routeId: 'absences',
    scope: HR_ACCESS_SCOPES.absences,
    path: '/absences',
    title: 'Odoo-HR — Abwesenheiten',
    description:
      'Live aus Odoo HR (hr.leave): heute weg + nächste 60 Tage geplant, ohne Abwesenheitsart. Auto-Refresh 60 s.',
    order: 20,
  },
] as const;

/** Structural shim for the service value published by integration-odoo. */
interface OdooAgentToolkit {
  readonly tools: LocalHelperTool[];
}

export interface HrHandle {
  close(): Promise<void>;
}

export async function activate(ctx: PluginContext): Promise<HrHandle> {
  ctx.log('activating odoo-hr tools');

  const toolkit = ctx.services.get<OdooAgentToolkit>(AGENT_TOOLKIT_SERVICE);
  if (!toolkit) {
    throw new Error(
      `agent-odoo-hr: required service '${AGENT_TOOLKIT_SERVICE}' not published — @idaria/integration-odoo (>= 0.11.0) must be active before this plugin (declared in depends_on).`,
    );
  }

  // Plugin-served HR dashboards (birthdays / absences), read live from Odoo HR
  // via the shared `odoo.client` service (published by @idaria/integration-
  // odoo). Route handlers catch fetch failures and render an inline banner.
  //
  // Two surfaces (idaria#1620), one route and one access scope per page
  // (ADR 0424):
  //   /p/agent-odoo-hr/<page>              browser, administrator session + scope
  //   /p/agent-odoo-hr/teams/<page>        data-free Teams shell, public
  //   /p/agent-odoo-hr/teams/_data/<page>  Teams SSO + scope
  // Absences carry no leave type on any surface; it is not read from Odoo.
  const odooClient = ctx.services.get<OdooExecutor>(ODOO_CLIENT_SERVICE);
  if (!odooClient) {
    throw new Error(
      `agent-odoo-hr: required service '${ODOO_CLIENT_SERVICE}' not published — @idaria/integration-odoo must publish OdooClient before this plugin.`,
    );
  }

  // ADR 0424 §11 — the one feature test. Without `ctx.accessScopes` the kernel
  // would ignore `scope` and `accessScope` and serve every page and tool
  // unchecked. Everything this plugin serves is HR data, so it registers
  // nothing and fails the activation where the administrator sees it.
  if (!ctx.accessScopes) {
    throw new Error(
      'agent-odoo-hr: this kernel does not enforce access scopes (ctx.accessScopes is missing; plugin-api >= 1.135.0 needed). The plugin serves HR data only behind its access scopes, so it registers nothing.',
    );
  }

  const routerOpts = { odooClient, log: (...args: unknown[]) => ctx.log(...args) };
  const shell = createTeamsTabShell({
    mountPath: TEAMS_MOUNT_PATH,
    dataSegment: TEAMS_TAB_DATA_SEGMENT,
    pages: PAGES.map((p) => ({ path: p.path, title: p.title })),
  });
  const disposers: Array<() => void> = [];
  const disposeAll = (): void => {
    for (const dispose of disposers.splice(0)) dispose();
  };
  // One push per registration: a later throw then still disposes every
  // handle taken before it.
  try {
    for (const p of PAGES) {
      disposers.push(
        ctx.routes.register(
          UI_MOUNT_PATH + p.path,
          scopedRouter(p.scope, createHrPageRouter(p.routeId, routerOpts), routerOpts.log),
          { auth: 'session', scope: p.scope },
        ),
      );
      disposers.push(
        ctx.routes.register(
          TEAMS_DATA_PATH + p.path,
          teamsSsoOnly(scopedRouter(p.scope, createHrPageRouter(p.routeId, routerOpts), routerOpts.log)),
          { auth: 'teams-sso', scope: p.scope },
        ),
      );
    }
    disposers.push(ctx.routes.register(TEAMS_MOUNT_PATH, shell, { auth: 'public' }));
    // The descriptor path is what channel-teams pins as the tab URL → the shell.
    for (const p of PAGES) {
      disposers.push(
        ctx.uiRoutes.register({
          routeId: p.routeId,
          path: TEAMS_TAB_SEGMENT + p.path,
          title: p.title,
          description: p.description,
          order: p.order,
        }),
      );
    }
  } catch (err) {
    disposeAll();
    throw err;
  }
  ctx.log(
    `odoo-hr uiRoutes mounted at ${UI_MOUNT_PATH}/{birthdays,absences} (session) + ${TEAMS_MOUNT_PATH}/{birthdays,absences} (Teams SSO), each behind its access scope`,
  );

  // Every toolkit tool goes to the kernel's tool runtime.
  try {
    disposers.push(
      registerToolkitTools(ctx, toolkit.tools, {
        rename: HR_TOOL_RENAME,
        docs: HR_TOOL_DOCS,
        accessScope: HR_ACCESS_SCOPES.records,
      }),
    );
  } catch (err) {
    disposeAll();
    throw err;
  }

  ctx.log(
    `odoo-hr ready (tools=${String(toolkit.tools.length)}: ${toolkit.tools
      .map((t) => t.spec.name)
      .join(', ')})`,
  );

  return {
    async close() {
      ctx.log('deactivating odoo-hr tools');
      disposeAll();
    },
  };
}
