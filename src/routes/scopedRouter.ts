import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { AccessScopeRequiredError, requireRouteScope } from '@idaria/plugin-api';

import type { HrAccessScope } from '../accessScopes.js';

/**
 * A router that answers only a caller who holds `scope` (ADR 0424). The
 * kernel already checks the scope of a route registered with `{ scope }`
 * before this runs; the guard is the second, local check and fails closed
 * where the kernel stated no caller (`req.idariaCaller`): a caller without
 * the scope gets `403 access.scope_required` and no Odoo read happens.
 *
 * A refusal here means the kernel's check and this one disagree, so it is
 * logged: route, scope and reason, never who asked.
 */
export function scopedRouter(
  scope: HrAccessScope,
  router: Router,
  log: (...args: unknown[]) => void,
): Router {
  const guarded = Router();
  guarded.use((req: Request, res: Response, next: NextFunction) => {
    try {
      requireRouteScope(req, scope);
    } catch (err) {
      if (!(err instanceof AccessScopeRequiredError)) {
        next(err);
        return;
      }
      log(`[agent-odoo-hr] refused ${req.baseUrl || '/'} (${err.code}): scope=${scope} reason=${err.refusal}`);
      res.status(err.status).json(err.toResponseBody());
      return;
    }
    next();
  });
  guarded.use(router);
  return guarded;
}
