import { Component, computed, inject, signal } from '@angular/core';
import { AlertsService } from './core/alerts.service';
import { formatLocalTime } from './core/format';

const COLLAPSED = 2;

/** Band of service alerts under the top bar (TPBI and dispatcher); hidden while there is none. */
@Component({
  selector: 'app-alerts-band',
  template: `
    @if (alerts.visible().length) {
      <section class="band" aria-label="Alerte" aria-live="polite">
        @for (alert of shown(); track alert.id) {
          <article>
            <span class="badge" [class.tpbi]="alert.source === 'tpbi'">{{ alert.source === 'tpbi' ? 'TPBI' : 'Dispecer' }}</span>
            <div class="text">
              <b>{{ alert.scope }}:</b> {{ alert.title }}
              <span class="time">{{ time(alert.created_at) }}</span>
              @if (alert.details) {
                <button type="button" class="link" (click)="toggle(alert.id)">{{ open().has(alert.id) ? 'Ascunde' : 'Detalii' }}</button>
                @if (open().has(alert.id)) {
                  <p class="details">{{ alert.details }}</p>
                }
              }
            </div>
            <button type="button" class="close" (click)="alerts.dismiss(alert.id)" aria-label="Închide alerta">✕</button>
          </article>
        }
        @if (alerts.visible().length > collapsed) {
          <div class="more">
            <button type="button" class="link" (click)="expanded.set(!expanded())">
              {{ expanded() ? 'Arată mai puține' : moreLabel(alerts.visible().length - collapsed) }}
            </button>
            <button type="button" class="link" (click)="alerts.dismissAll()">Închide toate</button>
          </div>
        }
      </section>
    }
  `,
  styles: `
    .band { background: #fff3cd; color: #3d2e00; padding: .3rem 1rem; font-size: .9rem; border-bottom: 1px solid #f0dc9a; }
    article { display: flex; gap: .6rem; align-items: start; padding: .2rem 0; }
    .badge { flex: none; font-size: .75rem; font-weight: 600; padding: .05rem .4rem; border-radius: 3px; background: #1b3a5c; color: #fff; margin-top: .1rem; }
    .badge.tpbi { background: #6b4e00; }
    .text { flex: 1; min-width: 0; }
    .time { color: #6b5a24; margin-left: .35rem; font-size: .85em; }
    .details { white-space: pre-line; margin: .25rem 0 .1rem; }
    button { font: inherit; background: none; border: 0; cursor: pointer; color: inherit; }
    .link { color: #1b4f9c; padding: 0 .35rem; }
    .close { padding: 0 .2rem; }
    .more { display: flex; gap: .5rem; padding: .1rem 0 .15rem; }
  `,
})
export class AlertsBand {
  protected alerts = inject(AlertsService);
  protected collapsed = COLLAPSED;
  protected expanded = signal(false);
  protected open = signal<ReadonlySet<number>>(new Set());
  protected shown = computed(() => (this.expanded() ? this.alerts.visible() : this.alerts.visible().slice(0, COLLAPSED)));
  protected time = formatLocalTime;

  constructor() {
    this.alerts.start();
  }

  protected moreLabel(count: number): string {
    return count === 1 ? 'Încă o alertă' : `Încă ${count} alerte`;
  }

  protected toggle(id: number) {
    this.open.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}
