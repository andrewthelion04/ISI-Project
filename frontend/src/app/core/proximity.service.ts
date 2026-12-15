import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { environment } from '../../environments/environment';
import { FavoritesService } from './favorites.service';
import { LonLat, distanceToPathMeters, webMercatorToLonLat } from './geo';
import { DirectionChain, RouteInfo, StaticDataService, StopInfo } from './static-data.service';

/** Alert when the vehicle is this many stops (or fewer) before a favourite stop. */
export const ALERT_STOPS_BEFORE = 2;
/** A position further than this from every segment of its direction is ignored (GPS noise, depot). */
const MAX_OFF_ROUTE_M = 100;
/** The same vehicle is announced again for the same stop only after this long. */
const REPEAT_AFTER_MS = 30 * 60 * 1000;
/** An alert disappears from the screen after this long. */
const SHOW_FOR_MS = 2 * 60 * 1000;
const RECONNECT_MIN_MS = 5000;
const RECONNECT_MAX_MS = 60000;

export interface ProximityAlert {
  id: number;
  text: string;
  at: Date;
}

export type ProximityStatus = 'off' | 'connecting' | 'on' | 'error';

interface VehicleFeature {
  geometry?: { x: number; y: number };
  attributes?: { vehicle_id?: string; route_id?: string; direction_id?: number | null };
}

/**
 * "Vehiculul e la 2 stații de tine": computed in the browser, while the app is open, from the live
 * positions (/ws/vehicles) and the favourite stops. Each position is matched to the nearest segment
 * of its direction (direction_id comes filled in from the collector); the stops still to pass come
 * from the stop order of that direction (segments.geojson).
 */
@Injectable({ providedIn: 'root' })
export class ProximityService {
  private favorites = inject(FavoritesService);
  private staticData = inject(StaticDataService);

  readonly alerts = signal<ProximityAlert[]>([]);
  readonly status = signal<ProximityStatus>('off');
  readonly active = computed(() => this.favorites.available() && this.favorites.stopIds().length > 0);

  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = RECONNECT_MIN_MS;
  private announced = new Map<string, number>(); // `${vehicle_id}:${stop_id}` -> time
  private nextId = 1;
  private data: { chains: Map<string, DirectionChain>; stops: Map<string, StopInfo>; routes: Map<string, RouteInfo> } | null = null;

  constructor() {
    effect(() => {
      const active = this.active();
      untracked(() => (active ? this.connect() : this.disconnect()));
    });
  }

  dismiss(id: number) {
    this.alerts.update((alerts) => alerts.filter((a) => a.id !== id));
  }

  /** Browser notifications are optional: the in-app alert is always shown. */
  async enableBrowserNotifications(): Promise<NotificationPermission | 'unsupported'> {
    if (!('Notification' in window)) return 'unsupported';
    return Notification.permission === 'default' ? Notification.requestPermission() : Notification.permission;
  }

  private async connect() {
    if (this.socket) return;
    this.clearReconnect();
    this.status.set('connecting');
    try {
      await this.loadData();
    } catch (err) {
      console.warn('[STB Live] Proximity alert: static data (/data/*.geojson) not available:', err);
      this.status.set('error');
      this.scheduleReconnect();
      return;
    }
    if (!this.active() || this.socket) return;
    const socket = new WebSocket(`${environment.wsUrl}/vehicles`);
    this.socket = socket;
    let handshakeDone = false;
    // Same handshake as the StreamLayer: the backend answers it, then streams Web Mercator features.
    socket.onopen = () => socket.send(JSON.stringify({ filter: null, format: 'json', spatialReference: { wkid: 102100 } }));
    socket.onmessage = (event) => {
      let message: { type?: string; features?: VehicleFeature[] };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!handshakeDone) {
        handshakeDone = true;
        this.status.set('on');
        this.reconnectDelay = RECONNECT_MIN_MS;
        return;
      }
      for (const feature of message.features ?? []) this.check(feature);
    };
    socket.onerror = () => this.status.set('error');
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.active()) {
        this.status.set('error');
        this.scheduleReconnect();
      } else {
        this.status.set('off');
      }
    };
  }

  private disconnect() {
    this.clearReconnect();
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.status.set('off');
    this.alerts.set([]);
    this.announced.clear();
  }

  private scheduleReconnect() {
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.active()) void this.connect();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private async loadData() {
    if (this.data) return;
    const [chains, stops, routes] = await Promise.all([this.staticData.chains(), this.staticData.stops(), this.staticData.routes()]);
    this.data = { chains: new Map(chains.map((c) => [`${c.routeId}:${c.directionId}`, c])), stops, routes };
  }

  private check(feature: VehicleFeature) {
    const a = feature.attributes;
    const data = this.data;
    if (!data || !a?.vehicle_id || !a.route_id || a.direction_id == null || !feature.geometry) return;
    const chain = data.chains.get(`${a.route_id}:${a.direction_id}`);
    if (!chain) return;
    const favorites = this.favorites.stopIds().filter((id) => chain.stopIds.includes(id));
    if (!favorites.length) return;

    const fromIndex = locate(webMercatorToLonLat(feature.geometry.x, feature.geometry.y), chain);
    if (fromIndex == null) return;
    for (const stopId of favorites) {
      // The vehicle is between stops fromIndex and fromIndex + 1; stopsAway = 1 means the next stop is yours.
      const index = chain.stopIds.indexOf(stopId, fromIndex + 1);
      const stopsAway = index - fromIndex;
      if (index < 0 || stopsAway < 1 || stopsAway > ALERT_STOPS_BEFORE) continue;
      const key = `${a.vehicle_id}:${stopId}`;
      const last = this.announced.get(key);
      if (last && Date.now() - last < REPEAT_AFTER_MS) continue;
      this.announced.set(key, Date.now());
      this.announce(alertText(data.routes.get(a.route_id), a.direction_id, data.stops.get(stopId), stopsAway));
    }
  }

  private announce(text: string) {
    const alert: ProximityAlert = { id: this.nextId++, text, at: new Date() };
    this.alerts.update((alerts) => [alert, ...alerts].slice(0, 5));
    setTimeout(() => this.dismiss(alert.id), SHOW_FOR_MS);
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('STB Live', { body: text, tag: `stb-${alert.id}` });
    }
  }
}

/** Index of the stop the vehicle last passed (start of the nearest segment), or null if off the route. */
function locate(position: LonLat, chain: DirectionChain): number | null {
  let best: { fromIndex: number; meters: number } | null = null;
  for (const segment of chain.segments) {
    const meters = distanceToPathMeters(position, segment.path);
    if (!best || meters < best.meters) best = { fromIndex: segment.fromIndex, meters };
  }
  return best && best.meters <= MAX_OFF_ROUTE_M ? best.fromIndex : null;
}

function alertText(route: RouteInfo | undefined, directionId: number, stop: StopInfo | undefined, stopsAway: number): string {
  const kind = route?.routeType === 0 ? 'Tramvaiul' : route?.routeType === 11 ? 'Troleibuzul' : 'Autobuzul';
  const headsign = route?.headsigns.get(directionId);
  const line = `${kind} ${route?.shortName ?? ''}${headsign ? ` spre ${headsign}` : ''}`;
  const name = stop?.name ?? 'stația ta';
  return stopsAway === 1 ? `${line} ajunge acum în ${name} (următoarea stație).` : `${line} e la ${stopsAway} stații de ${name}.`;
}
