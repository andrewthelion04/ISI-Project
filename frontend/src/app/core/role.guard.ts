import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, map, take } from 'rxjs';
import { AuthService, Role } from './auth.service';

const LEVEL: Record<Role, number> = { vizitator: 0, calator: 1, dispecer: 2 };

/**
 * UI-only restriction. The real authorization is always done by the backend.
 * Waits for authReady: on a page reload Firebase restores the session (and /me answers) only later.
 * Signed out -> /login; signed in without the required role -> the map.
 */
export const roleGuard =
  (required: Role): CanActivateFn =>
  () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    return toObservable(auth.authReady).pipe(
      filter(Boolean),
      take(1),
      map(() => {
        if (LEVEL[auth.role()] >= LEVEL[required]) return true;
        return router.parseUrl(auth.user() ? '/' : '/login');
      }),
    );
  };
