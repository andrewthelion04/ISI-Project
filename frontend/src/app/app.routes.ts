import { Routes } from '@angular/router';
import { roleGuard } from './core/role.guard';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/map/map').then((m) => m.MapPage) },
  { path: 'login', loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage) },
  {
    path: 'favorite',
    canActivate: [roleGuard('calator')],
    loadComponent: () => import('./pages/favorites/favorites').then((m) => m.FavoritesPage),
  },
  {
    path: 'dispecer',
    canActivate: [roleGuard('dispecer')],
    loadComponent: () => import('./pages/dispatcher/dispatcher').then((m) => m.DispatcherPage),
  },
  { path: '**', redirectTo: '' },
];
