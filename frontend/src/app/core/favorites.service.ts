import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService, Favorite, apiErrorMessage } from './api.service';
import { AuthService } from './auth.service';

/**
 * The signed-in traveller's favourite lines and stops (GET/POST/DELETE /favorites), loaded when the
 * role is calator or dispecer and cleared on logout. Shared by the Favorite page, the map popup
 * ("Adaugă la favorite") and the proximity alert.
 */
@Injectable({ providedIn: 'root' })
export class FavoritesService {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  readonly items = signal<Favorite[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly stopIds = computed(() => [...new Set(this.items().flatMap((f) => (f.stop_id ? [f.stop_id] : [])))]);
  readonly routeIds = computed(() => [...new Set(this.items().flatMap((f) => (f.route_id ? [f.route_id] : [])))]);

  /** True when the current role may have favourites (the backend checks it again on every call). */
  readonly available = computed(() => this.auth.authReady() && this.auth.role() !== 'vizitator');

  private generation = 0;

  constructor() {
    effect(() => {
      const available = this.available();
      const uid = this.auth.user()?.uid;
      untracked(() => (available && uid ? void this.load() : this.clear()));
    });
  }

  async load(): Promise<void> {
    const generation = ++this.generation;
    this.error.set(null);
    try {
      const items = await firstValueFrom(this.api.favorites());
      if (generation !== this.generation) return;
      this.items.set(items);
      this.loaded.set(true);
    } catch (err) {
      if (generation !== this.generation) return;
      this.error.set(apiErrorMessage(err, 'Favoritele nu au putut fi citite.'));
    }
  }

  hasStop(stopId: string): boolean {
    return this.stopIds().includes(stopId);
  }

  hasRoute(routeId: string): boolean {
    return this.routeIds().includes(routeId);
  }

  /** Adds a favourite stop (no duplicate); returns an error message for the user, or null. */
  addStop(stopId: string): Promise<string | null> {
    return this.hasStop(stopId) ? Promise.resolve(null) : this.add({ stop_id: stopId });
  }

  addRoute(routeId: string): Promise<string | null> {
    return this.hasRoute(routeId) ? Promise.resolve(null) : this.add({ route_id: routeId });
  }

  async remove(id: number): Promise<string | null> {
    try {
      await firstValueFrom(this.api.deleteFavorite(id));
      this.items.update((items) => items.filter((f) => f.id !== id));
      return null;
    } catch (err) {
      return apiErrorMessage(err, 'Favoritul nu a putut fi șters.');
    }
  }

  private async add(favorite: { route_id: string } | { stop_id: string }): Promise<string | null> {
    try {
      const { id } = await firstValueFrom(this.api.addFavorite(favorite));
      const item: Favorite = { id, route_id: null, stop_id: null, ...favorite };
      this.items.update((items) => [...items, item]);
      return null;
    } catch (err) {
      return apiErrorMessage(err, 'Favoritul nu a putut fi salvat.');
    }
  }

  private clear() {
    this.generation++;
    this.items.set([]);
    this.loaded.set(false);
    this.error.set(null);
  }
}
