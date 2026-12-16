import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthUser, UserRole } from '../models/ems.models';

const TOKEN_KEY = 'ems_jwt_token';
const USER_KEY = 'ems_current_user';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly _token = signal<string | null>(this.readStorage(TOKEN_KEY));
  private readonly _user = signal<AuthUser | null>(this.readJsonStorage<AuthUser>(USER_KEY));

  readonly token = this._token.asReadonly();
  readonly currentUser = this._user.asReadonly();
  readonly isAuthenticated = computed(() => Boolean(this._token() && this._user()));
  readonly role = computed<UserRole | null>(() => this._user()?.Role ?? null);

  async login(identifier: string, password: string): Promise<AuthUser> {
    const res = await firstValueFrom(
      this.http.post<{ token: string; user: AuthUser }>('/api/auth/login', {
        identifier,
        password,
      }),
    );
    this._token.set(res.token);
    this._user.set(res.user);
    this.writeStorage(TOKEN_KEY, res.token);
    this.writeStorage(USER_KEY, JSON.stringify(res.user));
    return res.user;
  }

  async refreshProfile(): Promise<AuthUser | null> {
    if (!this._token()) return null;
    try {
      const res = await firstValueFrom(this.http.get<{ user: AuthUser }>('/api/auth/me'));
      this._user.set(res.user);
      this.writeStorage(USER_KEY, JSON.stringify(res.user));
      return res.user;
    } catch {
      this.logout();
      return null;
    }
  }

  logout(redirect = true): void {
    this._token.set(null);
    this._user.set(null);
    if (this.isBrowser) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
    if (redirect) {
      void this.router.navigate(['/login']);
    }
  }

  hasRole(...roles: UserRole[]): boolean {
    const r = this.role();
    return Boolean(r && roles.includes(r));
  }

  private readStorage(key: string): string | null {
    if (!this.isBrowser) return null;
    return localStorage.getItem(key);
  }

  private readJsonStorage<T>(key: string): T | null {
    const raw = this.readStorage(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string): void {
    if (!this.isBrowser) return;
    localStorage.setItem(key, value);
  }
}
