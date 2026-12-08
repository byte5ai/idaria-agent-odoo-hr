import { Router } from 'express';
import { routeScopeGuard } from '@idaria/plugin-api';

import type { HrAccessScope } from '../accessScopes.js';

/**
 * A router that answers only a caller who holds `scope` (ADR 0424). The
 * kernel already checks the scope of a route registered with `{ scope }`
 * before this runs; the guard is the second, local check and fails closed
 * where the kernel stated no caller (`req.idariaCaller`): a caller without
 * the scope gets `403 access.scope_required` and no Odoo read happens.
 */
export function scopedRouter(scope: HrAccessScope, router: Router): Router {
  const guarded = Router();
  guarded.use(routeScopeGuard(scope));
  guarded.use(router);
  return guarded;
}
