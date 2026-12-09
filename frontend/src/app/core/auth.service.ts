import { Injectable, signal } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { environment } from '../../environments/environment';

export type Role = 'vizitator' | 'calator' | 'dispecer';

/** Firebase is used ONLY for authentication. Roles come from the backend (users table). */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private auth = getAuth(initializeApp(environment.firebase));

  readonly user = signal<User | null>(null);
  readonly role = signal<Role>('vizitator');

  constructor() {
    onAuthStateChanged(this.auth, (u) => {
      this.user.set(u);
      // TODO: fetch the real role from the backend (e.g. a /me endpoint — needs team agreement + docs update)
      this.role.set(u ? 'calator' : 'vizitator');
    });
  }

  login(email: string, password: string) {
    return signInWithEmailAndPassword(this.auth, email, password);
  }

  register(email: string, password: string) {
    return createUserWithEmailAndPassword(this.auth, email, password);
  }

  logout() {
    return signOut(this.auth);
  }

  async idToken(): Promise<string | null> {
    return this.auth.currentUser ? this.auth.currentUser.getIdToken() : null;
  }
}
