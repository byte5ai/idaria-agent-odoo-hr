/**
 * Teams-tab surface for the HR pages (byte5ai/idaria#1620). Mirrors the kernel
 * codegen's `routes/teamsTabRouter.ts` (middleware/src/plugins/builder/
 * codegenUiRoute.ts → renderTeamsTabFile):
 *
 *   <mountPath><path>           data-free shell, auth:'public'
 *   <mountPath>/_data<path>     the HR page,     auth:'teams-sso'
 *
 * The kernel serves both only while the administrator grants the manifest's
 * permissions.public_paths entry `/p/agent-odoo-hr/teams`. Each data page is
 * its own `teams-sso` route with its own access scope (ADR 0424): it opens
 * for a verified Microsoft Teams SSO token of a tenant member who holds the
 * page's scope, and for nothing else — an idaria session cookie does not open
 * it. The shell never touches data.
 */

import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { renderRoute, htmlDoc, html, safe } from '@idaria/plugin-ui-helpers';

const TEAMS_JS_URL =
  'https://res.cdn.office.net/teams-js/2.34.0/js/MicrosoftTeams.min.js';
/** Subresource integrity of exactly that file — the script runs in the
 *  plugin's origin, so a swapped CDN file must not load. */
const TEAMS_JS_INTEGRITY =
  'sha384-brW9AazbKR2dYw2DucGgWCCcmrm2oBFV4HQidyuyZRI/TnAkmOOnTARSTdps3Hwt';

/** What the tab shows a caller without the page's access scope (403). Names
 *  no scope and no group, like the kernel's refusal. */
export const NO_ACCESS_TEXT = {
  de: 'Kein Zugriff – bitte die Freigabe beim Administrator anfragen.',
  en: 'No access – please ask your administrator for access.',
} as const;

/** How long the shell waits for `app.initialize()` before giving up. */
const TEAMS_INIT_TIMEOUT_MS = 8000;

export const TEAMS_TAB_SEGMENT = '/teams';
export const TEAMS_TAB_DATA_SEGMENT = '/_data';

export interface TeamsTabPage {
  readonly path: string;
  readonly title: string;
}

export interface TeamsTabShellOptions {
  /** Absolute mount of the shell router, e.g. `/p/agent-odoo-hr/teams`. */
  readonly mountPath: string;
  /** Data mount below mountPath, e.g. `/_data`. */
  readonly dataSegment: string;
  readonly pages: readonly TeamsTabPage[];
}

function shellScript(dataUrl: string): string {
  return `
    (function () {
      var german = /^de(?:-|$)/i.test(navigator.language || '');
      var refusalText = function (code) {
        if (code === 403) {
          return german
            ? ${JSON.stringify(NO_ACCESS_TEXT.de)}
            : ${JSON.stringify(NO_ACCESS_TEXT.en)};
        }
        return (german ? 'Die Seite konnte nicht geladen werden (' : 'The page could not be loaded (') + code + ').';
      };
      var status = document.getElementById('idaria-status');
      var show = function (message) { if (status) status.textContent = message; };
      var sdk = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = ${JSON.stringify(TEAMS_JS_URL)};
        s.integrity = ${JSON.stringify(TEAMS_JS_INTEGRITY)};
        s.crossOrigin = 'anonymous';
        s.onload = function () { resolve(window.microsoftTeams); };
        s.onerror = function () { reject(new Error('Teams SDK failed to load.')); };
        document.head.appendChild(s);
      });
      var outsideTeams = new Promise(function (_resolve, reject) {
        setTimeout(function () {
          reject(new Error('Open this page inside Microsoft Teams.'));
        }, ${String(TEAMS_INIT_TIMEOUT_MS)});
      });
      Promise.race([
        sdk.then(function (t) { return t.app.initialize().then(function () { return t; }); }),
        outsideTeams,
      ]).then(function (t) {
        return t.authentication.getAuthToken().then(null, function (err) {
          throw new Error('Teams sign-in failed: ' + ((err && err.message) || err));
        });
      }).then(function (token) {
        return fetch(${JSON.stringify(dataUrl)} + window.location.search, {
          headers: { Authorization: 'Bearer ' + token },
          credentials: 'omit',
          cache: 'no-store',
        });
      }).then(function (res) {
        if (!res.ok) throw new Error(refusalText(res.status));
        return res.text();
      }).then(function (page) {
        document.open();
        document.write(page);
        document.close();
      }).catch(function (err) {
        show((err && err.message) || String(err));
      });
    })();
  `;
}

/**
 * Fail-closed guard: the data router answers only when the kernel verified a
 * Teams SSO token and set `req.teamsSsoUser`. A second, local check beside the
 * kernel's `auth: 'teams-sso'`, like the scope guard beside the route scope.
 */
export function requireTeamsSsoUser(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!(req as { teamsSsoUser?: unknown }).teamsSsoUser) {
    res.status(401).json({ code: 'auth.teams_sso_required' });
    return;
  }
  next();
}

/** The data-free shell for every page, mounted at `mountPath` with
 *  `auth: 'public'`. Each page fetches `<mountPath><dataSegment><path>`. */
export function createTeamsTabShell(opts: TeamsTabShellOptions): Router {
  const shell = Router();
  for (const page of opts.pages) {
    const dataUrl = opts.mountPath + opts.dataSegment + page.path;
    shell.get(
      page.path,
      renderRoute(() =>
        htmlDoc({
          title: page.title,
          body: html`
            <main class="max-w-3xl mx-auto p-6">
              <p id="idaria-status" class="text-sm text-slate-500">Loading…</p>
              <script>${safe(shellScript(dataUrl))}</script>
            </main>
          `,
        }),
      ),
    );
  }
  return shell;
}

/** A data page for the Teams tab: answers only behind a kernel-verified
 *  Teams SSO token ({@link requireTeamsSsoUser}). */
export function teamsSsoOnly(page: Router): Router {
  const data = Router();
  data.use(requireTeamsSsoUser);
  data.use(page);
  return data;
}
