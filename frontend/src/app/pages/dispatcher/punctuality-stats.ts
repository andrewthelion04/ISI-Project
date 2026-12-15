import { Component, OnInit, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService, NetworkPunctuality, apiErrorMessage } from '../../core/api.service';
import { formatDelay } from '../../core/format';

/** Punctuality per line (/stats/punctuality): average delay against the timetable and share on time. */
@Component({
  selector: 'app-punctuality-stats',
  template: `
    <h2>Punctualitate pe linii</h2>
    <p class="hint">
      „La timp” = cel mult 1 min mai devreme și 3 min mai târziu față de orar. Ultimele
      <select [value]="days()" (change)="load(+$any($event.target).value)" aria-label="Perioada">
        <option value="1">1 zi</option>
        <option value="7">7 zile</option>
        <option value="30">30 de zile</option>
      </select>
    </p>
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    } @else if (data(); as d) {
      @if (d.routes.length) {
        <table>
          <thead>
            <tr><th>Linia</th><th class="num">Întârziere</th><th>La timp</th><th class="num">Mostre</th></tr>
          </thead>
          <tbody>
            @for (r of d.routes; track r.route_id) {
              <tr>
                <td><b>{{ r.short_name }}</b></td>
                <td class="num">{{ delay(r.avg_delay_s) }}</td>
                <td>
                  <span class="bar" [title]="r.on_time_pct + '% la timp'"><span [style.width.%]="r.on_time_pct"></span></span>
                  {{ r.on_time_pct.toFixed(0) }}%
                </td>
                <td class="num">{{ r.samples }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="hint">Nu există date pentru această perioadă.</p>
      }
    } @else {
      <p class="hint">Se încarcă…</p>
    }
  `,
  styles: `
    :host { display: block; }
    h2 { font-size: 1rem; margin: 0 0 .5rem; }
    .hint { color: #6b7280; margin: .35rem 0; }
    .error { background: #fee2e2; color: #991b1b; padding: .4rem .5rem; }
    select { font: inherit; padding: .05rem .2rem; }
    table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
    th, td { text-align: left; padding: .25rem .3rem; border-bottom: 1px solid #f1f1f1; white-space: nowrap; }
    th { color: #6b7280; font-weight: 600; font-size: .85em; }
    .num { text-align: right; }
    .bar { display: inline-block; vertical-align: middle; width: 4.5rem; height: .55rem; background: #efefef; border-radius: 4px; overflow: hidden; margin-right: .3rem; }
    .bar span { display: block; height: 100%; background: #257de0; border-radius: 0 4px 4px 0; }
  `,
})
export class PunctualityStats implements OnInit {
  private api = inject(ApiService);
  protected days = signal(7);
  protected data = signal<NetworkPunctuality | null>(null);
  protected error = signal<string | null>(null);
  protected delay = formatDelay;
  private request = 0;

  ngOnInit() {
    void this.load(7);
  }

  protected async load(days: number) {
    const request = ++this.request;
    this.days.set(days);
    this.data.set(null);
    this.error.set(null);
    try {
      const data = await firstValueFrom(this.api.networkPunctuality(days));
      if (request === this.request) this.data.set(data);
    } catch (err) {
      if (request === this.request) this.error.set(apiErrorMessage(err, 'Punctualitatea nu a putut fi citită.'));
    }
  }
}
