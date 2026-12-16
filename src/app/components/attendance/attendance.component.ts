import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { EmsApiService } from '../../services/ems-api.service';
import { WebSocketService } from '../../services/websocket.service';
import {
  BreakRecord,
  DailyAttendanceRow,
  Employee,
  MonthlyAttendanceResponse,
} from '../../models/ems.models';

@Component({
  selector: 'app-attendance',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="flex-between">
      <div>
        <h2>Attendance & Break Management</h2>
        <p class="muted">
          Formula: <strong>Working Time = Office Time − Break Time</strong>.
          After 1 hour of continuous work, a 5-minute break reminder is generated.
        </p>
      </div>
      <div class="flex-row">
        <input type="date" class="input" style="width: auto;" [(ngModel)]="selectedDate" (ngModelChange)="loadDaily()" />
      </div>
    </div>

    @if (feedbackMsg()) {
      <div class="alert-banner alert-success mt-2">{{ feedbackMsg() }}</div>
    }
    @if (reminderBanner()) {
      <div class="alert-banner alert-info mt-2">{{ reminderBanner() }}</div>
    }
    @if (errorMsg()) {
      <div class="alert-banner alert-error mt-2">{{ errorMsg() }}</div>
    }

    @if (activeEmployeeId(); as empId) {
      <div class="card mt-2">
        <div class="flex-between">
          <div>
            <h3>Quick Actions ({{ empId }})</h3>
            <p class="muted">Check in/out, manage breaks, or submit legitimate attendance corrections.</p>
          </div>
          <div class="flex-row">
            <button class="btn btn-success btn-sm" (click)="checkIn(empId)">Check In</button>
            <button class="btn btn-danger btn-sm" (click)="checkOut(empId)">Check Out</button>
            <button class="btn btn-warning btn-sm" (click)="startBreak(empId)">Start 5m Break</button>
            <button class="btn btn-secondary btn-sm" (click)="completeBreak(empId)">End Break</button>
            <button class="btn btn-primary btn-sm" (click)="testOneHourReminder(empId)">
              Check 1-Hr Work Reminder
            </button>
          </div>
        </div>
      </div>
    }

    <div class="card mt-2">
      <div class="flex-between">
        <h3>Daily Attendance ({{ selectedDate }})</h3>
        @if (employeesList().length > 0) {
          <div class="flex-row">
            <label class="muted">Inspect Monthly:</label>
            <select class="select" style="width: 220px;" [(ngModel)]="inspectEmployeeId" (ngModelChange)="loadMonthly()">
              @for (emp of employeesList(); track emp.EmployeeId) {
                <option [value]="emp.EmployeeId">{{ emp.Name }} ({{ emp.EmployeeId }})</option>
              }
            </select>
          </div>
        }
      </div>

      <div class="table-wrap mt-2">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Dept</th>
              <th>Status</th>
              <th>Check In</th>
              <th>Check Out</th>
              <th>Office (min)</th>
              <th>Break (min)</th>
              <th>Working (min)</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody>
            @for (row of dailyRows(); track row.EmployeeId) {
              <tr>
                <td><strong>{{ row.Name }}</strong> ({{ row.EmployeeId }})</td>
                <td>{{ row.Department }}</td>
                <td>
                  <span
                    class="badge"
                    [class.badge-success]="row.Status === 'CheckedIn'"
                    [class.badge-info]="row.Status === 'CheckedOut'"
                    [class.badge-neutral]="row.Status === 'NotCheckedIn'"
                  >
                    {{ row.Status }}
                  </span>
                </td>
                <td>{{ row.CheckInTime ? row.CheckInTime.slice(11, 19) : '-' }}</td>
                <td>{{ row.CheckOutTime ? row.CheckOutTime.slice(11, 19) : '-' }}</td>
                <td>{{ row.TotalOfficeMinutes }}</td>
                <td>{{ row.TotalBreakMinutes }}</td>
                <td><strong>{{ row.ActualWorkingMinutes }}</strong></td>
                <td>
                  @if (row.LateArrival) {
                    <span class="badge badge-warning">Late</span>
                  }
                  @if (row.EarlyDeparture) {
                    <span class="badge badge-warning">Early Out</span>
                  }
                  @if (row.CorrectionStatus) {
                    <span class="badge badge-info">{{ row.CorrectionStatus }}</span>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="9" class="muted">No attendance records for this date.</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="two-col mt-2">
      @if (monthly(); as m) {
        <div class="card">
          <div class="flex-between">
            <h3>Monthly Attendance ({{ m.employeeId }} • {{ m.month }})</h3>
            <span class="badge badge-info">{{ m.summary.daysPresent }} Days</span>
          </div>
          <div class="grid-stats mt-2">
            <div class="stat-card">
              <div class="stat-label">Office Mins</div>
              <div class="stat-value">{{ m.summary.totalOfficeMinutes }}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Break Mins</div>
              <div class="stat-value">{{ m.summary.totalBreakMinutes }}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Working Mins</div>
              <div class="stat-value">{{ m.summary.actualWorkingMinutes }}</div>
            </div>
          </div>

          <div class="table-wrap mt-2">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Office</th>
                  <th>Break</th>
                  <th>Working</th>
                </tr>
              </thead>
              <tbody>
                @for (rec of m.records; track rec.AttendanceId) {
                  <tr>
                    <td>{{ rec.Date }}</td>
                    <td>{{ rec.Status }}</td>
                    <td>{{ rec.TotalOfficeMinutes }}m</td>
                    <td>{{ rec.TotalBreakMinutes }}m</td>
                    <td><strong>{{ rec.ActualWorkingMinutes }}m</strong></td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted">No monthly records yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      <div class="card">
        <h3>Break History ({{ inspectEmployeeId || '-' }})</h3>
        <div class="table-wrap mt-2">
          <table>
            <thead>
              <tr>
                <th>Break ID</th>
                <th>Type</th>
                <th>Status</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              @for (b of breaks(); track b.BreakId) {
                <tr>
                  <td>{{ b.BreakId }}</td>
                  <td>{{ b.BreakType }}</td>
                  <td>
                    <span class="badge" [class.badge-warning]="b.Status === 'Active'" [class.badge-success]="b.Status === 'Completed'">
                      {{ b.Status }}
                    </span>
                  </td>
                  <td>{{ b.DurationMinutes }} min</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">No breaks recorded this month.</td></tr>
              }
            </tbody>
          </table>
        </div>

        @if (activeEmployeeId(); as empId) {
          <div class="mt-3" style="border-top: 1px solid var(--border); padding-top: 1rem;">
            <h4>Submit Legitimate Attendance Correction</h4>
            <p class="muted">Employees are never penalized solely on keyboard/mouse activity.</p>
            <div class="form-grid mt-1">
              <div class="form-field">
                <label>Date</label>
                <input class="input" type="date" [(ngModel)]="corrDate" />
              </div>
              <div class="form-field">
                <label>Reason / Work Activity Note</label>
                <input class="input" [(ngModel)]="corrReason" placeholder="e.g. Client call / design review" />
              </div>
            </div>
            <button class="btn btn-secondary btn-sm mt-2" (click)="submitCorrection(empId)">
              Submit Correction Request
            </button>
          </div>
        }
      </div>
    </div>
  `,
  styles: `
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
    .two-col {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(330px, 1fr));
      gap: 1rem;
    }
  `,
})
export class AttendanceComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly api = inject(EmsApiService);
  private readonly ws = inject(WebSocketService);

  selectedDate = new Date().toISOString().slice(0, 10);
  corrDate = new Date().toISOString().slice(0, 10);
  corrReason = '';

  readonly dailyRows = signal<DailyAttendanceRow[]>([]);
  readonly employeesList = signal<Employee[]>([]);
  readonly monthly = signal<MonthlyAttendanceResponse | null>(null);
  readonly breaks = signal<BreakRecord[]>([]);
  inspectEmployeeId = '';

  readonly feedbackMsg = signal('');
  readonly reminderBanner = signal('');
  readonly errorMsg = signal('');

  readonly activeEmployeeId = computed(
    () => this.auth.currentUser()?.EmployeeId || this.inspectEmployeeId || '',
  );

  private wsSub?: Subscription;

  ngOnInit(): void {
    void this.initLoad();
    this.wsSub = this.ws.events$.subscribe((ev) => {
      if (
        ev.type.startsWith('attendance.') ||
        ev.type.startsWith('break.') ||
        ev.type === 'alert.created'
      ) {
        void this.loadDaily();
        if (this.inspectEmployeeId) {
          void this.loadMonthly();
        }
      }
    });
  }

  ngOnDestroy(): void {
    this.wsSub?.unsubscribe();
  }

  async initLoad(): Promise<void> {
    try {
      const empRes = await this.api.listEmployees({ page: 1, pageSize: 100 });
      this.employeesList.set(empRes.items);
      this.inspectEmployeeId =
        this.auth.currentUser()?.EmployeeId || empRes.items[0]?.EmployeeId || '';
      await Promise.all([this.loadDaily(), this.loadMonthly()]);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to load attendance');
    }
  }

  async loadDaily(): Promise<void> {
    try {
      const res = await this.api.getDailyAttendance(this.selectedDate);
      this.dailyRows.set(res.records);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to load daily attendance');
    }
  }

  async loadMonthly(): Promise<void> {
    if (!this.inspectEmployeeId) return;
    try {
      const month = this.selectedDate.slice(0, 7);
      const [m, b] = await Promise.all([
        this.api.getMonthlyAttendance(this.inspectEmployeeId, month),
        this.api.listBreaks(this.inspectEmployeeId, month),
      ]);
      this.monthly.set(m);
      this.breaks.set(b.breaks);
    } catch {
      // ignore
    }
  }

  async checkIn(empId: string): Promise<void> {
    this.clearMessages();
    try {
      await this.api.checkIn(empId, 'Started office work session');
      this.feedbackMsg.set(`Checked in ${empId}.`);
      await Promise.all([this.loadDaily(), this.loadMonthly()]);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Check-in failed');
    }
  }

  async checkOut(empId: string): Promise<void> {
    this.clearMessages();
    try {
      const res = await this.api.checkOut(empId, 'Completed work session');
      this.feedbackMsg.set(
        `Checked out ${empId}. Actual Working Time: ${res.record.ActualWorkingMinutes} min.`,
      );
      await Promise.all([this.loadDaily(), this.loadMonthly()]);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Check-out failed');
    }
  }

  async startBreak(empId: string): Promise<void> {
    this.clearMessages();
    try {
      await this.api.startBreak(empId, 'RestBreak', '5-minute wellness break');
      this.feedbackMsg.set(`Break started for ${empId}.`);
      await this.loadMonthly();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to start break');
    }
  }

  async completeBreak(empId: string): Promise<void> {
    this.clearMessages();
    try {
      const res = await this.api.completeBreak(empId);
      this.feedbackMsg.set(
        `Break completed (${res.breakRecord.DurationMinutes} min). Working time recalculated.`,
      );
      await Promise.all([this.loadDaily(), this.loadMonthly()]);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to complete break');
    }
  }

  async testOneHourReminder(empId: string): Promise<void> {
    this.clearMessages();
    try {
      const res = await this.api.checkBreakReminder(empId, 60);
      if (res.reminderTriggered && res.alert) {
        this.reminderBanner.set(res.alert.Message);
      } else {
        this.feedbackMsg.set(`Continuous work: ${res.continuousMinutes} min.`);
      }
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to check break reminder');
    }
  }

  async submitCorrection(empId: string): Promise<void> {
    this.clearMessages();
    try {
      await this.api.submitAttendanceCorrection(empId, {
        date: this.corrDate,
        reason: this.corrReason || 'Legitimate offline/meeting activity',
        workActivityNote: this.corrReason || 'Verified work activity',
      });
      this.feedbackMsg.set('Attendance correction submitted for review.');
      this.corrReason = '';
      await Promise.all([this.loadDaily(), this.loadMonthly()]);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Correction failed');
    }
  }

  private clearMessages(): void {
    this.feedbackMsg.set('');
    this.reminderBanner.set('');
    this.errorMsg.set('');
  }
}
