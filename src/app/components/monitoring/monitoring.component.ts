import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { EmsApiService } from '../../services/ems-api.service';
import { WebSocketService } from '../../services/websocket.service';
import { AlertRecord, MonitoringOverview } from '../../models/ems.models';

@Component({
  selector: 'app-monitoring',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="flex-between">
      <div>
        <h2>Transparent Live Office Monitoring</h2>
        <p class="muted">
          Modular CCTV, consent-gated webcam indicator, voice commands, and emergency alerts with human verification.
        </p>
      </div>
      <button class="btn btn-secondary btn-sm" (click)="loadOverview()">Refresh</button>
    </div>

    <div class="alert-banner alert-info mt-2">
      <strong>Privacy & Transparency Guarantee:</strong>
      Covert monitoring is disabled. Webcam & face attendance require explicit employee consent, show a visible camera indicator, enforce {{ overview()?.policy?.retentionDays || 30 }}-day retention, and never trigger disciplinary actions automatically.
    </div>

    @if (feedbackMsg()) {
      <div class="alert-banner alert-success mt-2">{{ feedbackMsg() }}</div>
    }
    @if (errorMsg()) {
      <div class="alert-banner alert-error mt-2">{{ errorMsg() }}</div>
    }

    @if (selfEmployeeId(); as empId) {
      <div class="card mt-2">
        <h3>My Monitoring Notice & Consent ({{ empId }})</h3>
        <div class="flex-row mt-2">
          <label class="flex-row">
            <input type="checkbox" [(ngModel)]="webcamConsent" />
            <span>I consent to transparent webcam monitoring (visible camera indicator shown)</span>
          </label>
          <label class="flex-row">
            <input type="checkbox" [(ngModel)]="faceConsent" />
            <span>I consent to encrypted face-recognition attendance</span>
          </label>
          <button class="btn btn-primary btn-sm" (click)="saveConsent(empId)">Save Consent</button>
          <button class="btn btn-secondary btn-sm" (click)="toggleCameraIndicator(empId, true)">
            Start Visible Camera Session
          </button>
          <button class="btn btn-secondary btn-sm" (click)="toggleCameraIndicator(empId, false)">
            Stop Camera Session
          </button>
        </div>
      </div>
    }

    @if (overview(); as data) {
      @if (data.cctvFeeds.length > 0) {
        <div class="grid-stats mt-2">
          @for (cam of data.cctvFeeds; track cam.CameraId) {
            <div class="stat-card">
              <div class="flex-between">
                <span class="stat-label">{{ cam.CameraId }}</span>
                <span class="badge" [class.badge-success]="cam.Status === 'Online'" [class.badge-neutral]="cam.Status !== 'Online'">
                  {{ cam.Status }}
                </span>
              </div>
              <div style="font-weight: 600; margin-top: 0.4rem;">{{ cam.Location }}</div>
              <div class="muted mt-1">Visible CCTV Notice Posted</div>
            </div>
          }
        </div>
      }

      <div class="two-col mt-2">
        <div class="card">
          <h3>Voice Command & Emergency Dispatch</h3>
          <div class="form-field mt-2">
            <label>Voice Command (Modular Hook)</label>
            <div class="flex-row">
              <input class="input" [(ngModel)]="voiceCmd" placeholder="e.g. Check team attendance status" />
              <button class="btn btn-primary btn-sm" (click)="sendVoice()">Log Command</button>
            </div>
          </div>

          <div class="form-grid mt-3" style="border-top: 1px solid var(--border); padding-top: 1rem;">
            <div class="form-field">
              <label>Emergency Location</label>
              <input class="input" [(ngModel)]="emergencyLocation" />
            </div>
            <div class="form-field">
              <label>Emergency Description</label>
              <input class="input" [(ngModel)]="emergencyDesc" placeholder="Medical / Security assistance" />
            </div>
          </div>
          <button class="btn btn-danger btn-sm mt-2" (click)="triggerEmergency()">
            Trigger Emergency Alert (Human Verification)
          </button>
        </div>

        <div class="card">
          <h3>Human Verification Alert Queue</h3>
          <div class="alerts-col mt-2">
            @for (a of alerts(); track a.AlertId) {
              <div class="alert-box">
                <div class="flex-between">
                  <strong>{{ a.Title }}</strong>
                  <span class="badge" [class.badge-danger]="a.Severity === 'Critical'" [class.badge-info]="a.Severity !== 'Critical'">
                    {{ a.Status }}
                  </span>
                </div>
                <p class="muted mt-1">{{ a.Message }}</p>
                @if (a.Status === 'Unread') {
                  <button class="btn btn-secondary btn-sm mt-1" (click)="verifyAlert(a.AlertId)">
                    Human Verify & Acknowledge
                  </button>
                }
              </div>
            } @empty {
              <p class="muted">No active alerts.</p>
            }
          </div>
        </div>
      </div>

      <div class="card mt-2">
        <h3>Live Employee Status & Visible Camera Indicators</h3>
        <div class="table-wrap mt-2">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department</th>
                <th>Presence</th>
                <th>Visible Camera Indicator</th>
                <th>Webcam Consent</th>
                <th>Face Consent</th>
                <th>Activity</th>
              </tr>
            </thead>
            <tbody>
              @for (emp of data.liveEmployees; track emp.EmployeeId) {
                <tr>
                  <td><strong>{{ emp.Name }}</strong> ({{ emp.EmployeeId }})</td>
                  <td>{{ emp.Department }}</td>
                  <td><span class="badge badge-info">{{ emp.PresenceStatus }}</span></td>
                  <td>
                    <span
                      class="badge"
                      [class.badge-danger]="emp.CameraIndicatorActive"
                      [class.badge-neutral]="!emp.CameraIndicatorActive"
                    >
                      {{ emp.CameraIndicatorActive ? 'ON (Visible)' : 'OFF' }}
                    </span>
                  </td>
                  <td>{{ emp.WebcamConsented ? 'Consented' : 'Not Consented' }}</td>
                  <td>{{ emp.FaceAttendanceConsented ? 'Consented' : 'Not Consented' }}</td>
                  <td>{{ emp.CurrentActivity }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    }
  `,
  styles: `
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
    .two-col {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
    }
    .alerts-col {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      max-height: 290px;
      overflow-y: auto;
    }
    .alert-box {
      padding: 0.65rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface-alt);
    }
  `,
})
export class MonitoringComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly api = inject(EmsApiService);
  private readonly ws = inject(WebSocketService);

  readonly overview = signal<MonitoringOverview | null>(null);
  readonly alerts = signal<AlertRecord[]>([]);
  readonly feedbackMsg = signal('');
  readonly errorMsg = signal('');

  webcamConsent = false;
  faceConsent = false;
  voiceCmd = '';
  emergencyLocation = 'Main Office Floor';
  emergencyDesc = '';

  readonly selfEmployeeId = computed(() => this.auth.currentUser()?.EmployeeId || '');

  private wsSub?: Subscription;

  ngOnInit(): void {
    void this.loadOverview();
    this.wsSub = this.ws.events$.subscribe((ev) => {
      if (ev.type === 'alert.created') {
        void this.loadOverview();
      }
    });
  }

  ngOnDestroy(): void {
    this.wsSub?.unsubscribe();
  }

  async loadOverview(): Promise<void> {
    try {
      const [ov, al] = await Promise.all([
        this.api.getMonitoringOverview(),
        this.api.listAlerts(),
      ]);
      this.overview.set(ov);
      this.alerts.set(al.alerts.slice(0, 10));
      const selfRow = ov.liveEmployees.find((e) => e.EmployeeId === this.selfEmployeeId());
      if (selfRow) {
        this.webcamConsent = selfRow.WebcamConsented;
        this.faceConsent = selfRow.FaceAttendanceConsented;
      }
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to load monitoring overview');
    }
  }

  async saveConsent(empId: string): Promise<void> {
    this.errorMsg.set('');
    try {
      await this.api.updateMonitoringConsent(empId, this.webcamConsent, this.faceConsent);
      this.feedbackMsg.set('Consent preferences saved to XML.');
      await this.loadOverview();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to update consent');
    }
  }

  async toggleCameraIndicator(empId: string, active: boolean): Promise<void> {
    this.errorMsg.set('');
    try {
      await this.api.updateLiveStatus(empId, {
        presenceStatus: 'Online',
        cameraIndicatorActive: active,
        currentActivity: active ? 'Visible Webcam Session Active' : 'Standard Workspace',
      });
      this.feedbackMsg.set(active ? 'Visible camera indicator turned ON.' : 'Camera session stopped.');
      await this.loadOverview();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to update live status');
    }
  }

  async sendVoice(): Promise<void> {
    if (!this.voiceCmd.trim()) return;
    try {
      await this.api.recordVoiceCommand(this.voiceCmd);
      this.feedbackMsg.set(`Voice command logged: "${this.voiceCmd}"`);
      this.voiceCmd = '';
      await this.loadOverview();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Voice command failed');
    }
  }

  async triggerEmergency(): Promise<void> {
    try {
      await this.api.triggerEmergencyAlert(
        this.emergencyLocation,
        this.emergencyDesc || 'Emergency assistance requested',
      );
      this.feedbackMsg.set('Emergency alert broadcasted for immediate human verification.');
      this.emergencyDesc = '';
      await this.loadOverview();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to trigger emergency alert');
    }
  }

  async verifyAlert(alertId: string): Promise<void> {
    try {
      await this.api.acknowledgeAlert(alertId, 'Verified by human operator');
      await this.loadOverview();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to verify alert');
    }
  }
}
