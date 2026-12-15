import { Injectable, computed, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import type { ServiceAlert } from './api.service';
import { RouteInfo, StaticDataService } from './static-data.service';

const KEEP = 20;
const RECONNECT_MIN_MS = 5000;
const RECONNECT_MAX_MS = 60000;

export interface BandAlert extends ServiceAlert {
  /** "Linia 69" / "Toată rețeaua" */
  scope: string;
  /** First line of the message (TPBI alerts: the header; the description follows). */
  title: string;
  details: string;
}

/**
 * The alerts band under the top bar: a plain WebSocket on /ws/alerts (not a StreamLayer), open for
 * everyone, visitors included. The backend sends only new alerts (dispatcher alerts, and TPBI alerts
 * the first time they appear), so the band starts empty when the app is opened.
 */
@Injectable({ providedIn: 'root' })
export class AlertsService {
  private staticData = inject(StaticDataService);

  private all = signal<BandAlert[]>([]);
  private dismissed = signal<ReadonlySet<number>>(new Set());
  /** Newest first, without the ones closed by the user. */
  readonly visible = computed(() => this.all().filter((a) => !this.dismissed().has(a.id)));

  private socket: WebSocket | null = null;
  private reconnectDelay = RECONNECT_MIN_MS;
  private routes = new Map<string, RouteInfo>();

  /** Called once by the app shell. */
  start() {
    this.staticData
      .routes()
      .then((routes) => (this.routes = routes))
      .catch(() => {});
    this.connect();
  }

  dismiss(id: number) {
    this.dismissed.update((ids) => new Set([...ids, id]));
  }

  dismissAll() {
    this.dismissed.set(new Set(this.all().map((a) => a.id)));
  }

  private connect() {
    const socket = new WebSocket(`${environment.wsUrl}/alerts`);
    this.socket = socket;
    socket.onopen = () => (this.reconnectDelay = RECONNECT_MIN_MS);
    socket.onmessage = (event) => {
      try {
        this.add(JSON.parse(event.data) as ServiceAlert);
      } catch {
        // not an alert message: ignore
      }
    };
    // The backend may be down: retry quietly, with a growing delay.
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
    };
  }

  private add(alert: ServiceAlert) {
    if (typeof alert?.id !== 'number' || typeof alert.message !== 'string') return;
    const [title, ...rest] = alert.message.trim().split('\n');
    const route = alert.route_id ? this.routes.get(alert.route_id) : undefined;
    const band: BandAlert = {
      ...alert,
      scope: alert.route_id ? `Linia ${route?.shortName ?? alert.route_id}` : 'Toată rețeaua',
      title,
      details: rest.join('\n').trim(),
    };
    this.all.update((alerts) => [band, ...alerts.filter((a) => a.id !== alert.id)].slice(0, KEEP));
  }
}
