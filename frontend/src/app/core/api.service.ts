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
    return this.http.get<any[]>(`${this.base}/favorites`);
  }

  segmentSpeeds(hour: number) {
    return this.http.get<any>(`${this.base}/stats/segment-speeds`, { params: { hour } });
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
