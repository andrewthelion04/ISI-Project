import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { MapPanel } from './pages/map/map-panel';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, MapPanel],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected auth = inject(AuthService);
  private router = inject(Router);
  // TODO: alerts band fed from /ws/alerts

  /** Back to the map: a role-restricted page would otherwise stay open (guards run only on navigation). */
  protected async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/');
  }
}
