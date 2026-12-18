# Changelog

## 0.7.0

### Kernel code names (kernel 2.x)

- Breaking (0.7.0): follows the kernel's glossary code names (byte5ai/idaria#2978). `compat.core` is `>=2.4.0 <3.0`, so this version installs only on idaria kernel 2.x; a 1.x kernel refuses it. Builds against `@idaria/plugin-api` 2.4.0 (the API of the first kernel release with those names) and `@idaria/plugin-ui-helpers` 0.2.2 (exact devDependencies). The toolkit type `LocalSubAgentTool` is `LocalHelperTool`. Needs `@idaria/integration-odoo` 0.11.0 or newer, the first release for kernel 2.x. Tools, pages, access scopes and behaviour are unchanged.

### Texts use the glossary words

- README, manifest texts (comments, the `hr.records` scope reason, both agent templates), code comments and two activation errors follow the binding glossary of 2026-12-08 (`docs/terminology.md` in byte5ai/idaria): administrator instead of operator, chat instead of conversation / Gespräch, kernel instead of core, personality instead of persona, helper instead of sub-agent, secrets instead of credentials. The packaging script names the idaria Hub. This entry changes prose only; the breaking changes are listed above. Earlier entries of this changelog are unchanged.

## 0.6.0

### Access scopes for pages and tools (ADR 0424)

- The manifest declares three access scopes in `permissions.access_scopes`: `hr.birthdays` (birthday page), `hr.absences` (absence page) and `hr.records` (both agent tools). The operator binds them to people and groups on the plugin page; administrators hold every scope.
- Each page is its own route with its scope, in the browser (`auth: 'session'`) and in the Teams tab (`auth: 'teams-sso'`): `/p/agent-odoo-hr/{birthdays,absences}` and `/p/agent-odoo-hr/teams/_data/{birthdays,absences}`. The page router checks the scope a second time (`routeScopeGuard`) and refuses when the kernel stated no caller. The data-free Teams shell stays `public`. The browser paths are unchanged.
- `odoo_hr_query_graph` and `odoo_hr_execute` are registered with `accessScope: 'hr.records'`. The kernel runs them only when everyone the answer reaches holds the scope, and labels the result with it. Both share one scope because, once a turn holds an HR result, the kernel admits only tools of that scope in the turn; the tool descriptions, the playbook and the agent templates tell the agent to fetch data from other tools first.
- A caller without the page's scope sees "Kein Zugriff – bitte die Freigabe beim Administrator anfragen." (English outside a German locale) in the Teams tab; the text names no scope and no group. The plugin's own scope guard logs route, scope and reason of a refusal, never the caller.
- A failed Odoo read is logged as code and error name only; the Odoo message, which can quote record data, no longer reaches the log.
- Feature test: without `ctx.accessScopes` the plugin registers nothing and its activation fails: this plugin never serves its HR data unchecked.
- `compat.core` is `>=1.135.0 <2.0` and `@idaria/plugin-api` `1.135.0`, the first core that enforces access scopes at routes and tools.
- **Rollout:** installs only on idaria core v0.302.0 or newer. After the update the Teams tabs show their pages to administrators only, until the operator binds `hr.birthdays` and `hr.absences`. Agents in a conversation with people who hold neither `hr.records` nor administrator rights get a refusal from the HR tools; bind `hr.records` (for example to an HR group) right after the update. Routines, triggers and workflows run the tools when the person who set them up holds the scope.

## 0.5.2

### Privacy Shield gets the toolkit's PII declaration (#14)

- Every toolkit tool is registered with its `piiFields` (`ctx.tools.register(spec, handler, { piiFields })`, spec 2042 §5.10). `odoo_hr_execute` thereby declares the person label of `employee_id`, `user_id` and `manager_id`; the Privacy Shield masks a declared column whatever its classifier or an operator's non-personal entry says (ADR 0091).
- `odoo_hr_query_graph` carries no declaration from the toolkit; nothing changes for it.

### Absences pages without the leave type

- The absences pages read no leave type from Odoo (`holiday_status_id` is no longer requested) and show none, in the browser view as in the Teams tab. Sick leave is health data (Art. 9 GDPR); both surfaces render the same allowlist row: person, department, from–to, duration.

### Pages report an Odoo failure as a code

- When Odoo cannot be read, the birthdays and absences pages show a fixed sentence and the code `odoo_read_failed`; the Odoo error goes to the plugin log under the same code (as ADR 0406 asks of channel plugins).

### Build against the SDK packages from npm (ADR 0405)

- `@idaria/plugin-api` (`1.121.0`) and `@idaria/plugin-ui-helpers` (`0.2.0`) are exact devDependencies from npm; the `file:../odoo-bot/...` links and the `tsconfig` `paths` into a core checkout are gone, so the repo builds, tests and packs on its own.
- `compat.core` is now `>=1.121.0 <2.0`: the lower bound equals the plugin-api devDependency, and `npm run package` fails when they drift apart (ADR 0405 §8). The ZIP's `package.json` carries no `devDependencies` (ADR 0405 §7).
- `@idaria/orchestrator` and `@idaria/verifier` are no longer peer dependencies (no source file imports them; ADR 0405 decision 2), and `@idaria/verifier` is no longer a dev dependency. The `query_graph` tool still comes from `@idaria/integration-odoo` through the `odoo.agentToolkit.hr` service.
- **Rollout:** this release installs only on idaria core v0.276.0 or newer (the first release with plugin-api 1.121.0).

## 0.5.1

- Drop the unused `knowledgeGraph@1` from `requires:` (least privilege, ADR-0044, #8). The plugin never resolved it; it reaches the graph only through the `odoo.agentToolkit.hr` service. Activation order is unchanged: `depends_on` and `requires: odoo.agentToolkit.hr@^1` / `odoo.client@^1` still place it after `@idaria/integration-odoo`.

## 0.5.0

<!-- rebrand-keep:start -->
### Product rename omadia -> idaria

- The plugin id is now `@idaria/agent-odoo-hr` (was `@omadia/agent-odoo-hr`). Hard cut, no alias for the old id.
- `depends_on` names `@idaria/integration-odoo` (was `@omadia/integration-odoo`, needs >= 0.8.0); `playbook.combines_with`, the agent-template capabilities and the peer/dev dependencies (`@idaria/plugin-api`, `plugin-ui-helpers`, `orchestrator`, `verifier`) follow.
- The Teams tab DOM id `omadia-status` is now `idaria-status`.
<!-- rebrand-keep:end -->
- Unchanged: tools (`odoo_hr_query_graph`, `odoo_hr_execute`), permissions, Teams tab paths, behaviour.

## 0.4.0

- Capability plugin instead of a sub-agent (spec 2042 §5.10, ADR-0014,
  byte5ai/idaria#2053): `identity.kind` is now `tool` (no own credentials; it
  rides on `@idaria/integration-odoo`). The plugin id is unchanged.
- `activate` registers every tool of the `odoo.agentToolkit.hr` service with
  `ctx.tools.register` and returns `{ close }`; it no longer returns a
  `toolkit` for a sub-agent.
- **Tool names changed**: `query_graph` is now `odoo_hr_query_graph` and
  `odoo_execute` is now `odoo_hr_execute`. As native tools the names are
  instance-wide, and the accounting plugin has the same two names (it becomes
  `odoo_accounting_*`). References to the old names inside the descriptions
  are rewritten.
- The persona is gone: the `skills/` prompt partials (`playbook`,
  `runtime-note`) are removed. Allowed models and fields, the hard red lines,
  query recipes and the aggregation rules moved into the tool descriptions and
  `playbook.when_to_use`; the persona (including the JSON row convention for
  templated routines) is now two inactive `agent_templates` (`hr-assistant`,
  `hr-assistant-de`).
- `capabilities[].side_effects`: `read` for both tools (the toolkit only
  allows search, search_read, read, search_count, read_group, fields_get).
- Removed `llm:` preferences and `permissions.memory`. `description` is
  `en`/`de`. The ZIP no longer carries `skills/`.
- `compat.core` is `>=1.78.0 <2.0` (kind `tool`, `agent_templates`; also
  covers the Teams-tab `teams-sso` mode).
- Dashboards and Teams tabs are unchanged.
- Tests: `test/capabilityPlugin.test.ts`.
- No model access and no network of its own: the plugin makes no `fetch` and
  uses no SDK; all Odoo traffic runs in the integration (`odoo.client`).
- Publish only after the S3a kernel (byte5ai/idaria#2140) runs on Fly.

## 0.3.0

- **Teams tabs via kernel Teams SSO** (byte5ai/idaria#1620). Since idaria
  #1596/#1608 a default `auth:'session'` route answers 401 inside Teams (no
  idaria cookie). The pages now have two surfaces:
  - `/p/agent-odoo-hr/{birthdays,absences}` — browser, `auth: 'session'`
    (spelled out), full view, unchanged;
  - `/p/agent-odoo-hr/teams/{birthdays,absences}` — data-free shell
    (`auth: 'public'`) that loads teams-js 2.34.0 (SRI-pinned), gets a Teams
    SSO token and fetches
  - `/p/agent-odoo-hr/teams/_data/{birthdays,absences}` — one
    `auth: 'teams-sso'` router behind a fail-closed `req.teamsSsoUser` guard.
- `uiRoutes` descriptors now point at the shell (`/teams/<page>`), which is
  what channel-teams pins as the tab URL.
- **Privacy:** every tenant member can open the Teams tab, so the Teams
  absences view omits the leave type (sick leave is health data): person,
  department, from–to, duration, substitute — no label, no colour-coded badge,
  no attribute. Built through an allowlist projection that never reads the
  type. The session-gated browser view keeps the full view.
- Absences now also show the duration (`hr.leave.number_of_days`) when set.
- Manifest: `permissions.public_paths: ["/p/agent-odoo-hr/teams"]` (must be
  granted by the operator); `compat.core` raised to `>=1.51.0 <2.0`.
- Tests (`npm test`, node:test): shell is data-free, data mount 401s without
  a Teams user, Teams absences carry no leave type, manifest declarations.

## 0.2.8

- Declare `odoo.agentToolkit.hr@^1` and `odoo.client@^1` under `requires:`
  (idaria#839). Both are resolved via `ctx.services.get` in activate() with an
  unconditional throw when absent, and `@idaria/integration-odoo` (>=0.2.1) now
  declares both under `provides:`, so the edges resolve and order the provider
  first. Retires the `@idaria/agent-odoo-hr` row in
  `STANDALONE_LEGACY_SERVICE_GRANTS_2026_08_20`.
