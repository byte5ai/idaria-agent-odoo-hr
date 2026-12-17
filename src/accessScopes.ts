/**
 * The access scopes of this plugin (ADR 0424). Each id is declared in
 * `permissions.access_scopes` of `manifest.yaml`; the administrator binds it to
 * people and groups on the plugin page, and the kernel checks it at the
 * route or tool that names it.
 *
 * The cut follows what an administrator hands out separately:
 *
 *  - `hr.birthdays`: the birthday page (browser and Teams tab).
 *  - `hr.absences`: the absence page (browser and Teams tab).
 *  - `hr.records`: both agent tools. They share one scope on purpose: once a
 *    turn holds a scoped result, the kernel admits only tools registered with
 *    that same scope (ADR 0424 §10), and the HR recipe is "graph first, then
 *    execute" within one turn.
 */
export const HR_ACCESS_SCOPES = {
  birthdays: 'hr.birthdays',
  absences: 'hr.absences',
  records: 'hr.records',
} as const;

export type HrAccessScope = (typeof HR_ACCESS_SCOPES)[keyof typeof HR_ACCESS_SCOPES];
