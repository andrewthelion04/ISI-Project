import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService, apiErrorMessage } from '../../core/api.service';
import { formatLocalTime } from '../../core/format';
import { LineOption } from '../map/route-types';

const MAX_LENGTH = 500;

/** Dispatcher alert (POST /alerts): saved by the backend and pushed at once to everyone on /ws/alerts. */
@Component({
  selector: 'app-alert-form',
  imports: [FormsModule],
  template: `
    <h2>Trimite o alertă</h2>
    <form (ngSubmit)="send()">
      <label class="field">
        Linia
        <select name="route" [(ngModel)]="routeId">
          <option value="">Toată rețeaua</option>
          @for (line of lines(); track line.routeId) {
            <option [value]="line.routeId">{{ line.label }}</option>
          }
        </select>
      </label>
      <label class="field">
        Mesajul
        <textarea name="message" rows="3" [maxlength]="maxLength" [(ngModel)]="message" placeholder="Ex.: Linia 69 deviată pe str. X până la ora 18."></textarea>
      </label>
      <button type="submit" [disabled]="sending() || !message.trim()">{{ sending() ? 'Se trimite…' : 'Trimite alerta' }}</button>
    </form>
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }
    @if (sentAt()) {
      <p class="ok" role="status">Alerta a fost trimisă la {{ time(sentAt()!) }}; apare în banda de alerte a tuturor utilizatorilor conectați.</p>
    }
  `,
  styles: `
    :host { display: block; }
    h2 { font-size: 1rem; margin: 0 0 .5rem; }
    .field { display: block; margin-bottom: .4rem; }
    select, textarea { display: block; width: 100%; box-sizing: border-box; margin-top: .2rem; padding: .3rem .4rem; font: inherit; }
    button { font: inherit; padding: .3rem .8rem; cursor: pointer; }
    .error { background: #fee2e2; color: #991b1b; padding: .4rem .5rem; }
    .ok { background: #dcfce7; color: #14532d; padding: .4rem .5rem; }
  `,
})
export class AlertForm {
  private api = inject(ApiService);
  readonly lines = input<LineOption[]>([]);
  protected maxLength = MAX_LENGTH;
  protected routeId = '';
  protected message = '';
  protected sending = signal(false);
  protected error = signal<string | null>(null);
  protected sentAt = signal<Date | null>(null);
  protected time = formatLocalTime;

  protected async send() {
    const message = this.message.trim();
    if (!message || this.sending()) return;
    this.sending.set(true);
    this.error.set(null);
    this.sentAt.set(null);
    try {
      await firstValueFrom(this.api.createAlert(message, this.routeId || null));
      this.message = '';
      this.sentAt.set(new Date());
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Alerta nu a putut fi trimisă.'));
    } finally {
      this.sending.set(false);
    }
  }
}
