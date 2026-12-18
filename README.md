<div align="center">

# @idaria/agent-odoo-hr

### Read-only Odoo HR tools for idaria — employees, departments, leave, contracts, excluding salaries.

An **Odoo HR** capability plugin (kind `tool`) for [idaria](https://github.com/byte5ai/idaria),
built on [`@idaria/integration-odoo`](https://github.com/byte5ai/idaria-integration-odoo).

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/built%20with-TypeScript-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

</div>

---

## How it works

A capability plugin of kind `tool` (spec 2042 §5.10): it owns no secrets
and no personality. `src/plugin.ts` takes the scope-locked HR toolkit that
`@idaria/integration-odoo` publishes as the `odoo.agentToolkit.hr` service and
registers each tool with `ctx.tools.register` (`src/registerTools.ts`),
together with the tool's `piiFields`, so the Privacy Shield masks the fields
the toolkit declares; the kernel offers the tools to the agents the administrator
granted this plugin to. The
knowledge that used to be the playbook skill (allowed models and fields, hard
red lines, query recipes) now sits in the tool descriptions
(`src/toolDocs.ts`) and in `playbook.when_to_use`. The former personality ships as
two inactive agent templates (English and German) in `manifest.yaml`; an
administrator turns one into an agent in the Agent Builder.

Tools (both `side_effects: read`):

| Tool | Was | Does |
|------|-----|------|
| `odoo_hr_query_graph` | `query_graph` | pre-synced `hr.employee` / `hr.department` master data |
| `odoo_hr_execute` | `odoo_execute` | read-only `execute_kw` in the HR scope, red lines enforced server-side |

The old names were private to the helper. As native tools they are
instance-wide and the accounting plugin has the same two, so each scope has its
own prefix. The plugin also serves the HR dashboards below. Needs an idaria
kernel with plugin-api >= 2.4.0 (the 2.x line), the SDK version the build uses
(ADR 0405 §8); access scopes at routes and tools are enforced since 1.135.0.

## Access scopes

Every page and both tools sit behind an access scope (ADR 0424), declared in
`permissions.access_scopes` of the manifest. The administrator binds each scope to
people and groups on the plugin page; administrators hold every scope, and a
scope nobody is bound to admits administrators only. The kernel checks the
scope before the plugin's code runs.

| Scope | Label | Covers |
|-------|-------|--------|
| `hr.birthdays` | Birthdays / Geburtstage | birthday page, browser and Teams tab |
| `hr.absences` | Absences / Abwesenheiten | absence page, browser and Teams tab |
| `hr.records` | HR queries by agents / Personalabfragen durch Agenten | `odoo_hr_query_graph`, `odoo_hr_execute` |

`hr.records` reaches more than both page scopes together: leave types (such
as sick leave), allocations, attendance, contracts and applicants. Bind it
more narrowly than the pages.

A scoped tool runs only when everyone its answer reaches holds the scope (in a
routine, trigger, workflow or API key call: the person who set it up), and
its result keeps the scope wherever it goes later. Both tools share one scope
because, once a turn holds an HR result, the kernel admits only tools of the
same scope in that turn.

**Rollout.** Installs on an idaria kernel of the 2.x line (plugin-api 2.4.0 or newer, byte5ai/idaria#2978) with `@idaria/integration-odoo` 0.11.0 or newer. Right after the
update every page and tool admits administrators only, in the Teams tab too,
until the administrator binds the scopes on the plugin page. Bind them straight
after updating.

The plugin activates only on a kernel that publishes `ctx.accessScopes`; on any
other kernel it registers nothing: this plugin never serves its HR data unchecked.

## UI routes and Teams tabs

| Path | Auth | Scope | Serves |
|------|------|-------|--------|
| `/p/agent-odoo-hr/birthdays` | `session` | `hr.birthdays` | browser view |
| `/p/agent-odoo-hr/absences` | `session` | `hr.absences` | browser view |
| `/p/agent-odoo-hr/teams/{birthdays,absences}` | `public` | none | data-free shell: Teams SSO token → loads the data page |
| `/p/agent-odoo-hr/teams/_data/birthdays` | `teams-sso` | `hr.birthdays` | Teams view |
| `/p/agent-odoo-hr/teams/_data/absences` | `teams-sso` | `hr.absences` | Teams view |

The Teams prefix is declared in `permissions.public_paths` and is only served
after the administrator grants it (byte5ai/idaria#1620). Every signed-in account is
an administrator today, so on the browser pages the scope narrows nothing yet;
in the Teams tab it admits only administrators and the people and groups the
scope is bound to. No absences page shows the leave type (sick leave is health
data): the plugin does not read it from Odoo.

## Build, typecheck

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm run build        # tsc
npm run package      # out/<id>-<version>.zip
npm test             # node:test (compiled to .test-build/)
```

`@idaria/plugin-api` and `@idaria/plugin-ui-helpers` are **peer dependencies**,
provided by the idaria host at runtime. The build takes their types from npm:
both are exact devDependencies (ADR 0405), so no idaria kernel checkout is needed.
`compat.core` in `manifest.yaml` starts at the exact `@idaria/plugin-api`
version; `npm run package` refuses to build a ZIP when the two differ
(ADR 0405 §8).

## Manifest

See [`manifest.yaml`](manifest.yaml) for the full plugin manifest.

## License

MIT © byte5 GmbH — see [LICENSE](LICENSE).
