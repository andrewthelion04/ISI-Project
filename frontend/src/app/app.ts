import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AlertsBand } from './alerts-band';
import { AuthService } from './core/auth.service';
import { ProximityService } from './core/proximity.service';
import { MapPanel } from './pages/map/map-panel';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MapPanel, AlertsBand],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected auth = inject(AuthService);
  /** Runs app-wide: the proximity alert works on every page while the app is open. */
  protected proximity = inject(ProximityService);
  private router = inject(Router);

  private url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /** The map side panel belongs to the map page; Favorite and Dispecer have their own panels. */
  protected showMapPanel = computed(() => this.url().split(/[?#]/)[0] === '/');

  /** Back to the map: a role-restricted page would otherwise stay open (guards run only on navigation). */
  protected async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/');
  }
}
