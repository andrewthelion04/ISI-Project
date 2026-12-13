import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthNotConfiguredError, AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <h2>Autentificare</h2>
    <form (ngSubmit)="login()">
      <input type="email" name="email" placeholder="Email" [(ngModel)]="email" required />
      <input type="password" name="password" placeholder="Parolă" [(ngModel)]="password" required />
      <button type="submit">Intră în cont</button>
      <button type="button" (click)="register()">Creează cont</button>
    </form>
    @if (error()) { <p class="error">{{ error() }}</p> }
  `,
  styles: `:host { display: block; padding: 1rem; } form { display: grid; gap: .5rem; max-width: 320px; } .error { color: #b00020; }`,
})
export class LoginPage {
  private auth = inject(AuthService);
  private router = inject(Router);
  email = '';
  password = '';
  error = signal('');

  async login() {
    await this.run(() => this.auth.login(this.email, this.password));
  }

  async register() {
    await this.run(() => this.auth.register(this.email, this.password));
  }

  private async run(action: () => Promise<unknown>) {
    try {
      await action();
      this.router.navigateByUrl('/');
    } catch (err) {
      this.error.set(
        err instanceof AuthNotConfiguredError
          ? 'Autentificarea nu este configurată în această instalare. Poți folosi harta ca vizitator.'
          : 'Autentificarea a eșuat. Verifică emailul și parola.',
      );
    }
  }
}
