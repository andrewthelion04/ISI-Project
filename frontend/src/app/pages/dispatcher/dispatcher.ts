import { CUSTOM_ELEMENTS_SCHEMA, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import '@arcgis/map-components/components/arcgis-map';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import SimpleRenderer from '@arcgis/core/renderers/SimpleRenderer';
import { firstValueFrom } from 'rxjs';
import { ApiService, SegmentSpeed, apiErrorMessage } from '../../core/api.service';
import { BASEMAP, DataLayer, createRoutesLayer } from '../../core/arcgis-setup';
import { StaticDataService } from '../../core/static-data.service';
import { WalkingError, WalkingService } from '../../core/walking.service';
import { LineOption, loadLines } from '../map/route-types';
import { AlertForm } from './alert-form';
import { DemoToggle } from './demo-toggle';
import { PunctualityStats } from './punctuality-stats';
import { SPEED_CLASSES, currentLocalHour, hourRange, speedClass } from './speed-classes';
import { Headsigns, SpeedMapLayers } from './speed-map';
import { CORRIDOR_M, COVERED_FILL, SERVED_MIN, UNDERSERVED_COLOR, UnderservedResult, UnderservedZones } from './underserved';

interface DirectionOption {
  directionId: number;
  label: string;
}

/**
 * Dispatcher page: the speed map (segments coloured by average speed at one local hour, from
 * /stats/segment-speeds, never from raw positions), the slowest segments (/stats/top-segments),
 * punctuality per line, the alert form and the demo switch.
 * The backend checks the dispecer role on every call; the route guard only hides the page.
 */
@Component({
  selector: 'app-dispatcher',
  imports: [PunctualityStats, AlertForm, DemoToggle],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <aside class="panel">
      <section>
        <h2>Harta vitezelor</h2>
        <label class="field" for="hour">
          Ora <b>{{ hourLabel(hourDraft()) }}</b>
        </label>
        <input
          id="hour"
          type="range"
          min="0"
          max="23"
          step="1"
          [value]="hourDraft()"
          (input)="hourDraft.set(+$any($event.target).value)"
          (change)="setHour(+$any($event.target).value)"
          aria-label="Ora"
        />
        <div class="ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>

        <label class="field">
          Linia
          <select [value]="routeId() ?? ''" (change)="setRoute($any($event.target).value || null)">
            <option value="">Toate liniile</option>
            @for (line of lines(); track line.routeId) {
              <option [value]="line.routeId">{{ line.label }}</option>
            }
          </select>
        </label>
        @if (routeId()) {
          <label class="field">
            Sensul
            <select [value]="directionId() ?? ''" (change)="setDirection($any($event.target).value)">
              <option value="">Ambele sensuri</option>
              @for (d of directions(); track d.directionId) {
                <option [value]="d.directionId">{{ d.label }}</option>
              }
            </select>
          </label>
        }

        <ul class="legend">
          @for (cls of classes; track cls.id) {
            <li>
              <span class="swatch" [style.background]="cls.color" [style.height.px]="cls.width"></span>
              <span>{{ cls.label }} <span class="muted">{{ cls.range }}</span></span>
              <span class="count">{{ classCounts()[cls.id] }}</span>
            </li>
          }
        </ul>

        @if (loading()) {
          <p class="status" role="status">Se încarcă vitezele…</p>
        } @else if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        } @else if (!shown().length) {
          <p class="hint">
            Nu există date pentru {{ hourLabel(hour()) }}{{ routeId() ? ' pe această linie' : '' }}. Istoricul se strânge doar
            cât rulează colectorul.
          </p>
        } @else {
          <p class="hint">
            {{ shown().length }} segmente cu date. Viteza comercială medie din ultimele 7 zile, cu opririle incluse.
            @if (!routeId()) { Sensurile se suprapun: cel mai lent e desenat deasupra. }
          </p>
        }
      </section>

      <section>
        <h2>Cele mai lente segmente</h2>
        <label class="check">
          <input type="checkbox" [checked]="topAllHours()" (change)="setTopAllHours($any($event.target).checked)" />
          Toate orele (altfel, ora aleasă)
        </label>
        @if (topError()) {
          <p class="error" role="alert">{{ topError() }}</p>
        } @else if (!top().length && !topLoading()) {
          <p class="hint">Niciun segment cu cel puțin {{ topMinSamples() }} mostre.</p>
        }
        <ol class="top">
          @for (s of top(); track s.segment_id) {
            <li>
              <button type="button" [class.active]="selectedId() === s.segment_id" (click)="focus(s)">
                <span class="dot" [style.background]="colorOf(s)"></span>
                <span class="what">
                  <b>{{ s.short_name }}</b> {{ s.from_stop.name }} → {{ s.to_stop.name }}
                  <span class="muted">{{ headsignOf(s) }}</span>
                </span>
                <span class="speed">{{ s.avg_speed_kmh.toFixed(1) }} km/h<br /><span class="muted">{{ s.samples }} mostre</span></span>
              </button>
            </li>
          }
        </ol>
        @if (focusNote()) {
          <p class="hint">{{ focusNote() }}</p>
        }
      </section>

      <section>
        <h2>Zone slab deservite</h2>
        <p class="hint">
          Porțiunile aflate la cel mult {{ corridorKm }} km de traseele liniilor din care cea mai apropiată stație e la peste
          {{ servedMin }} minute de mers pe jos, pe rețeaua stradală reală (ArcGIS Service Area).
        </p>
        <label class="field">
          Liniile
          <select [value]="zonesRouteId() ?? ''" (change)="zonesRouteId.set($any($event.target).value || null)">
            <option value="">Toate liniile urmărite</option>
            @for (line of lines(); track line.routeId) {
              <option [value]="line.routeId">{{ line.label }}</option>
            }
          </select>
        </label>
        <button type="button" class="action" [disabled]="zonesBusy()" (click)="computeZones()">
          {{ zonesBusy() ? 'Se calculează…' : 'Calculează zonele' }}
        </button>
        <p class="hint">Calculul folosește serviciul ArcGIS Service Area și consumă credite; rezultatul se păstrează cât e deschisă pagina.</p>
        @if (zonesError()) {
          <p class="error" role="alert">{{ zonesError() }}</p>
        }
        @if (zones(); as z) {
          <ul class="legend">
            <li>
              <span class="swatch area" [style.background]="covered"></span>
              <span>La cel mult {{ servedMin }} min pe jos de o stație</span><span></span>
            </li>
            <li>
              <span class="swatch area hatch" [style.color]="underserved"></span>
              <span>Slab deservit</span>
              <span class="count">{{ z.underservedKm2.toFixed(1) }} km²</span>
            </li>
          </ul>
          <p>
            {{ z.underservedKm2.toFixed(1) }} km² din {{ z.corridorKm2.toFixed(1) }} km² ({{ pct(z) }}%) sunt slab deservite, față de
            {{ z.stops }} stații.
          </p>
          <button type="button" class="action" (click)="hideZones()">Ascunde zonele</button>
        }
      </section>

      <section><app-punctuality-stats /></section>
      <section><app-alert-form [lines]="lines()" /></section>
      <section><app-demo-toggle /></section>
    </aside>

    <arcgis-map [basemap]="basemap" [center]="[26.1025, 44.4268]" zoom="12" (arcgisViewReadyChange)="onViewReady($event)"></arcgis-map>
  `,
  styleUrl: './dispatcher.scss',
})
export class DispatcherPage implements OnDestroy {
  private api = inject(ApiService);
  private staticData = inject(StaticDataService);
  private zonesLayers = new UnderservedZones(inject(WalkingService));
  private routesLayer: DataLayer | null = null;

  protected corridorKm = CORRIDOR_M / 1000;
  protected servedMin = SERVED_MIN;
  protected covered = `rgb(${COVERED_FILL.slice(0, 3).join(' ')} / ${COVERED_FILL[3]})`;
  protected underserved = `rgb(${UNDERSERVED_COLOR.slice(0, 3).join(' ')})`;
  protected zonesRouteId = signal<string | null>(null);
  protected zonesBusy = signal(false);
  protected zonesError = signal<string | null>(null);
  protected zones = signal<UnderservedResult | null>(null);

  protected basemap = BASEMAP;
  protected classes = SPEED_CLASSES;
  protected hourLabel = hourRange;

  protected hour = signal(currentLocalHour());
  protected hourDraft = signal(this.hour());
  protected routeId = signal<string | null>(null);
  protected directionId = signal<number | null>(null);
  protected lines = signal<LineOption[]>([]);
  private headsigns = signal<Headsigns>(new Map());

  private segments = signal<SegmentSpeed[]>([]);
  protected loading = signal(false);
  protected error = signal<string | null>(null);
  /** Segments of the chosen line and direction (all when none is chosen). */
  protected shown = computed(() =>
    this.segments().filter(
      (s) => (!this.routeId() || s.route_id === this.routeId()) && (this.directionId() == null || s.direction_id === this.directionId()),
    ),
  );
  protected classCounts = computed(() => {
    const counts: Record<string, number> = { slow: 0, medium: 0, fast: 0 };
    for (const s of this.shown()) counts[speedClass(s.avg_speed_kmh).id]++;
    return counts;
  });
  protected directions = computed<DirectionOption[]>(() => {
    const routeId = this.routeId();
    if (!routeId) return [];
    return [0, 1].map((d) => {
      const headsign = this.headsigns().get(`${routeId}:${d}`);
      return { directionId: d, label: headsign ? `spre ${headsign}` : `sensul ${d}` };
    });
  });

  protected top = signal<SegmentSpeed[]>([]);
  protected topAllHours = signal(false);
  protected topLoading = signal(false);
  protected topError = signal<string | null>(null);
  protected topMinSamples = signal(3);
  protected selectedId = signal<number | null>(null);
  protected focusNote = signal<string | null>(null);

  private mapEl: HTMLArcgisMapElement | null = null;
  private layers = new SpeedMapLayers(() => this.headsigns());
  private speedRequest = 0;
  private topRequest = 0;

  ngOnDestroy() {
    this.mapEl = null;
    this.routesLayer = null;
  }

  onViewReady(event: Event) {
    const mapEl = event.target as HTMLArcgisMapElement;
    this.mapEl = mapEl;
    // The lines in light grey under the speeds: context where a segment has no data at that hour.
    const routesLayer = createRoutesLayer({
      title: 'Trasee',
      renderer: new SimpleRenderer({ symbol: new SimpleLineSymbol({ color: [107, 114, 128, 0.55], width: 2 }) }),
      popupEnabled: false,
    });
    this.routesLayer = routesLayer;
    // Zones under the routes, the speeds on top.
    mapEl.map!.addMany([this.zonesLayers.layer, routesLayer, this.layers.selection, this.layers.segments]);
    void this.loadRouteInfo(routesLayer);
    void this.loadSpeeds();
    void this.loadTop();
  }

  /** Explicit action only: the Service Area call costs ArcGIS credits. */
  protected async computeZones() {
    if (!this.routesLayer || this.zonesBusy()) return;
    this.zonesBusy.set(true);
    this.zonesError.set(null);
    try {
      const routeId = this.zonesRouteId();
      const shortName = routeId ? this.lines().find((l) => l.routeId === routeId)?.shortName : null;
      const stops = [...(await this.staticData.stops()).values()].filter((s) => !shortName || s.lines.includes(shortName));
      this.zones.set(await this.zonesLayers.compute(this.routesLayer, routeId ? [routeId] : null, stops.map((s) => s.position)));
    } catch (err) {
      if (!(err instanceof WalkingError)) console.warn('[STB Live] Underserved zones failed:', err);
      this.zonesError.set(err instanceof WalkingError ? err.message : 'Zonele nu au putut fi calculate. Încearcă din nou.');
    } finally {
      this.zonesBusy.set(false);
    }
  }

  protected hideZones() {
    this.zonesLayers.clear();
    this.zones.set(null);
  }

  protected pct(z: UnderservedResult): string {
    return z.corridorKm2 ? ((100 * z.underservedKm2) / z.corridorKm2).toFixed(0) : '0';
  }

  protected setHour(hour: number) {
    this.hourDraft.set(hour);
    if (hour === this.hour()) return;
    this.hour.set(hour);
    void this.loadSpeeds();
    if (!this.topAllHours()) void this.loadTop();
  }

  protected setRoute(routeId: string | null) {
    this.routeId.set(routeId);
    this.directionId.set(null);
    this.redraw();
    void this.zoomToShown();
  }

  protected setDirection(value: string) {
    this.directionId.set(value === '' ? null : Number(value));
    this.redraw();
  }

  protected setTopAllHours(all: boolean) {
    this.topAllHours.set(all);
    void this.loadTop();
  }

  protected colorOf(s: SegmentSpeed): string {
    return speedClass(s.avg_speed_kmh).color;
  }

  protected headsignOf(s: SegmentSpeed): string {
    const headsign = this.headsigns().get(`${s.route_id}:${s.direction_id}`);
    return headsign ? `spre ${headsign}` : '';
  }

  /** Top list -> map: highlight the segment, zoom to it and open its popup. */
  protected async focus(s: SegmentSpeed) {
    this.selectedId.set(s.segment_id);
    this.focusNote.set(null);
    // The segment may be hidden by the line/direction filter: show everything again.
    if ((this.routeId() && this.routeId() !== s.route_id) || (this.directionId() != null && this.directionId() !== s.direction_id)) {
      this.routeId.set(null);
      this.directionId.set(null);
      this.redraw();
    }
    const graphic = this.layers.graphic(s.segment_id);
    if (!graphic || !this.mapEl) {
      this.layers.select(null);
      this.focusNote.set(`Segmentul nu are date la ${hourRange(this.hour())}: alege altă oră pe slider.`);
      return;
    }
    this.layers.select(s.segment_id);
    const extent = graphic.geometry?.extent;
    if (extent) await this.mapEl.goTo(extent.clone().expand(2.5));
    this.mapEl.view.openPopup({ features: [graphic], location: extent?.center ?? undefined });
  }

  private async loadSpeeds() {
    const request = ++this.speedRequest;
    this.loading.set(true);
    this.error.set(null);
    try {
      const { segments } = await firstValueFrom(this.api.segmentSpeeds(this.hour()));
      if (request !== this.speedRequest) return;
      this.segments.set(segments);
    } catch (err) {
      if (request !== this.speedRequest) return;
      this.segments.set([]);
      this.error.set(apiErrorMessage(err, 'Vitezele nu au putut fi citite.'));
    } finally {
      if (request === this.speedRequest) this.loading.set(false);
    }
    this.redraw();
  }

  private async loadTop() {
    const request = ++this.topRequest;
    this.topLoading.set(true);
    this.topError.set(null);
    try {
      const result = await firstValueFrom(this.api.topSegments(this.topAllHours() ? null : this.hour(), 10));
      if (request !== this.topRequest) return;
      this.top.set(result.segments);
      this.topMinSamples.set(result.min_samples);
    } catch (err) {
      if (request !== this.topRequest) return;
      this.top.set([]);
      this.topError.set(apiErrorMessage(err, 'Topul segmentelor nu a putut fi citit.'));
    } finally {
      if (request === this.topRequest) this.topLoading.set(false);
    }
  }

  private redraw() {
    this.mapEl?.view?.closePopup();
    this.layers.show(this.shown(), this.hour());
    const selected = this.selectedId();
    this.layers.select(selected != null && this.layers.graphic(selected) ? selected : null);
  }

  private async zoomToShown() {
    const extents = this.shown()
      .map((s) => this.layers.graphic(s.segment_id)?.geometry?.extent)
      .filter((e): e is NonNullable<typeof e> => !!e);
    if (!extents.length || !this.mapEl) return;
    const union = extents.reduce((a, b) => a.clone().union(b));
    await this.mapEl.goTo(union.expand(1.15));
  }

  /** Line names and direction headsigns from the routes layer (same data as the main map). */
  private async loadRouteInfo(routesLayer: DataLayer) {
    try {
      this.lines.set(await loadLines(routesLayer));
      const { features } = await routesLayer.queryFeatures({
        where: '1=1',
        outFields: ['route_id', 'direction_id', 'headsign'],
        returnGeometry: false,
      });
      const headsigns: Headsigns = new Map();
      for (const { attributes: a } of features) {
        if (a['headsign']) headsigns.set(`${a['route_id']}:${a['direction_id']}`, String(a['headsign']));
      }
      this.headsigns.set(headsigns);
      this.redraw(); // popups include the headsign
    } catch (err) {
      console.warn('[STB Live] Could not read the lines from the routes layer:', err);
    }
  }
}
