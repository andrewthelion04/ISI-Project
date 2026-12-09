import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService, Role } from './auth.service';

const LEVEL: Record<Role, number> = { vizitator: 0, calator: 1, dispecer: 2 };

/** UI-only restriction. The real authorization is always done by the backend. */
export const roleGuard =
  (required: Role): CanActivateFn =>
  () => {
    const auth = inject(AuthService);
    return LEVEL[auth.role()] >= LEVEL[required] || inject(Router).parseUrl('/login');
  };
