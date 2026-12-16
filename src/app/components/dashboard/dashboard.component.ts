import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { EmsApiService } from '../../services/ems-api.service';
import { WebSocketService } from '../../services/websocket.service';
import {
  DailyAttendanceRow,
  DashboardSummary,
  Department,
  Employee,
  Manager,
  MonitoringOverview,
} from '../../models/ems.models';

interface RoleButton {
  label: string;
  email: string;
  password: string;
  bg: string;
}

interface ActiveCallState {
  memberId: string;
  memberName: string;
  department: string;
  mode: 'audio' | 'video';
  micMuted: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  startedAt: number;
  elapsed: string;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="dash-root">
      <!-- Top Welcome + 4 Role Chips -->
      <div class="flex-between top-strip">
        <div class="flex-row">
          <h2 class="welcome-title">
            Welcome back, {{ auth.currentUser()?.Role || 'Super Admin' }}
            @if (!auth.isAuthenticated()) {
              <span class="badge badge-info">Preview Mode</span>
            }
          </h2>
          <span class="muted">
            @if (auth.isAuthenticated()) {
              Live XML sync ({{ lastSyncedAt() }})
            } @else {
              Click a role to enable live XML &amp; WebSocket sync
            }
          </span>
        </div>

        <div class="flex-row">
          @for (rb of roleButtons; track rb.label) {
            <button
              type="button"
              class="role-chip"
              [style.--chip-color]="rb.bg"
              (click)="signInAs(rb)"
              [disabled]="signingIn()"
            >
              <span class="chip-dot"></span>
              {{ rb.label }}
            </button>
          }
          <button type="button" class="btn btn-secondary btn-sm" (click)="showReportsModal.set(true)">
            📊 Reports
          </button>
        </div>
      </div>

      @if (feedbackMsg() || errorMsg()) {
        <div
          class="alert-banner"
          [class.alert-success]="feedbackMsg()"
          [class.alert-error]="errorMsg()"
          style="flex-shrink: 0; padding: 0.28rem 0.65rem;"
        >
          {{ feedbackMsg() || errorMsg() }}
        </div>
      }

      <!-- Zero-Scroll 2-Column Split: LEFT = Top Live Teams (Audio/Video) + Timeline + Profile/Breaks | RIGHT = KPIs + Map/Feed + Employees/Charts -->
      <div class="main-split">
        <!-- LEFT COLUMN: TOP LIVE TEAMS & MONITORING -->
        <div class="left-col">
          <!-- TOP-LEFT: Teams Multi-Screen Audio/Video Live Monitoring -->
          <div class="card bento-card monitoring-top-card">
            <div class="flex-between">
              <div class="flex-row">
                <strong style="font-size: 0.9rem;">Live Teams &amp; Monitoring</strong>
                <span class="badge badge-success">● Live</span>
              </div>
              <div class="flex-row">
                <div class="tab-pills">
                  <button class="tab-btn" [class.active]="monitorFilter() === 'All'" (click)="monitorFilter.set('All')">
                    All ({{ monitorCounts().all }})
                  </button>
                  <button class="tab-btn" [class.active]="monitorFilter() === 'Active'" (click)="monitorFilter.set('Active')">
                    Active ({{ monitorCounts().active }})
                  </button>
                  <button class="tab-btn" [class.active]="monitorFilter() === 'Idle'" (click)="monitorFilter.set('Idle')">
                    Break ({{ monitorCounts().idle }})
                  </button>
                  <button class="tab-btn" [class.active]="monitorFilter() === 'Offline'" (click)="monitorFilter.set('Offline')">
                    Off ({{ monitorCounts().offline }})
                  </button>
                </div>
                <button class="btn btn-primary btn-sm" (click)="startGroupHuddle()">📹 Team Call</button>
              </div>
            </div>

            <div class="multi-screen-grid">
              @for (scr of filteredMonitorScreens(); track scr.id) {
                <div
                  class="screen-card"
                  [class.screen-selected]="focusedEmployee()?.EmployeeId === scr.id"
                  (click)="selectMonitorScreen(scr.id)"
                >
                  <div class="mini-monitor">
                    <div class="mini-win-bar">
                      <i></i><i></i><i></i>
                      <span class="mini-status-tag" [class.tag-idle]="scr.status === 'Idle'" [class.tag-off]="scr.status === 'Offline'">
                        {{ scr.status }}
                      </span>
                    </div>

                    <div class="teams-stage">
                      <span class="teams-avatar">{{ initials(scr.name) }}</span>
                      <div class="teams-bars">
                        <div class="win-line w80"></div>
                        <div class="win-line w55"></div>
                      </div>
                    </div>
                  </div>

                  <div class="screen-meta">
                    <div style="min-width: 0;">
                      <div class="screen-name">{{ scr.name }}</div>
                      <div class="feed-status">
                        <span class="status-dot" [class.dot-green]="scr.status === 'Active'" [class.dot-amber]="scr.status === 'Idle'" [class.dot-red-dot]="scr.status === 'Offline'"></span>
                        {{ scr.dept }} • {{ scr.status }}
                      </div>
                    </div>
                    <div class="call-actions" (click)="$event.stopPropagation()">
                      <button
                        type="button"
                        class="call-btn audio-btn"
                        title="Audio Call {{ scr.name }}"
                        (click)="startCall(scr, 'audio')"
                      >
                        📞
                      </button>
                      <button
                        type="button"
                        class="call-btn video-btn"
                        title="Video Call {{ scr.name }}"
                        (click)="startCall(scr, 'video')"
                      >
                        📹
                      </button>
                    </div>
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- MIDDLE-LEFT: Activity / Screenshot Timeline -->
          <div class="card timeline-card">
            <div class="flex-between">
              <strong style="font-size: 0.82rem;">
                Screenshot Timeline — {{ focusedEmployee()?.Name || 'Rahul Sharma' }}
              </strong>
              <a routerLink="/monitoring" class="link-sm">Full Monitor →</a>
            </div>
            <div class="timeline-strip">
              @for (slot of timelineSlots; track slot.time; let idx = $index) {
                <div class="thumb-item" [class.thumb-active]="idx === 1">
                  <div class="thumb-box">
                    <div class="win-line w80"></div>
                    <div class="win-line w55"></div>
                  </div>
                  <span class="thumb-time">{{ slot.time }}</span>
                </div>
              }
            </div>
          </div>

          <!-- BOTTOM-LEFT: Employee Profile + Break Management -->
          <div class="bot-left-split">
            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.82rem;">Employee Profile</strong>
                <span class="badge badge-success">{{ focusedEmployee()?.Status || 'Active' }}</span>
              </div>
              @if (focusedEmployee(); as prof) {
                <div class="flex-between mt-1">
                  <div class="flex-row">
                    <span class="mini-avatar" style="width: 32px; height: 32px;">{{ initials(prof.Name) }}</span>
                    <div>
                      <div class="feed-name">{{ prof.Name }}</div>
                      <div class="muted">{{ prof.Designation }}</div>
                    </div>
                  </div>
                  <div class="call-actions">
                    <button type="button" class="call-btn audio-btn" (click)="startCallForEmployee(prof, 'audio')">📞</button>
                    <button type="button" class="call-btn video-btn" (click)="startCallForEmployee(prof, 'video')">📹</button>
                  </div>
                </div>
                <div class="prof-rows">
                  <div><span>ID</span><strong>{{ prof.EmployeeId }}</strong></div>
                  <div><span>Dept</span><strong>{{ prof.Department }}</strong></div>
                  <div><span>Manager</span><strong>{{ prof.ManagerId || 'MGR001' }}</strong></div>
                </div>
              }
            </div>

            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.82rem;">Break Management</strong>
                <div class="tab-pills">
                  <button class="tab-btn" [class.active]="breakTab() === 'active'" (click)="breakTab.set('active')">Active</button>
                  <button class="tab-btn" [class.active]="breakTab() === 'history'" (click)="breakTab.set('history')">History</button>
                </div>
              </div>
              <div class="card-scroll-body">
                @for (b of breakPreviewList(); track b.name) {
                  <div class="feed-row">
                    <div>
                      <div class="feed-name">{{ b.name }}</div>
                      <div class="muted">{{ b.type }}</div>
                    </div>
                    <span class="badge badge-info">{{ b.duration }}</span>
                  </div>
                }
              </div>
              <a routerLink="/attendance" class="btn btn-primary btn-sm full-width">+ Add New Break</a>
            </div>
          </div>
        </div>

        <!-- RIGHT COLUMN: KPIs + LIVE OVERVIEW + LIVE FEED + EMPLOYEE LIST + CHARTS -->
        <div class="right-col">
          <!-- 4 KPI Cards -->
          <div class="kpi-grid">
            <div class="kpi-card">
              <div class="kpi-ico bg-blue">👥</div>
              <div>
                <div class="stat-label">Total Employees</div>
                <div class="stat-value">{{ kpiTotalEmployees() }}</div>
                <div class="kpi-sub text-green">+{{ kpiActiveEmployees() }} active</div>
              </div>
            </div>
            <div class="kpi-card">
              <div class="kpi-ico bg-green">🛡</div>
              <div>
                <div class="stat-label">Present Today</div>
                <div class="stat-value">{{ kpiPresentToday() }}</div>
                <div class="kpi-sub">{{ kpiPresentPct() }}% of total</div>
              </div>
            </div>
            <div class="kpi-card">
              <div class="kpi-ico bg-slate">🖥</div>
              <div>
                <div class="stat-label">Active Sessions</div>
                <div class="stat-value">{{ kpiActiveSessions() }}</div>
                <div class="kpi-sub">{{ kpiActivePct() }}% active</div>
              </div>
            </div>
            <div class="kpi-card">
              <div class="kpi-ico bg-purple">📈</div>
              <div>
                <div class="stat-label">Productivity</div>
                <div class="stat-value text-purple">{{ kpiFocusScore() }}%</div>
                <div class="kpi-sub text-green">↑ 5% vs yesterday</div>
              </div>
            </div>
          </div>

          <!-- Middle-Right: Live Overview Map + Live Feed -->
          <div class="mid-right-grid">
            <div class="card bento-card map-card">
              <div class="flex-between">
                <strong style="color: #fff; font-size: 0.86rem;">Live Overview</strong>
                <span class="badge badge-info">Global Office Pulse</span>
              </div>
              <div class="map-wrap">
                <svg viewBox="0 0 600 170" class="map-svg" aria-label="Team Presence Map">
                  <g fill="rgba(56, 189, 248, 0.16)" stroke="rgba(56, 189, 248, 0.35)" stroke-width="0.8">
                    <path d="M55,34 L145,28 L170,66 L132,96 L75,86 Z"/>
                    <path d="M135,102 L175,110 L165,156 L128,150 Z"/>
                    <path d="M250,30 L335,26 L345,68 L255,72 Z"/>
                    <path d="M262,78 L332,78 L342,144 L285,148 L258,108 Z"/>
                    <path d="M350,32 L515,28 L535,90 L420,102 L360,72 Z"/>
                    <path d="M465,116 L538,118 L535,154 L472,152 Z"/>
                  </g>
                  <circle cx="115" cy="58" r="5" fill="#38bdf8"/>
                  <circle cx="290" cy="48" r="5" fill="#10b981"/>
                  <circle cx="430" cy="70" r="6" fill="#38bdf8"/>
                  <circle cx="430" cy="70" r="14" fill="rgba(56,189,248,0.28)"/>
                  <circle cx="458" cy="78" r="4" fill="#f59e0b"/>
                  <circle cx="500" cy="134" r="4" fill="#10b981"/>
                </svg>
                <div class="map-legend">
                  <span><i class="dot-cyan"></i> Active: <strong>{{ kpiPresentToday() }}</strong></span>
                  <span><i class="dot-amber"></i> Break / Idle: <strong>{{ kpiBreakOrIdle() }}</strong></span>
                </div>
              </div>
            </div>

            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.86rem;">Live Feed</strong>
                <a routerLink="/monitoring" class="link-sm">View All →</a>
              </div>
              <div class="card-scroll-body">
                @for (item of liveFeedItems(); track item.id) {
                  <div class="feed-row">
                    <div class="flex-row">
                      <span class="mini-avatar">{{ item.initials }}</span>
                      <div>
                        <div class="feed-name">{{ item.name }}</div>
                        <div class="feed-status">
                          <span class="status-dot" [class.dot-green]="item.status === 'Working'" [class.dot-amber]="item.status !== 'Working'"></span>
                          {{ item.status }}
                        </div>
                      </div>
                    </div>
                    <span class="muted">{{ item.time }}</span>
                  </div>
                }
              </div>
            </div>
          </div>

          <!-- Bottom-Right: Employee List | Attendance Donut | Productivity Trend -->
          <div class="bot-right-grid">
            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.84rem;">Employee List</strong>
                <div class="flex-row">
                  <input class="input" style="width: 105px; padding: 0.18rem 0.45rem;" [(ngModel)]="listSearch" placeholder="Search..." />
                  @if (canManage()) {
                    <button class="btn btn-primary btn-sm" (click)="openQuickAddEmployee()">+ Add</button>
                  } @else {
                    <a routerLink="/employees" class="btn btn-secondary btn-sm">All</a>
                  }
                </div>
              </div>
              <div class="table-wrap" style="flex: 1; min-height: 0; margin-top: 0.35rem;">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>ID</th>
                      <th>Dept</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (emp of filteredEmployeeRows(); track emp.EmployeeId) {
                      <tr style="cursor: pointer;" (click)="selectEmployee(emp)">
                        <td><strong>{{ emp.Name }}</strong></td>
                        <td>{{ emp.EmployeeId }}</td>
                        <td>{{ emp.Department }}</td>
                        <td>
                          <span class="badge" [class.badge-success]="emp.Status === 'Active'" [class.badge-danger]="emp.Status !== 'Active'">
                            {{ emp.Status }}
                          </span>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.84rem;">Attendance</strong>
                <span class="badge badge-neutral">{{ todayLabel }}</span>
              </div>
              <div class="donut-wrap">
                <svg viewBox="0 0 120 120" class="donut-svg">
                  <circle cx="60" cy="60" r="44" fill="none" stroke="#e2e8f0" stroke-width="13"/>
                  <circle cx="60" cy="60" r="44" fill="none" stroke="#10b981" stroke-width="13" stroke-dasharray="196 276" stroke-dashoffset="0"/>
                  <circle cx="60" cy="60" r="44" fill="none" stroke="#f59e0b" stroke-width="13" stroke-dasharray="30 276" stroke-dashoffset="-196"/>
                  <circle cx="60" cy="60" r="44" fill="none" stroke="#ef4444" stroke-width="13" stroke-dasharray="30 276" stroke-dashoffset="-226"/>
                  <circle cx="60" cy="60" r="44" fill="none" stroke="#8b5cf6" stroke-width="13" stroke-dasharray="20 276" stroke-dashoffset="-256"/>
                  <text x="60" y="57" text-anchor="middle" font-size="17" font-weight="700" fill="#0f172a">{{ kpiTotalEmployees() }}</text>
                  <text x="60" y="71" text-anchor="middle" font-size="9" fill="#64748b">Total</text>
                </svg>
                <div class="donut-legend">
                  <div><i class="dot-green"></i> Present <strong>{{ kpiPresentToday() }}</strong></div>
                  <div><i class="dot-red"></i> Absent <strong>{{ kpiAbsentCount() }}</strong></div>
                  <div><i class="dot-amber"></i> Late <strong>{{ kpiLateCount() }}</strong></div>
                  <div><i class="dot-purple"></i> Break <strong>{{ kpiBreakOrIdle() }}</strong></div>
                </div>
              </div>
            </div>

            <div class="card bento-card">
              <div class="flex-between">
                <strong style="font-size: 0.84rem;">Productivity</strong>
                <span class="badge badge-neutral">Weekly</span>
              </div>
              <div class="trend-box">
                <svg viewBox="0 0 300 128" class="trend-svg">
                  <line x1="18" y1="18" x2="286" y2="18" stroke="#e2e8f0" stroke-dasharray="3"/>
                  <line x1="18" y1="52" x2="286" y2="52" stroke="#e2e8f0" stroke-dasharray="3"/>
                  <line x1="18" y1="86" x2="286" y2="86" stroke="#e2e8f0" stroke-dasharray="3"/>
                  <path d="M24,74 L66,60 L110,52 L152,62 L194,38 L238,68 L280,50" fill="none" stroke="#1d63dc" stroke-width="2.6" stroke-linecap="round"/>
                  <circle cx="194" cy="38" r="4" fill="#1d63dc"/>
                  <rect x="175" y="12" width="38" height="18" rx="5" fill="#0f172a"/>
                  <text x="194" y="24" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">{{ kpiFocusScore() }}%</text>
                  <text x="20" y="114" font-size="9" fill="#64748b">Mon</text>
                  <text x="62" y="114" font-size="9" fill="#64748b">Tue</text>
                  <text x="106" y="114" font-size="9" fill="#64748b">Wed</text>
                  <text x="148" y="114" font-size="9" fill="#64748b">Thu</text>
                  <text x="190" y="114" font-size="9" fill="#64748b">Fri</text>
                  <text x="234" y="114" font-size="9" fill="#64748b">Sat</text>
                  <text x="272" y="114" font-size="9" fill="#64748b">Sun</text>
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Teams Audio / Video Call Modal -->
    @if (activeCall(); as call) {
      <div class="modal-backdrop">
        <div class="modal-card call-modal">
          <div class="flex-between">
            <div>
              <span class="badge badge-success">
                {{ call.mode === 'video' ? '📹 Teams Video Call' : '📞 Teams Audio Call' }} • {{ call.elapsed }}
              </span>
              <h3 class="mt-1">{{ call.memberName }}</h3>
              <p class="muted">{{ call.department }} • Transparent Call Indicator Active</p>
            </div>
            <span class="badge" [class.badge-danger]="call.cameraOn" [class.badge-neutral]="!call.cameraOn">
              {{ call.cameraOn ? 'Camera ON (Visible)' : 'Camera OFF' }}
            </span>
          </div>

          <div class="call-stage mt-2">
            <div class="call-avatar-lg">{{ initials(call.memberName) }}</div>
            <div style="color: #fff; font-weight: 600;">{{ call.memberName }}</div>
            <div style="color: #94a3b8; font-size: 0.78rem;">
              {{ call.screenSharing ? 'Screen Sharing Active' : (call.cameraOn ? 'Video Stream Connected' : 'Voice Channel Connected') }}
            </div>
          </div>

          <div class="call-controls mt-2">
            <button type="button" class="btn btn-secondary" (click)="toggleCallMic()">
              {{ call.micMuted ? '🔇 Unmute Mic' : '🎙 Mute Mic' }}
            </button>
            <button type="button" class="btn btn-secondary" (click)="toggleCallCamera()">
              {{ call.cameraOn ? '📷 Turn Camera Off' : '📹 Turn Camera On' }}
            </button>
            <button type="button" class="btn btn-secondary" (click)="toggleScreenShare()">
              {{ call.screenSharing ? '🛑 Stop Share' : '🖥 Share Screen' }}
            </button>
            <button type="button" class="btn btn-danger" (click)="endCall()">
              🔴 End Call
            </button>
          </div>
        </div>
      </div>
    }

    <!-- Quick Add Employee Modal -->
    @if (showAddModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <h3>Add New Employee (Auto XML + Index)</h3>
          <form (ngSubmit)="saveQuickEmployee()" class="mt-2">
            <div class="form-grid">
              <div class="form-field"><label>Full Name</label><input class="input" name="qName" [(ngModel)]="empForm.name" required /></div>
              <div class="form-field"><label>Email</label><input class="input" name="qEmail" type="email" [(ngModel)]="empForm.email" required /></div>
              <div class="form-field">
                <label>Department</label>
                <select class="select" name="qDept" [(ngModel)]="empForm.department">
                  @for (d of departments(); track d.DepartmentId) { <option [value]="d.Code">{{ d.Code }} - {{ d.Name }}</option> }
                </select>
              </div>
              <div class="form-field"><label>Designation</label><input class="input" name="qDesig" [(ngModel)]="empForm.designation" required /></div>
              <div class="form-field">
                <label>Manager</label>
                <select class="select" name="qMgr" [(ngModel)]="empForm.managerId">
                  <option value="">Unassigned</option>
                  @for (m of managers(); track m.ManagerId) { <option [value]="m.ManagerId">{{ m.Name }} ({{ m.Department }})</option> }
                </select>
              </div>
              <div class="form-field"><label>Initial Password</label><input class="input" type="password" name="qPass" [(ngModel)]="empForm.password" placeholder="Default: Employee@123" /></div>
            </div>
            <div class="flex-row mt-2">
              <button class="btn btn-primary" type="submit">Create XML Employee</button>
              <button class="btn btn-secondary" type="button" (click)="showAddModal.set(false)">Cancel</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Reports Modal -->
    @if (showReportsModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="flex-between">
            <h3>Reports &amp; Analytics</h3>
            <button class="btn btn-secondary btn-sm" (click)="showReportsModal.set(false)">Close</button>
          </div>
          <div class="report-list mt-2">
            <a routerLink="/attendance" (click)="showReportsModal.set(false)" class="report-item"><span>📄 Attendance Report</span><span class="badge badge-info">XML</span></a>
            <a routerLink="/attendance" (click)="showReportsModal.set(false)" class="report-item"><span>☕ Break &amp; Working Hours</span><span class="badge badge-success">Live</span></a>
            <a routerLink="/monitoring" (click)="showReportsModal.set(false)" class="report-item"><span>🛡 Monitoring &amp; Alerts</span><span class="badge badge-warning">Verified</span></a>
          </div>
          <button class="btn btn-primary full-width mt-2" (click)="exportCsvReport()">Generate &amp; Download CSV Report</button>
        </div>
      </div>
    }
  `,
  styles: `
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
    .dash-root { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 0.48rem; overflow: hidden; }
    .top-strip { flex-shrink: 0; }
    .welcome-title { font-size: 1.02rem; display: flex; align-items: center; gap: 0.45rem; }
    .role-chip { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.2rem 0.52rem; border-radius: 999px; border: 1px solid var(--border); background: #fff; font-size: 0.67rem; font-weight: 700; cursor: pointer; }
    .chip-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--chip-color); }
    .main-split { flex: 1; min-height: 0; display: grid; grid-template-columns: 1.08fr 1.48fr; gap: 0.6rem; overflow: hidden; }
    .left-col, .right-col { min-height: 0; display: flex; flex-direction: column; gap: 0.52rem; overflow: hidden; }
    .bento-card { min-height: 0; overflow: hidden; display: flex; flex-direction: column; padding: 0.6rem 0.72rem; }
    .monitoring-top-card { flex: 1.35; min-height: 0; }
    .multi-screen-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.45rem; margin-top: 0.4rem; }
    .screen-card { border: 1px solid var(--border); border-radius: 8px; padding: 0.34rem; background: #f8fafc; cursor: pointer; display: flex; flex-direction: column; justify-content: space-between; min-height: 0; }
    .screen-card.screen-selected { border-color: var(--primary); background: #eff6ff; }
    .mini-monitor { flex: 1; min-height: 44px; border-radius: 5px; background: #0f172a; padding: 0.25rem; display: flex; flex-direction: column; gap: 0.2rem; overflow: hidden; }
    .mini-win-bar { display: flex; align-items: center; gap: 2.5px; }
    .mini-win-bar i { width: 4px; height: 4px; border-radius: 50%; background: #475569; }
    .mini-status-tag { margin-left: auto; font-size: 0.55rem; font-weight: 700; padding: 0 4px; border-radius: 3px; background: rgba(16,185,129,0.25); color: #34d399; }
    .mini-status-tag.tag-idle { background: rgba(245,158,11,0.25); color: #fbbf24; }
    .mini-status-tag.tag-off { background: rgba(239,68,68,0.28); color: #fca5a5; }
    .teams-stage { flex: 1; display: flex; align-items: center; gap: 0.35rem; background: rgba(255,255,255,0.06); border-radius: 4px; padding: 0.25rem; }
    .teams-avatar { width: 22px; height: 22px; border-radius: 50%; background: #2563eb; color: #fff; font-size: 0.6rem; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .teams-bars { flex: 1; display: flex; flex-direction: column; gap: 3px; }
    .win-line { height: 4px; border-radius: 2px; background: rgba(148,163,184,0.45); }
    .w80 { width: 80%; } .w55 { width: 55%; }
    .screen-meta { display: flex; align-items: center; justify-content: space-between; gap: 0.2rem; margin-top: 0.24rem; }
    .screen-name { font-size: 0.7rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .call-actions { display: flex; gap: 0.2rem; flex-shrink: 0; }
    .call-btn { width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--border); background: #fff; cursor: pointer; font-size: 0.68rem; display: inline-flex; align-items: center; justify-content: center; }
    .audio-btn:hover { background: #ecfdf5; border-color: #10b981; }
    .video-btn:hover { background: #eff6ff; border-color: #2563eb; }
    .timeline-card { flex-shrink: 0; padding: 0.5rem 0.72rem; }
    .timeline-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.4rem; margin-top: 0.3rem; }
    .thumb-item { display: flex; flex-direction: column; align-items: center; gap: 0.12rem; }
    .thumb-box { width: 100%; height: 28px; border-radius: 5px; border: 1px solid var(--border); background: #f8fafc; padding: 4px; display: flex; flex-direction: column; gap: 3px; }
    .thumb-active .thumb-box { border: 2px solid var(--primary); }
    .thumb-time { font-size: 0.6rem; color: var(--text-muted); }
    .bot-left-split { flex: 0.85; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0.52rem; }
    .prof-rows { display: flex; flex-direction: column; gap: 0.22rem; margin-top: 0.35rem; font-size: 0.71rem; }
    .prof-rows div { display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border); padding-bottom: 0.14rem; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.52rem; flex-shrink: 0; }
    .kpi-card { background: #fff; border: 1px solid var(--border); border-radius: var(--radius); padding: 0.48rem 0.65rem; display: flex; align-items: center; gap: 0.55rem; box-shadow: var(--shadow); }
    .kpi-ico { width: 32px; height: 32px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; flex-shrink: 0; }
    .bg-blue { background: #eff6ff; } .bg-green { background: #ecfdf5; } .bg-slate { background: #f1f5f9; } .bg-purple { background: #f5f3ff; }
    .kpi-sub { font-size: 0.65rem; color: var(--text-muted); }
    .text-green { color: #059669; font-weight: 600; } .text-purple { color: #7c3aed; }
    .mid-right-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 1.25fr 1fr; gap: 0.52rem; }
    .bot-right-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 1.2fr 0.95fr 1fr; gap: 0.52rem; }
    .card-scroll-body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 0.36rem; margin-top: 0.35rem; }
    .map-card { background: #081529; color: #fff; border-color: #13294b; }
    .map-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-between; margin-top: 0.2rem; }
    .map-svg { width: 100%; flex: 1; min-height: 0; }
    .map-legend { display: flex; gap: 0.9rem; font-size: 0.68rem; color: #cbd5e1; }
    .dot-cyan, .dot-amber, .dot-green, .dot-red, .dot-purple { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 0.22rem; }
    .dot-cyan { background: #38bdf8; } .dot-amber { background: #f59e0b; } .dot-green { background: #10b981; } .dot-red { background: #ef4444; } .dot-purple { background: #8b5cf6; }
    .feed-row { display: flex; align-items: center; justify-content: space-between; gap: 0.35rem; }
    .mini-avatar { width: 25px; height: 25px; border-radius: 50%; background: #e0f2fe; color: #0369a1; font-size: 0.62rem; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .feed-name { font-size: 0.74rem; font-weight: 600; }
    .feed-status { font-size: 0.64rem; color: var(--text-muted); display: flex; align-items: center; gap: 0.22rem; }
    .status-dot { width: 6px; height: 6px; border-radius: 50%; background: #94a3b8; }
    .status-dot.dot-green { background: #10b981; } .status-dot.dot-amber { background: #f59e0b; } .status-dot.dot-red-dot { background: #ef4444; }
    .link-sm { font-size: 0.7rem; font-weight: 600; color: var(--primary); text-decoration: none; }
    .donut-wrap { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: space-around; gap: 0.45rem; }
    .donut-svg { width: 92px; height: 92px; }
    .donut-legend { display: flex; flex-direction: column; gap: 0.22rem; font-size: 0.7rem; }
    .trend-box { flex: 1; min-height: 0; display: flex; align-items: center; }
    .trend-svg { width: 100%; height: 100%; max-height: 125px; }
    .tab-pills { display: flex; gap: 0.18rem; background: #f1f5f9; padding: 0.12rem; border-radius: 6px; }
    .tab-btn { border: none; background: transparent; padding: 0.15rem 0.4rem; border-radius: 4px; font-size: 0.64rem; font-weight: 600; cursor: pointer; color: var(--text-muted); }
    .tab-btn.active { background: #fff; color: var(--primary); }
    .call-modal { max-width: 480px; }
    .call-stage { background: #081529; border-radius: 10px; padding: 1.5rem; display: flex; flex-direction: column; align-items: center; gap: 0.5rem; }
    .call-avatar-lg { width: 62px; height: 62px; border-radius: 50%; background: var(--primary); color: #fff; font-size: 1.25rem; font-weight: 700; display: flex; align-items: center; justify-content: center; }
    .call-controls { display: flex; justify-content: center; gap: 0.5rem; flex-wrap: wrap; }
    .report-list { display: flex; flex-direction: column; gap: 0.5rem; }
    .report-item { display: flex; align-items: center; justify-content: space-between; padding: 0.55rem 0.75rem; border: 1px solid var(--border); border-radius: 8px; text-decoration: none; color: var(--text); font-size: 0.82rem; font-weight: 600; }
  `,
})
export class DashboardComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(EmsApiService);
  private readonly ws = inject(WebSocketService);
  private readonly route = inject(ActivatedRoute);

  readonly summary = signal<DashboardSummary | null>(null);
  readonly employees = signal<Employee[]>([]);
  readonly managers = signal<Manager[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly dailyAttendance = signal<DailyAttendanceRow[]>([]);
  readonly monitoring = signal<MonitoringOverview | null>(null);

  readonly lastSyncedAt = signal('');
  readonly signingIn = signal(false);
  readonly feedbackMsg = signal('');
  readonly errorMsg = signal('');

  readonly breakTab = signal<'active' | 'history'>('active');
  readonly monitorFilter = signal<'All' | 'Active' | 'Idle' | 'Offline'>('All');
  readonly showAddModal = signal(false);
  readonly showReportsModal = signal(false);
  readonly focusedEmployee = signal<Employee | null>(null);
  readonly activeCall = signal<ActiveCallState | null>(null);

  listSearch = '';
  readonly todayLabel = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

  readonly timelineSlots = [
    { time: '10:25 AM' },
    { time: '10:30 AM' },
    { time: '10:35 AM' },
    { time: '10:40 AM' },
    { time: '10:45 AM' },
  ];

  empForm = {
    name: '',
    email: '',
    department: 'IT',
    designation: 'Software Developer',
    managerId: '',
    password: '',
  };

  readonly roleButtons: RoleButton[] = [
    { label: 'SUPER ADMIN', email: 'superadmin@ems.local', password: 'SuperAdmin@123', bg: '#8b5cf6' },
    { label: 'ADMIN', email: 'admin@ems.local', password: 'Admin@123', bg: '#2563eb' },
    { label: 'MANAGER', email: 'manager.it@ems.local', password: 'Manager@123', bg: '#10b981' },
    { label: 'EMPLOYEE', email: 'rahul@example.com', password: 'Employee@123', bg: '#f59e0b' },
  ];

  private readonly previewEmployees: Employee[] = [
    { EmployeeId: 'EMP001', UserId: 'USR005', Name: 'Rahul Sharma', Email: 'rahul@example.com', Phone: '9999999999', Department: 'IT', Designation: 'Software Developer', ManagerId: 'MGR001', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Active' },
    { EmployeeId: 'EMP002', UserId: 'USR006', Name: 'Priya Nair', Email: 'priya@example.com', Phone: '9888888888', Department: 'HR', Designation: 'People Partner', ManagerId: 'MGR002', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Active' },
    { EmployeeId: 'EMP003', UserId: 'USR007', Name: 'Amit Sharma', Email: 'amit@example.com', Phone: '9876543210', Department: 'Design', Designation: 'UI/UX Designer', ManagerId: 'MGR001', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Active' },
    { EmployeeId: 'EMP004', UserId: 'USR008', Name: 'Neha Verma', Email: 'neha@example.com', Phone: '9876500001', Department: 'IT', Designation: 'Frontend Dev', ManagerId: 'MGR001', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Active' },
    { EmployeeId: 'EMP005', UserId: 'USR009', Name: 'Rohit Singh', Email: 'rohit@example.com', Phone: '9876500002', Department: 'Marketing', Designation: 'Growth Lead', ManagerId: 'MGR002', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Active' },
    { EmployeeId: 'EMP006', UserId: 'USR010', Name: 'Sneha Reddy', Email: 'sneha@example.com', Phone: '9876500003', Department: 'OPS', Designation: 'Ops Analyst', ManagerId: 'MGR002', Role: 'Employee', JoiningDate: '2026-12-16', Status: 'Inactive' },
  ];

  readonly canManage = computed(() => this.auth.hasRole('SuperAdmin', 'Admin'));
  readonly kpiTotalEmployees = computed(() =>
    this.summary()?.stats.totalEmployees ?? 2,
  );
  readonly kpiActiveEmployees = computed(() =>
    this.summary()?.stats.activeEmployees ?? 2,
  );
  readonly kpiPresentToday = computed(() => {
    const s = this.summary();
    if (s) return s.stats.checkedInToday || s.stats.activeEmployees;
    return 2;
  });
  readonly kpiPresentPct = computed(() =>
    Math.round((this.kpiPresentToday() / (this.kpiTotalEmployees() || 1)) * 100),
  );
  readonly kpiActiveSessions = computed(() => this.kpiPresentToday());
  readonly kpiActivePct = computed(() => this.kpiPresentPct());
  readonly kpiFocusScore = computed(() => (this.kpiPresentToday() > 0 ? 87 : 0));
  readonly kpiLateCount = computed(() =>
    this.dailyAttendance().filter((a) => a.LateArrival).length,
  );
  readonly kpiAbsentCount = computed(() =>
    Math.max(0, this.kpiTotalEmployees() - this.kpiPresentToday()),
  );
  readonly kpiBreakOrIdle = computed(() =>
    this.monitoring()?.liveEmployees.filter((e) => e.PresenceStatus !== 'Online').length ?? 0,
  );

  readonly liveFeedItems = computed(() => {
    const list = this.employees().length ? this.employees() : this.previewEmployees;
    return list.slice(0, 5).map((e, i) => ({
      id: e.EmployeeId,
      name: e.Name,
      initials: this.initials(e.Name),
      status: e.Status === 'Active' ? (i === 1 ? 'In Break' : 'Working') : 'Offline',
      time: `10:3${Math.max(0, 4 - i)} AM`,
    }));
  });

  readonly allMonitorScreens = computed(() => {
    const live = this.monitoring()?.liveEmployees;
    if (live && live.length > 0) {
      return live.slice(0, 6).map((m, idx) => ({
        id: m.EmployeeId,
        name: m.Name,
        dept: m.Department,
        status:
          m.PresenceStatus === 'Offline'
            ? ('Offline' as const)
            : idx === 2
              ? ('Idle' as const)
              : ('Active' as const),
      }));
    }
    return this.previewEmployees.slice(0, 6).map((e, idx) => ({
      id: e.EmployeeId,
      name: e.Name,
      dept: e.Department,
      status:
        e.Status !== 'Active'
          ? ('Offline' as const)
          : idx === 4
            ? ('Idle' as const)
            : ('Active' as const),
    }));
  });

  readonly monitorCounts = computed(() => {
    const list = this.allMonitorScreens();
    return {
      all: list.length,
      active: list.filter((s) => s.status === 'Active').length,
      idle: list.filter((s) => s.status === 'Idle').length,
      offline: list.filter((s) => s.status === 'Offline').length,
    };
  });

  readonly filteredMonitorScreens = computed(() => {
    const f = this.monitorFilter();
    const list = this.allMonitorScreens();
    return f === 'All' ? list : list.filter((s) => s.status === f);
  });

  readonly breakPreviewList = computed(() => {
    const list = this.employees().length ? this.employees() : this.previewEmployees;
    return list.slice(0, 3).map((e, idx) => ({
      name: e.Name,
      type: idx % 2 === 0 ? 'Rest Break' : 'Lunch Break',
      duration: idx % 2 === 0 ? '5 min' : '30 min',
    }));
  });

  readonly filteredEmployeeRows = computed(() => {
    const rows = this.employees().length ? this.employees() : this.previewEmployees;
    const q = this.listSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (e) =>
        e.Name.toLowerCase().includes(q) ||
        e.EmployeeId.toLowerCase().includes(q) ||
        e.Department.toLowerCase().includes(q),
    );
  });

  private wsSub?: Subscription;
  private qpSub?: Subscription;
  private callTimer?: ReturnType<typeof setInterval>;

  constructor() {
    this.focusedEmployee.set(this.previewEmployees[0]);
    effect(() => {
      if (this.auth.isAuthenticated()) {
        void this.loadLiveData();
      } else {
        this.summary.set(null);
        this.employees.set([]);
        this.dailyAttendance.set([]);
        this.monitoring.set(null);
        this.focusedEmployee.set(this.previewEmployees[0]);
      }
    });
  }

  ngOnInit(): void {
    this.wsSub = this.ws.events$.subscribe((ev) => {
      if (ev.type !== 'ws.connected' && this.auth.isAuthenticated()) {
        void this.loadLiveData();
      }
    });
    this.qpSub = this.route.queryParamMap.subscribe((q) => {
      if (q.get('modal') === 'reports') {
        this.showReportsModal.set(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.wsSub?.unsubscribe();
    this.qpSub?.unsubscribe();
    if (this.callTimer) clearInterval(this.callTimer);
  }

  selectEmployee(emp: Employee): void {
    this.focusedEmployee.set(emp);
  }

  selectMonitorScreen(employeeId: string): void {
    const list = this.employees().length ? this.employees() : this.previewEmployees;
    const found = list.find((e) => e.EmployeeId === employeeId);
    if (found) {
      this.focusedEmployee.set(found);
    }
  }

  startCall(member: { id: string; name: string; dept: string }, mode: 'audio' | 'video'): void {
    if (this.callTimer) clearInterval(this.callTimer);
    const startedAt = Date.now();
    this.activeCall.set({
      memberId: member.id,
      memberName: member.name,
      department: member.dept,
      mode,
      micMuted: false,
      cameraOn: mode === 'video',
      screenSharing: false,
      startedAt,
      elapsed: '00:00',
    });
    this.callTimer = setInterval(() => {
      const c = this.activeCall();
      if (!c) return;
      const secs = Math.floor((Date.now() - c.startedAt) / 1000);
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      this.activeCall.set({ ...c, elapsed: `${mm}:${ss}` });
    }, 1000);
  }

  startCallForEmployee(emp: Employee, mode: 'audio' | 'video'): void {
    this.startCall({ id: emp.EmployeeId, name: emp.Name, dept: emp.Department }, mode);
  }

  startGroupHuddle(): void {
    this.startCall(
      { id: 'TEAM', name: 'All Active Team Members', dept: 'Teams Huddle' },
      'video',
    );
  }

  toggleCallMic(): void {
    const c = this.activeCall();
    if (c) this.activeCall.set({ ...c, micMuted: !c.micMuted });
  }

  toggleCallCamera(): void {
    const c = this.activeCall();
    if (c) this.activeCall.set({ ...c, cameraOn: !c.cameraOn });
  }

  toggleScreenShare(): void {
    const c = this.activeCall();
    if (c) this.activeCall.set({ ...c, screenSharing: !c.screenSharing });
  }

  endCall(): void {
    if (this.callTimer) {
      clearInterval(this.callTimer);
      this.callTimer = undefined;
    }
    const c = this.activeCall();
    this.activeCall.set(null);
    if (c) {
      this.feedbackMsg.set(`Ended ${c.mode} call with ${c.memberName} (${c.elapsed}).`);
    }
  }

  async signInAs(rb: RoleButton): Promise<void> {
    this.errorMsg.set('');
    this.signingIn.set(true);
    try {
      await this.auth.login(rb.email, rb.password);
      this.feedbackMsg.set(`Signed in as ${rb.label} — live XML & WebSocket sync active.`);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Could not reach backend server on port 3001.');
    } finally {
      this.signingIn.set(false);
    }
  }

  async loadLiveData(): Promise<void> {
    try {
      const [sum, emp, att, mon] = await Promise.all([
        this.api.getDashboardSummary(),
        this.api.listEmployees({ page: 1, pageSize: 50 }),
        this.api.getDailyAttendance(),
        this.api.getMonitoringOverview(),
      ]);
      this.summary.set(sum);
      this.employees.set(emp.items);
      this.departments.set(sum.departments);
      this.managers.set(sum.managers);
      this.dailyAttendance.set(att.records);
      this.monitoring.set(mon);
      if (emp.items.length > 0) {
        this.focusedEmployee.set(emp.items[0]);
      }
      this.lastSyncedAt.set(new Date().toLocaleTimeString());
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to sync dashboard from XML backend');
    }
  }

  openQuickAddEmployee(): void {
    this.empForm = {
      name: '',
      email: '',
      department: this.departments()[0]?.Code || 'IT',
      designation: 'Software Developer',
      managerId: this.managers()[0]?.ManagerId || '',
      password: '',
    };
    this.showAddModal.set(true);
  }

  async saveQuickEmployee(): Promise<void> {
    this.errorMsg.set('');
    try {
      const res = await this.api.createEmployee(this.empForm);
      this.feedbackMsg.set(`Created ${res.employee.EmployeeId} (${res.employee.UserId}) XML & updated EmployeesIndex.xml.`);
      this.showAddModal.set(false);
      await this.loadLiveData();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to create employee');
    }
  }

  exportCsvReport(): void {
    const rows = this.filteredEmployeeRows();
    const header = 'EmployeeId,Name,Email,Department,Designation,ManagerId,Status';
    const lines = rows.map(
      (r) => `${r.EmployeeId},"${r.Name}",${r.Email},${r.Department},"${r.Designation}",${r.ManagerId},${r.Status}`,
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ems-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  initials(name: string): string {
    return name
      .split(' ')
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
}
