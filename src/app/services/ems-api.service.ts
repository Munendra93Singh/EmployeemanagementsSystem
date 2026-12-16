import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  AlertRecord,
  AppSettings,
  AttendanceRecord,
  AuditLogEntry,
  AuthUser,
  BreakRecord,
  DailyAttendanceRow,
  DashboardSummary,
  Department,
  Employee,
  EmployeeListResponse,
  Manager,
  MonitoringOverview,
  MonthlyAttendanceResponse,
} from '../models/ems.models';

@Injectable({ providedIn: 'root' })
export class EmsApiService {
  private readonly http = inject(HttpClient);

  getDashboardSummary(): Promise<DashboardSummary> {
    return firstValueFrom(this.http.get<DashboardSummary>('/api/dashboard/summary'));
  }

  listEmployees(filters: {
    search?: string;
    department?: string;
    managerId?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<EmployeeListResponse> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== null && v !== '') {
        params = params.set(k, String(v));
      }
    }
    return firstValueFrom(this.http.get<EmployeeListResponse>('/api/employees', { params }));
  }

  getEmployee(employeeId: string): Promise<{ employee: Employee }> {
    return firstValueFrom(this.http.get<{ employee: Employee }>(`/api/employees/${employeeId}`));
  }

  createEmployee(payload: {
    name: string;
    email: string;
    phone?: string;
    department: string;
    designation: string;
    managerId?: string;
    joiningDate?: string;
    password?: string;
  }): Promise<{ employee: Employee }> {
    return firstValueFrom(this.http.post<{ employee: Employee }>('/api/employees', payload));
  }

  updateEmployee(employeeId: string, payload: Partial<Employee>): Promise<{ employee: Employee }> {
    return firstValueFrom(
      this.http.put<{ employee: Employee }>(`/api/employees/${employeeId}`, payload),
    );
  }

  assignManager(employeeId: string, managerId: string): Promise<{ employee: Employee }> {
    return firstValueFrom(
      this.http.post<{ employee: Employee }>(`/api/employees/${employeeId}/assign-manager`, {
        managerId,
      }),
    );
  }

  transferDepartment(
    employeeId: string,
    department: string,
    managerId?: string,
  ): Promise<{ employee: Employee }> {
    return firstValueFrom(
      this.http.post<{ employee: Employee }>(`/api/employees/${employeeId}/transfer`, {
        department,
        managerId,
      }),
    );
  }

  deactivateEmployee(employeeId: string): Promise<{ employee: Employee }> {
    return firstValueFrom(
      this.http.post<{ employee: Employee }>(`/api/employees/${employeeId}/deactivate`, {}),
    );
  }

  listManagers(): Promise<{ managers: Manager[] }> {
    return firstValueFrom(this.http.get<{ managers: Manager[] }>('/api/managers'));
  }

  createManager(payload: {
    name: string;
    email: string;
    phone?: string;
    department: string;
    designation: string;
    password?: string;
  }): Promise<{ manager: Manager }> {
    return firstValueFrom(this.http.post<{ manager: Manager }>('/api/managers', payload));
  }

  listDepartments(): Promise<{ departments: Department[] }> {
    return firstValueFrom(this.http.get<{ departments: Department[] }>('/api/departments'));
  }

  createDepartment(payload: {
    code: string;
    name: string;
    headManagerId?: string;
  }): Promise<{ department: Department }> {
    return firstValueFrom(
      this.http.post<{ department: Department }>('/api/departments', payload),
    );
  }

  getDailyAttendance(date?: string): Promise<{ date: string; records: DailyAttendanceRow[] }> {
    const params = date ? new HttpParams().set('date', date) : undefined;
    return firstValueFrom(
      this.http.get<{ date: string; records: DailyAttendanceRow[] }>('/api/attendance/daily', {
        params,
      }),
    );
  }

  getMonthlyAttendance(employeeId: string, month?: string): Promise<MonthlyAttendanceResponse> {
    const params = month ? new HttpParams().set('month', month) : undefined;
    return firstValueFrom(
      this.http.get<MonthlyAttendanceResponse>(`/api/attendance/${employeeId}`, { params }),
    );
  }

  checkIn(employeeId: string, activityNote = ''): Promise<{ record: AttendanceRecord }> {
    return firstValueFrom(
      this.http.post<{ record: AttendanceRecord }>(`/api/attendance/${employeeId}/check-in`, {
        activityNote,
      }),
    );
  }

  checkOut(employeeId: string, activityNote = ''): Promise<{ record: AttendanceRecord }> {
    return firstValueFrom(
      this.http.post<{ record: AttendanceRecord }>(`/api/attendance/${employeeId}/check-out`, {
        activityNote,
      }),
    );
  }

  submitAttendanceCorrection(
    employeeId: string,
    payload: {
      date: string;
      checkInTime?: string;
      checkOutTime?: string;
      reason: string;
      workActivityNote?: string;
    },
  ): Promise<{ record: AttendanceRecord }> {
    return firstValueFrom(
      this.http.post<{ record: AttendanceRecord }>(
        `/api/attendance/${employeeId}/correction`,
        payload,
      ),
    );
  }

  listBreaks(employeeId: string, month?: string): Promise<{ breaks: BreakRecord[] }> {
    const params = month ? new HttpParams().set('month', month) : undefined;
    return firstValueFrom(
      this.http.get<{ breaks: BreakRecord[] }>(`/api/breaks/${employeeId}`, { params }),
    );
  }

  startBreak(employeeId: string, breakType = 'RestBreak', notes = ''): Promise<{ breakRecord: BreakRecord }> {
    return firstValueFrom(
      this.http.post<{ breakRecord: BreakRecord }>(`/api/breaks/${employeeId}/start`, {
        breakType,
        notes,
      }),
    );
  }

  completeBreak(employeeId: string): Promise<{ breakRecord: BreakRecord }> {
    return firstValueFrom(
      this.http.post<{ breakRecord: BreakRecord }>(`/api/breaks/${employeeId}/complete`, {}),
    );
  }

  checkBreakReminder(
    employeeId: string,
    simulatedContinuousMinutes?: number,
  ): Promise<{ reminderTriggered: boolean; continuousMinutes: number; alert?: AlertRecord }> {
    return firstValueFrom(
      this.http.post<{ reminderTriggered: boolean; continuousMinutes: number; alert?: AlertRecord }>(
        `/api/breaks/${employeeId}/check-reminder`,
        simulatedContinuousMinutes !== undefined ? { simulatedContinuousMinutes } : {},
      ),
    );
  }

  listAlerts(type = ''): Promise<{ alerts: AlertRecord[] }> {
    const params = type ? new HttpParams().set('type', type) : undefined;
    return firstValueFrom(this.http.get<{ alerts: AlertRecord[] }>('/api/alerts', { params }));
  }

  acknowledgeAlert(alertId: string, notes = ''): Promise<{ alert: AlertRecord }> {
    return firstValueFrom(
      this.http.post<{ alert: AlertRecord }>(`/api/alerts/${alertId}/acknowledge`, { notes }),
    );
  }

  getMonitoringOverview(): Promise<MonitoringOverview> {
    return firstValueFrom(this.http.get<MonitoringOverview>('/api/monitoring/overview'));
  }

  updateMonitoringConsent(
    employeeId: string,
    webcamConsent: boolean,
    faceRecognitionConsent: boolean,
  ): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`/api/monitoring/${employeeId}/consent`, {
        webcamConsent,
        faceRecognitionConsent,
      }),
    );
  }

  updateLiveStatus(
    employeeId: string,
    payload: { presenceStatus: string; cameraIndicatorActive: boolean; currentActivity: string },
  ): Promise<unknown> {
    return firstValueFrom(this.http.post(`/api/monitoring/${employeeId}/status`, payload));
  }

  recordVoiceCommand(commandText: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post('/api/monitoring/voice-command', { commandText }),
    );
  }

  triggerEmergencyAlert(location: string, description: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post('/api/monitoring/emergency', { location, description }),
    );
  }

  listUsers(): Promise<{ users: AuthUser[] }> {
    return firstValueFrom(this.http.get<{ users: AuthUser[] }>('/api/users'));
  }

  createAdminUser(payload: {
    name: string;
    email: string;
    password: string;
    role: 'Admin' | 'SuperAdmin';
  }): Promise<{ user: AuthUser }> {
    return firstValueFrom(this.http.post<{ user: AuthUser }>('/api/users/admins', payload));
  }

  setUserStatus(userId: string, status: 'Active' | 'Inactive'): Promise<{ user: AuthUser }> {
    return firstValueFrom(
      this.http.patch<{ user: AuthUser }>(`/api/users/${userId}/status`, { status }),
    );
  }

  getSettings(): Promise<{ settings: AppSettings }> {
    return firstValueFrom(this.http.get<{ settings: AppSettings }>('/api/settings'));
  }

  updateSettings(patch: Partial<AppSettings>): Promise<{ settings: AppSettings }> {
    return firstValueFrom(this.http.put<{ settings: AppSettings }>('/api/settings', patch));
  }

  getAuditLogs(limit = 50): Promise<{ logs: AuditLogEntry[] }> {
    return firstValueFrom(
      this.http.get<{ logs: AuditLogEntry[] }>('/api/audit-logs', {
        params: new HttpParams().set('limit', String(limit)),
      }),
    );
  }
}
