import { Component, inject } from '@angular/core';
import { formatLocalTime, formatMinutes } from '../../core/format';
import { AREA_BREAKS_MIN, AREA_COLORS, CATCH_TIGHT_MIN, MapToolsService } from './map-tools.service';
import { ROUTE_TYPE_STYLES } from './route-types';

/**
 * Side panel of the map page: vehicle-type filter, line choice, walking route to the nearest stop
 * with "ajung la timp?", walking area legend.
 */
@Component({
  selector: 'app-map-panel',
  template: `
    @if (tools.ready()) {
      <section>
        <h2>Tip de vehicul</h2>
        @for (type of types; track type.value) {
          <label class="check">
            <input
              type="checkbox"
              [checked]="tools.visibleTypes().has(type.value)"
              (change)="tools.toggleType(type.value, $any($event.target).checked)"
            />
            <span class="line-swatch" [style.background]="type.color"></span>{{ type.label }}
          </label>
        }
      </section>

      <section>
        <h2>Alege linia</h2>
        <select
          aria-label="Alege linia"
          [value]="tools.selectedRouteId() ?? ''"
          (change)="tools.selectLine($any($event.target).value || null)"
        >
          <option value="">Toate liniile</option>
          @for (line of tools.visibleLines(); track line.routeId) {
            <option [value]="line.routeId">{{ line.label }}</option>
          }
        </select>
        @if (tools.selectedRouteId()) {
          <p class="hint">Pe hartă se văd doar vehiculele acestei linii.</p>
        }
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
          @switch (catchInfo()?.state) {
            @case ('loading') {
              <p class="status">Se verifică sosirile…</p>
            }
            @case ('error') {
              <p class="error">{{ $any(catchInfo()).message }}</p>
            }
            @case ('no-live') {
              <p class="catch">Pentru linia <b>{{ $any(catchInfo()).line }}</b> nu există acum estimări live în această stație.</p>
            }
            @case ('ok') {
              <p class="catch" [class.missed]="catchVerdict() === 'missed'" [class.tight]="catchVerdict() === 'tight'">
                {{ catchText() }}
              </p>
            }
          }
          @if (catchInfo(); as info) {
            @if (info.state !== 'loading') {
              <button type="button" (click)="tools.refreshCatch()">Actualizează sosirea</button>
              <p class="hint">
                Sosirile sunt pentru stația aleasă; dacă mergi în sens opus, stația ta e pe celălalt trotuar.
                @if (info.state === 'ok') { Verificat la {{ time(info.checkedAt) }}. }
              </p>
            }
          }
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
    .check { display: flex; align-items: center; gap: .4rem; margin-bottom: .2rem; cursor: pointer; }
    .check input { margin: 0; }
    .line-swatch { width: 1rem; height: .25rem; border-radius: 1px; }
    .catch { background: #dcfce7; color: #14532d; padding: .4rem .5rem; margin: .4rem 0; }
    .catch.tight { background: #fef9c3; color: #713f12; }
    .catch.missed { background: #fee2e2; color: #991b1b; }
  `,
})
export class MapPanel {
  protected tools = inject(MapToolsService);
  protected breaks = AREA_BREAKS_MIN;
  protected types = ROUTE_TYPE_STYLES;
  protected catchInfo = this.tools.catchInfo;
  protected formatMinutes = formatMinutes;
  protected time = formatLocalTime;

  /** caught = with time to spare; tight = under CATCH_TIGHT_MIN to spare; missed = no known vehicle catchable. */
  protected catchVerdict(): 'caught' | 'tight' | 'missed' | null {
    const info = this.catchInfo();
    if (info?.state !== 'ok') return null;
    if (info.catchIndex == null) return 'missed';
    return info.nextMinutes[info.catchIndex] - info.walkMinutes < CATCH_TIGHT_MIN ? 'tight' : 'caught';
  }

  /** E.g. "Ajungi în 6 minute. Următorul 381 vine în 4 min: probabil îl pierzi. Următorul vine în 13 min: îl prinzi, aștepți ~7 min." */
  protected catchText(): string {
    const info = this.catchInfo();
    if (info?.state !== 'ok') return '';
    const walk = Math.max(1, Math.round(info.walkMinutes));
    const parts = [`Ajungi în stație în ${formatMinutes(info.walkMinutes)}.`];
    const [first] = info.nextMinutes;
    // "vine în 4 min" / "sosește acum"
    const comes = (m: number) => (m <= 0 ? 'sosește acum' : `vine în ${m} min`);
    if (info.catchIndex == null) {
      parts.push(
        info.nextMinutes.length === 1
          ? `Următorul ${info.line} ${comes(first)}: probabil îl pierzi, iar pentru cel de după nu există încă estimare.`
          : `Următoarele ${info.line} vin în ${info.nextMinutes.join(', ')} min: probabil le pierzi, iar pentru cele de după nu există încă estimări.`,
      );
      return parts.join(' ');
    }
    if (info.catchIndex > 0) {
      parts.push(`Următorul ${info.line} ${comes(first)}: probabil îl pierzi.`);
    }
    const catchable = info.nextMinutes[info.catchIndex];
    const wait = Math.max(0, catchable - walk);
    const who = info.catchIndex > 0 ? 'Cel de după' : `Următorul ${info.line}`;
    const tight = catchable - info.walkMinutes < CATCH_TIGHT_MIN;
    parts.push(
      tight
        ? `${who} ${comes(catchable)}: la limită, grăbește-te.`
        : `${who} ${comes(catchable)}: îl prinzi, aștepți ~${wait} min.`,
    );
    return parts.join(' ');
  }

  protected swatch(minutes: number): string {
    const [r, g, b, a] = AREA_COLORS[minutes];
    return `rgb(${r} ${g} ${b} / ${a})`;
  }

  protected formatMeters(meters: number): string {
    return `${Math.round(meters)} m`;
  }
}
