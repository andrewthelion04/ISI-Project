import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  Auth,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiService } from './api.service';

export type Role = 'vizitator' | 'calator' | 'dispecer';

/** Thrown by login/register when environment.firebase is not filled in. */
export class AuthNotConfiguredError extends Error {
  constructor() {
    super('Firebase is not configured (environment.firebase.apiKey is empty).');
  }
}

/**
 * Firebase is used ONLY for authentication. The role comes from the backend (GET /me, users table).
 * The UI only hides what the role does not allow: the real authorization is done by the backend.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);

  /** False when environment.firebase is empty: the app runs, everyone stays a visitor. */
  readonly configured = !!environment.firebase.apiKey;

  private auth: Auth | null = this.configured ? getAuth(initializeApp(environment.firebase)) : null;

  readonly user = signal<User | null>(null);
  readonly role = signal<Role>('vizitator');
  /** True once Firebase has answered and, for a signed-in user, GET /me has answered too. */
  readonly authReady = signal(!this.configured);
  /** Why the role could not be read from the backend (the user stays signed in, as a visitor). */
  readonly roleError = signal<string | null>(null);

  /** Incremented on every auth change, so a slow /me answer for an older session is ignored. */
  private generation = 0;

  constructor() {
    if (!this.auth) {
      console.warn(
        '[STB Live] environment.firebase.apiKey is empty in src/environments/environment.ts. ' +
          'Firebase Authentication is disabled: login/register are unavailable and every user is a visitor.',
      );
      return;
    }
    onAuthStateChanged(this.auth, (u) => {
      this.user.set(u);
      void this.loadRole();
    });
  }

  login(email: string, password: string) {
    if (!this.auth) return Promise.reject(new AuthNotConfiguredError());
    return signInWithEmailAndPassword(this.auth, email, password);
  }

  register(email: string, password: string) {
    if (!this.auth) return Promise.reject(new AuthNotConfiguredError());
    return createUserWithEmailAndPassword(this.auth, email, password);
  }

  logout() {
    if (!this.auth) return Promise.resolve();
    return signOut(this.auth);
  }

  async idToken(): Promise<string | null> {
    return this.auth?.currentUser ? this.auth.currentUser.getIdToken() : null;
  }

  /** Asks the backend for the role again (e.g. after it was down). */
  retryRole(): Promise<void> {
    return this.loadRole();
  }

  /** Sets role/roleError from GET /me for the current Firebase user; visitor when signed out. */
  private async loadRole(): Promise<void> {
    const generation = ++this.generation;
    this.role.set('vizitator');
    this.roleError.set(null);
    if (!this.user()) {
      this.authReady.set(true);
      return;
    }
    this.authReady.set(false);
    let role: Role = 'vizitator';
    let error: string | null = null;
    try {
      role = (await firstValueFrom(this.api.me())).role;
    } catch (err) {
      error = roleErrorMessage(err);
    }
    if (generation !== this.generation) return; // signed out or in again meanwhile
    this.role.set(role);
    this.roleError.set(error);
    this.authReady.set(true);
  }
}

function roleErrorMessage(err: unknown): string {
  const status = err instanceof HttpErrorResponse ? err.status : -1;
  switch (status) {
    case 0:
      return (
        'Serverul STB Live nu răspunde. Ești autentificat, dar paginile pentru călător ' +
        'și dispecer nu sunt disponibile acum.'
      );
    case 401:
      return 'Serverul nu a putut verifica sesiunea. Ieși din cont și autentifică-te din nou.';
    case 503:
      return 'Autentificarea nu este configurată pe server. Paginile pentru călător și dispecer nu sunt disponibile acum.';
    default:
      return 'Rolul contului nu a putut fi citit de pe server. Paginile pentru călător și dispecer nu sunt disponibile acum.';
  }
}
