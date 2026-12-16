import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { EmsApiService } from '../../services/ems-api.service';
import { AppSettings, AuditLogEntry, AuthUser } from '../../models/ems.models';

@Component({
  selector: 'app-admin-settings',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="flex-between">
      <div>
        <h2>Settings, User Accounts & Audit Logs</h2>
        <p class="muted">
          Super Admin configures Settings.xml and Admin accounts; Admins and Super Admins inspect XML audit trails.
        </p>
      </div>
      <button class="btn btn-secondary btn-sm" (click)="loadAll()">Refresh</button>
    </div>

    @if (feedbackMsg()) {
      <div class="alert-banner alert-success mt-2">{{ feedbackMsg() }}</div>
    }
    @if (errorMsg()) {
      <div class="alert-banner alert-error mt-2">{{ errorMsg() }}</div>
    }

    <div class="two-col mt-2">
      @if (settings(); as s) {
        <div class="card">
          <h3>Application Settings (Settings.xml)</h3>
          <div class="form-grid mt-2">
            <div class="form-field">
              <label>Shift Start Time</label>
              <input class="input" [(ngModel)]="s.ShiftStartTime" [disabled]="!isSuperAdmin()" />
            </div>
            <div class="form-field">
              <label>Shift End Time</label>
              <input class="input" [(ngModel)]="s.ShiftEndTime" [disabled]="!isSuperAdmin()" />
            </div>
            <div class="form-field">
              <label>Continuous Work Reminder (min)</label>
              <input class="input" [(ngModel)]="s.ContinuousWorkReminderMinutes" [disabled]="!isSuperAdmin()" />
            </div>
            <div class="form-field">
              <label>Suggested Break (min)</label>
              <input class="input" [(ngModel)]="s.SuggestedBreakMinutes" [disabled]="!isSuperAdmin()" />
            </div>
            <div class="form-field">
              <label>Monitoring Retention (days)</label>
              <input class="input" [(ngModel)]="s.MonitoringRetentionDays" [disabled]="!isSuperAdmin()" />
            </div>
            <div class="form-field">
              <label>Late Grace (min)</label>
              <input class="input" [(ngModel)]="s.LateGraceMinutes" [disabled]="!isSuperAdmin()" />
            </div>
          </div>
          @if (isSuperAdmin()) {
            <button class="btn btn-primary btn-sm mt-2" (click)="saveSettings()">Save Settings.xml</button>
          } @else {
            <p class="muted mt-2">Only Super Admin can modify Settings.xml.</p>
          }
        </div>
      }

      @if (isSuperAdmin()) {
        <div class="card">
          <h3>Create Admin Account (Super Admin Only)</h3>
          <form (ngSubmit)="createAdmin()" class="mt-2">
            <div class="form-grid">
              <div class="form-field">
                <label>Name</label>
                <input class="input" name="aName" [(ngModel)]="adminForm.name" required />
              </div>
              <div class="form-field">
                <label>Email</label>
                <input class="input" name="aEmail" type="email" [(ngModel)]="adminForm.email" required />
              </div>
              <div class="form-field">
                <label>Password</label>
                <input class="input" name="aPass" type="password" [(ngModel)]="adminForm.password" required />
              </div>
              <div class="form-field">
                <label>Role</label>
                <select class="select" name="aRole" [(ngModel)]="adminForm.role">
                  <option value="Admin">Admin</option>
                  <option value="SuperAdmin">SuperAdmin</option>
                </select>
              </div>
            </div>
            <button class="btn btn-primary btn-sm mt-2" type="submit">Create Admin</button>
          </form>
        </div>
      }
    </div>

    <div class="card mt-2">
      <h3>System Users (UsersIndex.xml)</h3>
      <div class="table-wrap mt-2">
        <table>
          <thead>
            <tr>
              <th>User ID</th>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              @if (isSuperAdmin()) {
                <th>Action</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (u of users(); track u.UserId) {
              <tr>
                <td>{{ u.UserId }}</td>
                <td>{{ u.Name }}</td>
                <td>{{ u.Email }}</td>
                <td><span class="badge badge-info">{{ u.Role }}</span></td>
                <td>
                  <span class="badge" [class.badge-success]="u.Status === 'Active'" [class.badge-danger]="u.Status !== 'Active'">
                    {{ u.Status }}
                  </span>
                </td>
                @if (isSuperAdmin()) {
                  <td>
                    <button class="btn btn-secondary btn-sm" (click)="toggleUserStatus(u)">
                      {{ u.Status === 'Active' ? 'Deactivate' : 'Activate' }}
                    </button>
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card mt-2">
      <h3>Recent XML Audit Logs</h3>
      <div class="table-wrap mt-2">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Actor</th>
              <th>Role</th>
              <th>Action</th>
              <th>Target</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            @for (log of logs(); track log.AuditId) {
              <tr>
                <td>{{ log.Timestamp.slice(0, 19) }}</td>
                <td>{{ log.ActorUserId }}</td>
                <td>{{ log.ActorRole }}</td>
                <td><strong>{{ log.Action }}</strong></td>
                <td>{{ log.TargetType }}:{{ log.TargetId }}</td>
                <td>{{ log.Details }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
    .two-col {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
    }
  `,
})
export class AdminSettingsComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(EmsApiService);

  readonly isSuperAdmin = computed(() => this.auth.role() === 'SuperAdmin');
  readonly settings = signal<AppSettings | null>(null);
  readonly users = signal<AuthUser[]>([]);
  readonly logs = signal<AuditLogEntry[]>([]);
  readonly feedbackMsg = signal('');
  readonly errorMsg = signal('');

  adminForm: { name: string; email: string; password: string; role: 'Admin' | 'SuperAdmin' } = {
    name: '',
    email: '',
    password: '',
    role: 'Admin',
  };

  ngOnInit(): void {
    void this.loadAll();
  }

  async loadAll(): Promise<void> {
    this.errorMsg.set('');
    try {
      const [s, u, l] = await Promise.all([
        this.api.getSettings(),
        this.api.listUsers(),
        this.api.getAuditLogs(30),
      ]);
      this.settings.set(s.settings);
      this.users.set(u.users);
      this.logs.set(l.logs);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to load settings');
    }
  }

  async saveSettings(): Promise<void> {
    const s = this.settings();
    if (!s) return;
    try {
      const res = await this.api.updateSettings(s);
      this.settings.set(res.settings);
      this.feedbackMsg.set('Settings.xml updated.');
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to save settings');
    }
  }

  async createAdmin(): Promise<void> {
    try {
      const res = await this.api.createAdminUser(this.adminForm);
      this.feedbackMsg.set(`Created ${res.user.Role} (${res.user.UserId}).`);
      this.adminForm = { name: '', email: '', password: '', role: 'Admin' };
      await this.loadAll();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to create admin');
    }
  }

  async toggleUserStatus(user: AuthUser): Promise<void> {
    const next = user.Status === 'Active' ? 'Inactive' : 'Active';
    try {
      await this.api.setUserStatus(user.UserId, next);
      this.feedbackMsg.set(`User ${user.UserId} set to ${next}.`);
      await this.loadAll();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to update user status');
    }
  }
}
