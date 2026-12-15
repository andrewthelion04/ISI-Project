import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService, apiErrorMessage } from '../../core/api.service';

/**
 * Demo mode (POST /demo): switches the positions sent on /ws/vehicles between real and simulated.
 * The backend keeps collecting real data either way, and demo positions are never stored.
 * The mode cannot be read from the backend, so the request always sends `enabled` explicitly.
 */
@Component({
  selector: 'app-demo-toggle',
  template: `
    <h2>Mod demo</h2>
    <div class="choice" role="group" aria-label="Sursa vehiculelor de pe hartă">
      <button type="button" [class.on]="demo() === false" [disabled]="busy()" (click)="set(false)">Date reale</button>
      <button type="button" [class.on]="demo() === true" [disabled]="busy()" (click)="set(true)">Simulare</button>
    </div>
    <p class="hint">
      @switch (demo()) {
        @case (true) { Harta arată vehiculele simulate (pornește <code>collector/simulator.py</code>). Colectarea datelor reale continuă. }
        @case (false) { Harta arată vehiculele reale din feed-ul TPBI. }
        @default { Modul curent nu se poate citi de pe server: alege explicit sursa. }
      }
      Vehiculele afișate deja dispar de pe hartă după cel mult 5 minute fără poziții noi; o hartă deschisă după comutare pornește goală.
    </p>
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    h2 { font-size: 1rem; margin: 0 0 .5rem; }
    .choice { display: flex; }
    .choice button { flex: 1; font: inherit; padding: .35rem .5rem; cursor: pointer; border: 1px solid #9ca3af; background: #fff; }
    .choice button + button { border-left: 0; }
    .choice button.on { background: #1b3a5c; border-color: #1b3a5c; color: #fff; }
    .hint { color: #6b7280; margin: .4rem 0; }
    .error { background: #fee2e2; color: #991b1b; padding: .4rem .5rem; }
  `,
})
export class DemoToggle {
  private api = inject(ApiService);
  /** null until the dispatcher chooses: the backend has no endpoint to read the mode. */
  protected demo = signal<boolean | null>(null);
  protected busy = signal(false);
  protected error = signal<string | null>(null);

  protected async set(enabled: boolean) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const { demo } = await firstValueFrom(this.api.setDemo(enabled));
      this.demo.set(demo);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Modul nu a putut fi schimbat.'));
    } finally {
      this.busy.set(false);
    }
  }
}
