import { Component, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Arrival, ApiService, RoutePunctuality, apiErrorMessage } from '../../core/api.service';
import { FavoritesService } from '../../core/favorites.service';
import { formatArrival, formatDelay, formatLocalTime } from '../../core/format';
import { ALERT_STOPS_BEFORE, ProximityService } from '../../core/proximity.service';
import { DirectionChain, RouteInfo, StaticDataService, StopInfo } from '../../core/static-data.service';
import { ROUTE_TYPE_STYLES } from '../map/route-types';

/** Arrivals at the favourite stops are refreshed this often while the page is open (our backend only). */
const ARRIVALS_REFRESH_MS = 30000;
const SEARCH_LIMIT = 8;

interface StopView {
  favoriteId: number;
  stop: StopInfo | undefined;
  stopId: string;
  directions: string;
}

/**
 * Traveller page: favourite stops (with live arrivals) and lines, the punctuality of the favourite
 * lines per local hour, and the status of the "vehiculul e la 2 stații de tine" alert.
 */
@Component({
  selector: 'app-favorites',
  template: `
    <div class="page">
      @if (favorites.error()) {
        <p class="error" role="alert">{{ favorites.error() }} <button type="button" (click)="favorites.load()">Reîncearcă</button></p>
      }
      @if (message()) {
        <p class="error" role="alert">{{ message() }}</p>
      }

      <section>
        <h2>Stațiile mele</h2>
        @for (s of stopViews(); track s.favoriteId) {
          <article class="card">
            <header>
              <div>
                <b>{{ s.stop?.name ?? 'Stația ' + s.stopId }}</b>
                <div class="muted">{{ s.directions }}</div>
              </div>
              <button type="button" class="link" (click)="remove(s.favoriteId)">Șterge</button>
            </header>
            <ul class="arrivals">
              @for (a of arrivals()[s.stopId] ?? []; track a.route_id) {
                <li [class.muted]="!a.live">
                  <b>{{ a.short_name }}</b>
                  @if (a.live && a.minutes != null) {
                    {{ arrivalText(a) }}
                  } @else {
                    fără date live
                  }
                </li>
              } @empty {
                <li class="muted">{{ arrivalsError()[s.stopId] ?? 'Se încarcă sosirile…' }}</li>
              }
            </ul>
          </article>
        } @empty {
          <p class="hint">Nu ai stații favorite. Caută una mai jos sau deschide o stație pe hartă și alege „Adaugă la favorite”.</p>
        }
        @if (arrivalsAt()) {
          <p class="hint">Sosiri actualizate la {{ time(arrivalsAt()!) }} (la fiecare 30 s).</p>
        }

        <label class="field" for="stop-search">Adaugă o stație</label>
        <input id="stop-search" type="search" placeholder="Numele stației" [value]="query()" (input)="query.set($any($event.target).value)" />
        <ul class="results">
          @for (stop of searchResults(); track stop.stopId) {
            <li>
              <span>
                <b>{{ stop.name }}</b> <span class="muted">{{ directionsOf(stop.stopId) }}</span>
              </span>
              <button type="button" (click)="addStop(stop.stopId)">Adaugă</button>
            </li>
          }
        </ul>
      </section>

      <section>
        <h2>Liniile mele</h2>
        <ul class="chips">
          @for (f of favoriteRoutes(); track f.favoriteId) {
            <li>
              <span class="line-swatch" [style.background]="colorOf(f.route)"></span>
              {{ lineLabel(f.route, f.routeId) }}
              <button type="button" class="link" (click)="remove(f.favoriteId)" [attr.aria-label]="'Șterge ' + lineLabel(f.route, f.routeId)">✕</button>
            </li>
          } @empty {
            <li class="muted">Nu ai linii favorite.</li>
          }
        </ul>
        <label class="field">
          Adaugă o linie
          <select (change)="addRoute($any($event.target)); $any($event.target).value = ''">
            <option value="">Alege linia</option>
            @for (r of otherRoutes(); track r.routeId) {
              <option [value]="r.routeId">{{ lineLabel(r, r.routeId) }}</option>
            }
          </select>
        </label>
      </section>

      <section>
        <h2>Punctualitatea liniilor mele</h2>
        <p class="hint">
          Întârzierea medie față de orar și cât din sosiri sunt „la timp” (cel mult 1 min mai devreme și 3 min mai târziu), pe ore,
          din ultimele
          <select class="inline" [value]="days()" (change)="setDays(+$any($event.target).value)" aria-label="Perioada">
            <option value="1">1 zi</option>
            <option value="7">7 zile</option>
            <option value="30">30 de zile</option>
          </select>
        </p>
        @for (f of favoriteRoutes(); track f.favoriteId) {
          <h3>{{ lineLabel(f.route, f.routeId) }}</h3>
          @if (punctuality()[f.routeId]; as p) {
            @if (p.hours.length) {
              <table>
                <thead>
                  <tr><th>Ora</th><th>Întârziere medie</th><th>La timp</th><th class="num">Mostre</th></tr>
                </thead>
                <tbody>
                  @for (h of p.hours; track h.hour) {
                    <tr>
                      <td>{{ pad(h.hour) }}:00</td>
                      <td class="num">{{ delay(h.avg_delay_s) }}</td>
                      <td>
                        <span class="bar" [title]="h.on_time_pct + '% la timp'">
                          <span [style.width.%]="h.on_time_pct"></span>
                        </span>
                        {{ h.on_time_pct.toFixed(0) }}%
                      </td>
                      <td class="num">{{ h.samples }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="hint">Nu există date pentru această perioadă.</p>
            }
          } @else {
            <p class="hint">{{ punctualityError()[f.routeId] ?? 'Se încarcă…' }}</p>
          }
        } @empty {
          <p class="hint">Adaugă o linie favorită ca să-i vezi punctualitatea.</p>
        }
      </section>

      <section>
        <h2>Alerta de apropiere</h2>
        <p>
          Cât timp aplicația e deschisă, primești o alertă când un vehicul e la {{ alertStops }} stații (sau mai puțin) de una dintre
          stațiile tale favorite, pe sensul care vine spre ea.
        </p>
        <p class="status">{{ proximityStatus() }}</p>
        @if (notifications() !== 'granted' && notifications() !== 'unsupported') {
          <button type="button" (click)="enableNotifications()">Primește alertele și ca notificări în browser</button>
        }
        @if (notifications() === 'denied') {
          <p class="hint">Notificările sunt blocate în browser; alertele apar doar în aplicație.</p>
        }
      </section>
    </div>
  `,
  styleUrl: './favorites.scss',
})
export class FavoritesPage implements OnInit, OnDestroy {
  protected favorites = inject(FavoritesService);
  private proximity = inject(ProximityService);
  private api = inject(ApiService);
  private staticData = inject(StaticDataService);

  protected alertStops = ALERT_STOPS_BEFORE;
  protected time = formatLocalTime;
  protected delay = formatDelay;

  private stops = signal<Map<string, StopInfo>>(new Map());
  private routes = signal<Map<string, RouteInfo>>(new Map());
  private chains = signal<DirectionChain[]>([]);
  protected query = signal('');
  protected message = signal<string | null>(null);
  protected arrivals = signal<Partial<Record<string, Arrival[]>>>({});
  protected arrivalsError = signal<Partial<Record<string, string>>>({});
  protected arrivalsAt = signal<Date | null>(null);
  protected days = signal(7);
  protected punctuality = signal<Partial<Record<string, RoutePunctuality>>>({});
  protected punctualityError = signal<Partial<Record<string, string>>>({});
  protected notifications = signal<NotificationPermission | 'unsupported'>('Notification' in window ? Notification.permission : 'unsupported');

  protected stopViews = computed<StopView[]>(() =>
    this.favorites.items().flatMap((f) =>
      f.stop_id ? [{ favoriteId: f.id, stopId: f.stop_id, stop: this.stops().get(f.stop_id), directions: this.directionsOf(f.stop_id) }] : [],
    ),
  );
  protected favoriteRoutes = computed(() =>
    this.favorites.items().flatMap((f) => (f.route_id ? [{ favoriteId: f.id, routeId: f.route_id, route: this.routes().get(f.route_id) }] : [])),
  );
  protected otherRoutes = computed(() =>
    [...this.routes().values()]
      .filter((r) => !this.favorites.hasRoute(r.routeId))
      .sort((a, b) => typeOrder(a.routeType) - typeOrder(b.routeType) || a.shortName.localeCompare(b.shortName, 'ro', { numeric: true })),
  );
  protected searchResults = computed(() => {
    const q = normalize(this.query().trim());
    if (q.length < 2) return [];
    return [...this.stops().values()]
      .filter((s) => normalize(s.name).includes(q) && !this.favorites.hasStop(s.stopId))
      .sort((a, b) => a.name.localeCompare(b.name, 'ro'))
      .slice(0, SEARCH_LIMIT);
  });
  protected proximityStatus = computed(() => {
    if (!this.favorites.stopIds().length) return 'Inactivă: adaugă o stație favorită.';
    switch (this.proximity.status()) {
      case 'on':
        return `Activă pentru ${this.favorites.stopIds().length} ${this.favorites.stopIds().length === 1 ? 'stație' : 'stații'}.`;
      case 'connecting':
        return 'Se conectează la pozițiile live…';
      case 'error':
        return 'Pozițiile live nu sunt disponibile acum (serverul STB Live nu răspunde); se reîncearcă automat.';
      default:
        return 'Inactivă.';
    }
  });

  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Arrivals of the favourite stops and punctuality of the favourite lines follow the favourites.
    effect(() => {
      const stopIds = this.favorites.stopIds();
      untracked(() => void this.loadArrivals(stopIds));
    });
    effect(() => {
      const routeIds = this.favorites.routeIds();
      const days = this.days();
      untracked(() => void this.loadPunctuality(routeIds, days));
    });
  }

  async ngOnInit() {
    this.refreshTimer = setInterval(() => void this.loadArrivals(this.favorites.stopIds()), ARRIVALS_REFRESH_MS);
    try {
      const [stops, routes, chains] = await Promise.all([this.staticData.stops(), this.staticData.routes(), this.staticData.chains()]);
      this.stops.set(stops);
      this.routes.set(routes);
      this.chains.set(chains);
    } catch {
      this.message.set('Datele rețelei (/data/*.geojson) lipsesc: rulează ETL-ul cu --publish.');
    }
  }

  ngOnDestroy() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  protected async addStop(stopId: string) {
    this.message.set(await this.favorites.addStop(stopId));
    if (!this.message()) this.query.set('');
  }

  protected async addRoute(select: HTMLSelectElement) {
    if (!select.value) return;
    this.message.set(await this.favorites.addRoute(select.value));
  }

  protected async remove(id: number) {
    this.message.set(await this.favorites.remove(id));
  }

  protected setDays(days: number) {
    this.days.set(days);
  }

  protected async enableNotifications() {
    this.notifications.set(await this.proximity.enableBrowserNotifications());
  }

  protected arrivalText(a: Arrival): string {
    const later = a.next_minutes.slice(1);
    return formatArrival(a.minutes!) + (later.length ? `, apoi ${later.join(', ')} min` : '');
  }

  /** "69 spre Bd. Basarabia, 97 spre Clabucet": the lines and directions that serve the stop. */
  protected directionsOf(stopId: string): string {
    const parts = this.chains()
      .filter((c) => c.stopIds.slice(0, -1).includes(stopId)) // the terminus of a direction is not a boarding stop
      .map((c) => {
        const route = this.routes().get(c.routeId);
        const headsign = route?.headsigns.get(c.directionId);
        return `${route?.shortName ?? c.routeId}${headsign ? ` spre ${headsign}` : ''}`;
      });
    return [...new Set(parts)].join(', ') || (this.stops().get(stopId)?.lines.join(', ') ?? '');
  }

  protected lineLabel(route: RouteInfo | undefined, routeId: string): string {
    if (!route) return `Linia ${routeId}`;
    const label = ROUTE_TYPE_STYLES.find((s) => s.value === route.routeType)?.label ?? 'Linia';
    return `${label} ${route.shortName}`;
  }

  protected colorOf(route: RouteInfo | undefined): string {
    return ROUTE_TYPE_STYLES.find((s) => s.value === route?.routeType)?.color ?? '#6B7280';
  }

  protected pad(hour: number): string {
    return String(hour).padStart(2, '0');
  }

  private async loadArrivals(stopIds: string[]) {
    if (!stopIds.length) return;
    const results = await Promise.allSettled(stopIds.map((id) => firstValueFrom(this.api.arrivals(id))));
    const arrivals: Record<string, Arrival[]> = {};
    const errors: Record<string, string> = {};
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') arrivals[stopIds[i]] = r.value.arrivals;
      else errors[stopIds[i]] = apiErrorMessage(r.reason, 'Sosirile nu sunt disponibile acum.');
    });
    this.arrivals.set(arrivals);
    this.arrivalsError.set(errors);
    this.arrivalsAt.set(Object.keys(arrivals).length ? new Date() : null);
  }

  private async loadPunctuality(routeIds: string[], days: number) {
    this.punctuality.set({});
    this.punctualityError.set({});
    await Promise.all(
      routeIds.map(async (id) => {
        try {
          const p = await firstValueFrom(this.api.routePunctuality(id, days));
          if (days === this.days()) this.punctuality.update((all) => ({ ...all, [id]: p }));
        } catch (err) {
          if (days === this.days()) {
            this.punctualityError.update((all) => ({ ...all, [id]: apiErrorMessage(err, 'Punctualitatea nu a putut fi citită.') }));
          }
        }
      }),
    );
  }
}

function typeOrder(routeType: number): number {
  const i = ROUTE_TYPE_STYLES.findIndex((s) => s.value === routeType);
  return i < 0 ? ROUTE_TYPE_STYLES.length : i;
}

/** Case- and diacritic-insensitive search ("piata" finds "Piața"). */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
