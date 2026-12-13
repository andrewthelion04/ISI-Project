import { Component, inject } from '@angular/core';
import { AREA_BREAKS_MIN, AREA_COLORS, MapToolsService } from './map-tools.service';

/** Side panel of the map page: line choice, walking route to the nearest stop, walking area legend. */
@Component({
  selector: 'app-map-panel',
  template: `
    @if (tools.ready()) {
      <section>
        <h2>Alege linia</h2>
        <select
          aria-label="Alege linia"
          [value]="tools.selectedRouteId() ?? ''"
          (change)="tools.selectLine($any($event.target).value || null)"
        >
          <option value="">Toate liniile</option>
          @for (line of tools.lines(); track line.routeId) {
            <option [value]="line.routeId">{{ line.label }}</option>
          }
        </select>
      </section>

      <section>
        <h2>Ruta pe jos</h2>
        <button type="button" [disabled]="!tools.selectedRouteId() || !!tools.busy()" (click)="tools.nearestStop()">
          Cea mai apropiată stație
        </button>
        @if (tools.pickingStart()) {
          <button type="button" (click)="tools.cancelPicking()">Anulează alegerea</button>
        } @else {
          <button type="button" [disabled]="!!tools.busy()" (click)="tools.startPicking()">
            Alege punctul de start pe hartă
          </button>
        }
        @if (!tools.selectedRouteId()) {
          <p class="hint">Alege o linie ca să găsești cea mai apropiată stație a ei.</p>
        }

        @if (tools.walk(); as walk) {
          <dl class="result">
            <dt>Stația</dt>
            <dd>{{ walk.stopName }}</dd>
            <dt>Linii în stație</dt>
            <dd>{{ walk.stopLines }}</dd>
            <dt>Pe jos</dt>
            <dd>{{ formatMinutes(walk.minutes) }} · {{ formatMeters(walk.meters) }}</dd>
            <dt>Start</dt>
            <dd>{{ walk.startSource === 'gps' ? 'locația ta' : 'punct ales pe hartă' }}</dd>
          </dl>
        }
        @if (tools.hasPickedStart() && !tools.walk()) {
          <p class="hint">Startul e punctul ales pe hartă. „Șterge ruta” revine la locația ta.</p>
        }
        @if (tools.walk() || tools.hasPickedStart()) {
          <button type="button" [disabled]="!!tools.busy()" (click)="tools.clearRoute()">Șterge ruta</button>
        }
      </section>

      <section>
        <h2>Zona pe jos</h2>
        @if (tools.area(); as area) {
          <p>În jurul stației <b>{{ area.stopName }}</b>:</p>
          <ul class="legend">
            @for (minutes of breaks; track minutes) {
              <li><span class="swatch" [style.background]="swatch(minutes)"></span>{{ minutes }} minute pe jos</li>
            }
          </ul>
          <button type="button" (click)="tools.clearArea()">Șterge zona</button>
        } @else {
          <p class="hint">Deschide o stație pe hartă și alege „Zona de 5 / 10 minute pe jos”.</p>
        }
      </section>

      @if (tools.busy(); as busy) {
        <p class="status" role="status">{{ busy }}</p>
      }
      @if (tools.notice(); as notice) {
        <p class="status" role="status">{{ notice }}</p>
      }
      @if (tools.error(); as error) {
        <p class="error" role="alert">{{ error }}</p>
      }
    }
  `,
  styles: `
    :host { display: block; padding: .75rem 1rem; font-size: .9rem; }
    section { margin-bottom: 1.25rem; }
    h2 { font-size: 1rem; margin: 0 0 .5rem; }
    select, button { display: block; width: 100%; margin-bottom: .4rem; padding: .35rem .5rem; font: inherit; }
    .hint { color: #6b7280; margin: .25rem 0; }
    .result { display: grid; grid-template-columns: auto 1fr; gap: .2rem .75rem; margin: .5rem 0; }
    .result dt { color: #6b7280; }
    .result dd { margin: 0; }
    .legend { list-style: none; padding: 0; margin: .25rem 0 .5rem; }
    .legend li { display: flex; align-items: center; gap: .5rem; margin-bottom: .2rem; }
    .swatch { width: 1.25rem; height: .9rem; border: 1px solid rgb(124 58 237 / 80%); }
    .status { background: #eef2ff; padding: .4rem .5rem; margin: .4rem 0; }
    .error { background: #fee2e2; color: #991b1b; padding: .4rem .5rem; margin: .4rem 0; }
  `,
})
export class MapPanel {
  protected tools = inject(MapToolsService);
  protected breaks = AREA_BREAKS_MIN;

  protected swatch(minutes: number): string {
    const [r, g, b, a] = AREA_COLORS[minutes];
    return `rgb(${r} ${g} ${b} / ${a})`;
  }

  protected formatMinutes(minutes: number): string {
    const rounded = Math.max(1, Math.round(minutes));
    return rounded === 1 ? '1 minut' : `${rounded} minute`;
  }

  protected formatMeters(meters: number): string {
    return `${Math.round(meters)} m`;
  }
}
