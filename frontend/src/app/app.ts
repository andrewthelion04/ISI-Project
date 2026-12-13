import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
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
  // TODO: alerts band fed from /ws/alerts
}
