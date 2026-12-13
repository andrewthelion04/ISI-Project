import { Injectable, signal } from '@angular/core';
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
import { environment } from '../../environments/environment';

export type Role = 'vizitator' | 'calator' | 'dispecer';

/** Thrown by login/register when environment.firebase is not filled in. */
export class AuthNotConfiguredError extends Error {
  constructor() {
    super('Firebase is not configured (environment.firebase.apiKey is empty).');
  }
}

/** Firebase is used ONLY for authentication. Roles come from the backend (users table). */
@Injectable({ providedIn: 'root' })
export class AuthService {
  /** False when environment.firebase is empty: the app runs, everyone stays a visitor. */
  readonly configured = !!environment.firebase.apiKey;

  private auth: Auth | null = this.configured ? getAuth(initializeApp(environment.firebase)) : null;

  readonly user = signal<User | null>(null);
  readonly role = signal<Role>('vizitator');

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
      // TODO: fetch the real role from the backend (e.g. a /me endpoint — needs team agreement + docs update)
      this.role.set(u ? 'calator' : 'vizitator');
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
}
