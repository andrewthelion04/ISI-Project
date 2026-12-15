import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';

/** GET /me: the signed-in user as the backend knows them (created as calator on first call). */
export interface Me {
  uid: string;
  email: string;
  role: 'calator' | 'dispecer';
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = environment.apiUrl;

  me() {
    return this.http.get<Me>(`${this.base}/me`);
  }

  routes() {
    return this.http.get<any[]>(`${this.base}/routes`);
  }

  arrivals(stopId: string) {
    return this.http.get<any>(`${this.base}/stops/${stopId}/arrivals`);
  }

  favorites() {
    return this.http.get<any[]>(`${this.base}/favorites`);
  }

  segmentSpeeds(hour: number) {
    return this.http.get<any>(`${this.base}/stats/segment-speeds`, { params: { hour } });
  }

  // TODO: remaining endpoints (punctuality, top-segments, alerts, demo)
}
