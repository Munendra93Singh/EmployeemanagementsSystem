import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';

interface DemoAccount {
  label: string;
  role: string;
  email: string;
  password: string;
}

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="login-page">
      <div class="login-card card">
        <div class="brand-header">
          <span class="badge badge-info">XML-Only Architecture</span>
          <h1>Employee Management & Live Monitoring</h1>
          <p class="muted mt-1">
            Node.js + Express + WebSocket + JWT RBAC with automatic per-employee XML storage.
          </p>
        </div>

        @if (errorMsg()) {
          <div class="alert-banner alert-error mt-2">{{ errorMsg() }}</div>
        }

        <form (ngSubmit)="submit()" class="mt-2">
          <div class="form-field">
            <label for="identifier">Email or Username</label>
            <input
              id="identifier"
              name="identifier"
              class="input"
              [(ngModel)]="identifier"
              placeholder="e.g. admin@ems.local"
              required
            />
          </div>

          <div class="form-field mt-2">
            <label for="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              class="input"
              [(ngModel)]="password"
              placeholder="Enter password"
              required
            />
          </div>

          <button class="btn btn-primary full-btn mt-2" type="submit" [disabled]="loading()">
            {{ loading() ? 'Signing in...' : 'Sign In' }}
          </button>
        </form>

        <div class="demo-box mt-3">
          <p class="stat-label">Quick Demo Role Sign-In</p>
          <div class="demo-grid mt-1">
            @for (acct of demoAccounts; track acct.email) {
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                (click)="fillAndSignIn(acct)"
                [disabled]="loading()"
              >
                {{ acct.label }} ({{ acct.role }})
              </button>
            }
          </div>
        </div>
      </div>
    </div>
  `,
  styles: `
    .login-page {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #1e3a8a 100%);
    }
    .login-card {
      max-width: 470px;
      width: 100%;
      padding: 2rem;
    }
    .brand-header h1 {
      font-size: 1.4rem;
      margin-top: 0.6rem;
    }
    .full-btn {
      width: 100%;
      padding: 0.65rem 1rem;
    }
    .demo-box {
      border-top: 1px solid var(--border);
      padding-top: 1rem;
    }
    .demo-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
  `,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  identifier = '';
  password = '';
  readonly loading = signal(false);
  readonly errorMsg = signal('');

  readonly demoAccounts: DemoAccount[] = [
    { label: 'Vikram', role: 'SuperAdmin', email: 'superadmin@ems.local', password: 'SuperAdmin@123' },
    { label: 'Ananya', role: 'Admin', email: 'admin@ems.local', password: 'Admin@123' },
    { label: 'Rohan (IT)', role: 'Manager', email: 'manager.it@ems.local', password: 'Manager@123' },
    { label: 'Sneha (HR)', role: 'Manager', email: 'manager.hr@ems.local', password: 'Manager@123' },
    { label: 'Rahul (IT)', role: 'Employee', email: 'rahul@example.com', password: 'Employee@123' },
    { label: 'Priya (HR)', role: 'Employee', email: 'priya@example.com', password: 'Employee@123' },
  ];

  async submit(): Promise<void> {
    this.errorMsg.set('');
    this.loading.set(true);
    try {
      await this.auth.login(this.identifier, this.password);
      await this.router.navigate(['/dashboard']);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Login failed. Check credentials.');
    } finally {
      this.loading.set(false);
    }
  }

  fillAndSignIn(acct: DemoAccount): void {
    this.identifier = acct.email;
    this.password = acct.password;
    void this.submit();
  }
}
