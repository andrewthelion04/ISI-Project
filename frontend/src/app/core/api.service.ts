import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';

/** GET /me: the signed-in user as the backend knows them (created as calator on first call). */
export interface Me {
  uid: string;
  email: string;
  role: 'calator' | 'dispecer';
}

export interface RouteSummary {
  route_id: string;
  short_name: string;
  route_type: number;
}

/** One line at a stop. `minutes` = next_minutes[0]; both empty/null when there is no live prediction. */
export interface Arrival {
  route_id: string;
  short_name: string;
  minutes: number | null;
  /** Minutes until the next vehicles of the line (up to 3), soonest first. */
  next_minutes: number[];
  live: boolean;
}

export interface StopArrivals {
  stop_id: string;
  arrivals: Arrival[];
}

export interface StopRef {
  stop_id: string;
  name: string;
}

/** A segment (stop -> next stop of one direction) with its average speed at one hour or over all hours. */
export interface SegmentSpeed {
  segment_id: number;
  route_id: string;
  short_name: string;
  route_type: number;
  direction_id: number;
  sequence: number;
  from_stop: StopRef;
  to_stop: StopRef;
  length_m: number;
  avg_speed_kmh: number;
  samples: number;
  /** GeoJSON LineString in WGS84 (only in /stats/segment-speeds). */
  geometry?: { type: 'LineString'; coordinates: number[][] };
}

export interface SegmentSpeeds {
  hour: number;
  segments: SegmentSpeed[];
}

export interface TopSegments {
  hour: number | null;
  min_samples: number;
  segments: SegmentSpeed[];
}

export interface Favorite {
  id: number;
  route_id: string | null;
  stop_id: string | null;
}

export interface HourPunctuality {
  hour: number;
  avg_delay_s: number;
  on_time_pct: number;
  samples: number;
}

export interface RoutePunctuality {
  route_id: string;
  days: number;
  /** [-60, 180]: "la timp" = at most 1 min early and 3 min late against the static timetable. */
  on_time_window_s: [number, number];
  hours: HourPunctuality[];
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = environment.apiUrl;

  me() {
    return this.http.get<Me>(`${this.base}/me`);
  }

  routes() {
    return this.http.get<RouteSummary[]>(`${this.base}/routes`);
  }

  arrivals(stopId: string) {
    return this.http.get<StopArrivals>(`${this.base}/stops/${encodeURIComponent(stopId)}/arrivals`);
  }

  favorites() {
    return this.http.get<Favorite[]>(`${this.base}/favorites`);
  }

  addFavorite(favorite: { route_id: string } | { stop_id: string }) {
    return this.http.post<{ id: number }>(`${this.base}/favorites`, favorite);
  }

  deleteFavorite(id: number) {
    return this.http.delete<void>(`${this.base}/favorites/${id}`);
  }

  routePunctuality(routeId: string, days = 7) {
    return this.http.get<RoutePunctuality>(`${this.base}/routes/${encodeURIComponent(routeId)}/punctuality`, { params: { days } });
  }

  segmentSpeeds(hour: number) {
    return this.http.get<SegmentSpeeds>(`${this.base}/stats/segment-speeds`, { params: { hour } });
  }

  /** Slowest segments at one hour, or over all hours when hour is null. */
  topSegments(hour: number | null, limit = 10) {
    const params: Record<string, number> = { limit };
    if (hour != null) params['hour'] = hour;
    return this.http.get<TopSegments>(`${this.base}/stats/top-segments`, { params });
  }

  // TODO: remaining endpoints (punctuality, top-segments, alerts, demo)
}

/**
 * A message for the user from a failed backend call. The backend's 400/404 messages are Romanian
 * (`{ error, status, message }`) and are shown as they are; the other cases get a generic text.
 */
export function apiErrorMessage(err: unknown, fallback = 'Serverul nu a putut răspunde. Încearcă din nou.'): string {
  if (!(err instanceof HttpErrorResponse)) return fallback;
  if (err.status === 0) return 'Serverul STB Live nu răspunde.';
  if (err.status === 401) return 'Sesiunea a expirat. Autentifică-te din nou.';
  if (err.status === 403) return 'Contul tău nu are drepturi pentru această acțiune.';
  const message = typeof err.error?.message === 'string' ? err.error.message : '';
  return (err.status === 400 || err.status === 404) && message ? message : fallback;
}
