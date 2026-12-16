import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { WebSocketService } from '../../services/websocket.service';

interface QuickRole {
  label: string;
  role: string;
  email: string;
  password: string;
  color: string;
}

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  template: `
    <div class="ems-shell">
      <header class="topbar">
        <div class="topbar-left">
          <a routerLink="/dashboard" class="brand-link">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L4 5.5V11.5C4 16.8 7.4 21.6 12 23C16.6 21.6 20 16.8 20 11.5V5.5L12 2Z" stroke="#38bdf8" stroke-width="2" fill="rgba(56,189,248,0.18)"/>
              <circle cx="12" cy="10" r="2.4" stroke="#38bdf8" stroke-width="1.6"/>
              <path d="M8.5 16.5C9.4 14.8 10.6 14 12 14C13.4 14 14.6 14.8 15.5 16.5" stroke="#38bdf8" stroke-width="1.6" stroke-linecap="round"/>
            </svg>
            <strong>EMS</strong>
          </a>

          <nav class="top-nav">
            <a routerLink="/dashboard" routerLinkActive="active" class="top-nav-item">Dashboard</a>
            <a routerLink="/employees" routerLinkActive="active" class="top-nav-item">
              {{ isEmployee() ? 'My Profile' : 'Employees' }}
            </a>
            <a routerLink="/attendance" routerLinkActive="active" class="top-nav-item">Attendance &amp; Breaks</a>
            <a routerLink="/monitoring" routerLinkActive="active" class="top-nav-item">Live Monitoring</a>
            @if (isAdminOrSuperAdmin()) {
              <a routerLink="/admin-settings" routerLinkActive="active" class="top-nav-item">Settings</a>
            }
          </nav>

          <span class="ws-chip" [class.ws-live]="wsState() === 'connected'">
            <span class="ws-dot"></span>
            {{ wsState() === 'connected' ? 'Live XML Sync' : (isAuthenticated() ? wsState() : 'Preview Mode') }}
          </span>
        </div>

        <div class="topbar-actions">
          <div class="search-box">
            <span>🔍</span>
            <input class="search-input" [(ngModel)]="globalSearch" placeholder="Search employees, reports..." />
          </div>

          @if (toastMessage()) {
            <div class="ws-toast">
              <span>{{ toastMessage() }}</span>
              <button class="toast-close" (click)="toastMessage.set('')">×</button>
            </div>
          }

          <a routerLink="/monitoring" class="icon-btn" title="Alerts & Monitoring">🔔</a>

          @if (isAuthenticated()) {
            <div class="user-pill" (click)="showAuthModal.set(true)" title="Switch Role">
              <span class="avatar-circle">{{ userInitials() }}</span>
              <div class="user-info">
                <span class="u-role">{{ user()?.Role }}</span>
                <span class="u-name">{{ user()?.Name }}</span>
              </div>
              <span>▾</span>
            </div>
            <button class="btn btn-secondary btn-sm" (click)="logout()">Sign Out</button>
          } @else {
            <button class="btn btn-primary btn-sm" (click)="showAuthModal.set(true)">
              Super Admin ▾
            </button>
          }
        </div>
      </header>

      <main class="page-content">
        <router-outlet />
      </main>

      <footer class="ems-footer">
        <span>⊙ Real-time Monitoring</span>
        <span>🔔 Smart Alerts</span>
        <span>☕ Break Management</span>
        <span>📈 Productivity Tracking</span>
        <span>🛡 Secure &amp; Reliable</span>
        <span>👤 Role-based Access</span>
      </footer>
    </div>

    @if (showAuthModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="flex-between">
            <div>
              <h3>Sign In / Switch Role</h3>
              <p class="muted">Select a role for live JWT-authenticated XML &amp; WebSocket sync.</p>
            </div>
            <button class="btn btn-secondary btn-sm" (click)="showAuthModal.set(false)">Close</button>
          </div>

          @if (authError()) {
            <div class="alert-banner alert-error mt-2">{{ authError() }}</div>
          }

          <div class="role-cards-grid mt-2">
            @for (r of quickRoles; track r.email) {
              <button
                type="button"
                class="role-tile"
                [style.--tile-accent]="r.color"
                [disabled]="authLoading()"
                (click)="quickSignIn(r)"
              >
                <span class="role-badge-ico">👤</span>
                <strong>{{ r.label }}</strong>
                <span class="muted">{{ r.role }}</span>
              </button>
            }
          </div>

          <form (ngSubmit)="submitLogin()" class="mt-2" style="border-top: 1px solid var(--border); padding-top: 0.85rem;">
            <div class="form-grid">
              <div class="form-field">
                <label>Email or Username</label>
                <input class="input" name="id" [(ngModel)]="loginId" placeholder="admin@ems.local" required />
              </div>
              <div class="form-field">
                <label>Password</label>
                <input class="input" name="pw" type="password" [(ngModel)]="loginPw" placeholder="Password" required />
              </div>
            </div>
            <button class="btn btn-primary mt-2" type="submit" [disabled]="authLoading()">
              {{ authLoading() ? 'Authenticating...' : 'Authenticate with JWT' }}
            </button>
          </form>
        </div>
      </div>
    }
  `,
  styles: `
    .ems-shell { height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
    .topbar { background: var(--sidebar-bg); color: #fff; border-bottom: 1px solid rgba(255,255,255,0.08); padding: 0.42rem 0.9rem; display: flex; align-items: center; justify-content: space-between; gap: 0.65rem; flex-shrink: 0; }
    .topbar-left { display: flex; align-items: center; gap: 0.65rem; flex-wrap: wrap; }
    .brand-link { display: inline-flex; align-items: center; gap: 0.4rem; color: #fff; text-decoration: none; font-size: 0.98rem; margin-right: 0.25rem; }
    .top-nav { display: flex; align-items: center; gap: 0.22rem; }
    .top-nav-item { padding: 0.28rem 0.62rem; border-radius: 6px; color: #cbd5e1; text-decoration: none; font-size: 0.76rem; font-weight: 500; }
    .top-nav-item:hover { background: var(--sidebar-hover); color: #fff; }
    .top-nav-item.active { background: var(--primary); color: #fff; }
    .ws-chip { display: inline-flex; align-items: center; gap: 0.32rem; padding: 0.16rem 0.5rem; border-radius: 999px; font-size: 0.68rem; font-weight: 600; background: rgba(255,255,255,0.1); color: #cbd5e1; }
    .ws-chip.ws-live { background: rgba(16,185,129,0.2); color: #34d399; }
    .ws-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .topbar-actions { display: flex; align-items: center; gap: 0.45rem; }
    .search-box { display: flex; align-items: center; gap: 0.35rem; background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.14); border-radius: 999px; padding: 0.24rem 0.65rem; width: 210px; }
    .search-input { border: none; background: transparent; outline: none; width: 100%; font-size: 0.75rem; color: #fff; }
    .search-input::placeholder { color: #94a3b8; }
    .icon-btn { width: 28px; height: 28px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.16); display: inline-flex; align-items: center; justify-content: center; text-decoration: none; background: rgba(255,255,255,0.06); font-size: 0.78rem; }
    .user-pill { display: inline-flex; align-items: center; gap: 0.38rem; padding: 0.16rem 0.5rem 0.16rem 0.22rem; border: 1px solid rgba(255,255,255,0.18); border-radius: 999px; cursor: pointer; background: rgba(255,255,255,0.08); color: #fff; }
    .avatar-circle { width: 22px; height: 22px; border-radius: 50%; background: var(--primary); color: #fff; font-size: 0.65rem; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }
    .user-info { display: flex; flex-direction: column; line-height: 1.05; }
    .u-role { font-size: 0.68rem; font-weight: 700; }
    .u-name { font-size: 0.62rem; color: #cbd5e1; }
    .ws-toast { display: inline-flex; align-items: center; gap: 0.35rem; background: #1d4ed8; color: #fff; border-radius: 6px; padding: 0.18rem 0.5rem; font-size: 0.7rem; font-weight: 600; }
    .toast-close { border: none; background: transparent; cursor: pointer; color: inherit; font-size: 0.88rem; }
    .page-content { padding: 0.6rem 0.8rem; flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    .ems-footer { background: var(--sidebar-bg); color: #cbd5e1; padding: 0.36rem 1rem; display: flex; justify-content: space-around; gap: 0.75rem; flex-wrap: wrap; font-size: 0.7rem; border-top: 1px solid rgba(255,255,255,0.08); flex-shrink: 0; }
    .role-cards-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.55rem; }
    .role-tile { display: flex; flex-direction: column; align-items: flex-start; gap: 0.18rem; padding: 0.65rem; border-radius: 9px; border: 1px solid var(--border); background: #f8fafc; cursor: pointer; text-align: left; }
    .role-tile:hover { border-color: var(--tile-accent, var(--primary)); background: #fff; }
    .role-badge-ico { width: 26px; height: 26px; border-radius: 7px; background: var(--tile-accent, var(--primary)); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 0.8rem; }
  `,
})
export class ShellComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly ws = inject(WebSocketService);

  readonly user = this.auth.currentUser;
  readonly isAuthenticated = this.auth.isAuthenticated;
  readonly wsState = this.ws.connectionState;
  readonly showAuthModal = signal(false);
  readonly authLoading = signal(false);
  readonly authError = signal('');
  readonly toastMessage = signal('');

  globalSearch = '';
  loginId = '';
  loginPw = '';

  readonly isEmployee = computed(() => this.auth.role() === 'Employee');
  readonly isAdminOrSuperAdmin = computed(() =>
    this.auth.hasRole('SuperAdmin', 'Admin'),
  );
  readonly userInitials = computed(() => {
    const name = this.user()?.Name || 'SA';
    return name
      .split(' ')
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  });

  readonly quickRoles: QuickRole[] = [
    { label: 'Super Admin', role: 'Vikram Mehta', email: 'superadmin@ems.local', password: 'SuperAdmin@123', color: '#8b5cf6' },
    { label: 'Admin', role: 'Ananya Verma', email: 'admin@ems.local', password: 'Admin@123', color: '#2563eb' },
    { label: 'Manager (IT)', role: 'Rohan Kulkarni', email: 'manager.it@ems.local', password: 'Manager@123', color: '#10b981' },
    { label: 'Employee', role: 'Rahul Sharma', email: 'rahul@example.com', password: 'Employee@123', color: '#f59e0b' },
  ];

  private sub?: Subscription;
  private toastTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.sub = this.ws.events$.subscribe((ev) => {
      if (ev.type === 'ws.connected') return;
      const msg = this.formatEvent(ev.type, ev.payload);
      if (msg) {
        this.toastMessage.set(msg);
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => this.toastMessage.set(''), 5000);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  async quickSignIn(acct: QuickRole): Promise<void> {
    this.loginId = acct.email;
    this.loginPw = acct.password;
    await this.submitLogin();
  }

  async submitLogin(): Promise<void> {
    this.authError.set('');
    this.authLoading.set(true);
    try {
      await this.auth.login(this.loginId, this.loginPw);
      this.showAuthModal.set(false);
    } catch (err: any) {
      this.authError.set(err?.error?.error || 'Authentication failed');
    } finally {
      this.authLoading.set(false);
    }
  }

  logout(): void {
    this.ws.disconnect();
    this.auth.logout(false);
  }

  private formatEvent(type: string, payload: any): string {
    switch (type) {
      case 'employee.created':
        return `New employee: ${payload?.employee?.Name} (${payload?.employee?.EmployeeId})`;
      case 'employee.updated':
        return `Updated: ${payload?.employee?.Name}`;
      case 'employee.assigned':
        return `Manager assigned: ${payload?.employee?.Name} -> ${payload?.employee?.ManagerId}`;
      case 'employee.transferred':
        return `Transferred: ${payload?.employee?.Name} -> ${payload?.employee?.Department}`;
      case 'employee.deactivated':
        return `Deactivated: ${payload?.employee?.Name}`;
      case 'attendance.updated':
        return `Attendance: ${payload?.employeeName || payload?.employeeId}`;
      case 'break.started':
        return `Break started: ${payload?.employeeName || payload?.employeeId}`;
      case 'break.completed':
        return `Break completed: ${payload?.employeeName || payload?.employeeId}`;
      case 'alert.created':
        return `Alert: ${payload?.alert?.Title}`;
      default:
        return `Sync: ${type}`;
    }
  }
}
