export type UserRole = 'SuperAdmin' | 'Admin' | 'Manager' | 'Employee';

export interface AuthUser {
  UserId: string;
  Username: string;
  Name: string;
  Email: string;
  Role: UserRole;
  EmployeeId: string;
  ManagerId: string;
  Status: string;
  HasBiometricTemplate?: boolean;
  LastLoginAt?: string;
}

export interface Employee {
  EmployeeId: string;
  UserId: string;
  Name: string;
  Email: string;
  Phone: string;
  Department: string;
  Designation: string;
  ManagerId: string;
  Role: UserRole;
  JoiningDate: string;
  Status: 'Active' | 'Inactive' | string;
  FilePath?: string;
  CreatedAt?: string;
  UpdatedAt?: string;
}

export interface Manager {
  ManagerId: string;
  UserId: string;
  Name: string;
  Email: string;
  Phone: string;
  Department: string;
  Designation: string;
  Status: string;
  TeamCount?: string;
}

export interface Department {
  DepartmentId: string;
  Code: string;
  Name: string;
  HeadManagerId: string;
  Status: string;
}

export interface EmployeeListResponse {
  items: Employee[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  stats: {
    totalEmployees: number;
    activeEmployees: number;
    inactiveEmployees: number;
    departmentCounts: Record<string, number>;
  };
}

export interface DashboardSummary {
  stats: {
    totalEmployees: number;
    activeEmployees: number;
    inactiveEmployees: number;
    departmentCounts: Record<string, number>;
    totalManagers: number;
    unreadAlerts: number;
    checkedInToday: number;
  };
  departments: Department[];
  managers: Manager[];
  recentAlerts: AlertRecord[];
}

export interface AttendanceRecord {
  AttendanceId: string;
  EmployeeId: string;
  Date: string;
  CheckInTime: string;
  CheckOutTime: string;
  TotalOfficeMinutes: string;
  TotalBreakMinutes: string;
  ActualWorkingMinutes: string;
  LateArrival: string;
  EarlyDeparture: string;
  Status: string;
  WorkActivityNote: string;
  CorrectionStatus: string;
  CorrectionReason: string;
}

export interface DailyAttendanceRow {
  EmployeeId: string;
  Name: string;
  Department: string;
  ManagerId: string;
  Date: string;
  CheckInTime: string;
  CheckOutTime: string;
  TotalOfficeMinutes: number;
  TotalBreakMinutes: number;
  ActualWorkingMinutes: number;
  LateArrival: boolean;
  EarlyDeparture: boolean;
  Status: string;
  WorkActivityNote: string;
  CorrectionStatus: string;
}

export interface MonthlyAttendanceResponse {
  employeeId: string;
  month: string;
  records: AttendanceRecord[];
  summary: {
    daysPresent: number;
    totalOfficeMinutes: number;
    totalBreakMinutes: number;
    actualWorkingMinutes: number;
    lateDays: number;
    earlyDepartures: number;
  };
}

export interface BreakRecord {
  BreakId: string;
  EmployeeId: string;
  Date: string;
  BreakType: string;
  StartTime: string;
  EndTime: string;
  DurationMinutes: string;
  Status: 'Active' | 'Completed';
  Notes: string;
}

export interface AlertRecord {
  AlertId: string;
  Type: string;
  Severity: string;
  EmployeeId: string;
  EmployeeName: string;
  ManagerId: string;
  Title: string;
  Message: string;
  Source: string;
  Status: string;
  RequiresHumanVerification: string;
  VerifiedBy: string;
  VerifiedAt: string;
  VerificationNotes: string;
  CreatedAt: string;
}

export interface LiveEmployeeMonitor {
  EmployeeId: string;
  Name: string;
  Department: string;
  ManagerId: string;
  PresenceStatus: string;
  CameraIndicatorActive: boolean;
  MonitoringNoticeShown: boolean;
  WebcamConsented: boolean;
  FaceAttendanceConsented: boolean;
  LastHeartbeatAt: string;
  CurrentActivity: string;
}

export interface MonitoringOverview {
  policy: {
    requireWebcamConsent: boolean;
    showVisibleCameraIndicator: boolean;
    requireFaceRecognitionConsent: boolean;
    retentionDays: number;
    covertMonitoringAllowed: boolean;
  };
  liveEmployees: LiveEmployeeMonitor[];
  cctvFeeds: Array<{
    CameraId: string;
    Location: string;
    Status: string;
    NoticePosted: boolean;
  }>;
  recentEvents: Array<{
    EventId: string;
    Category: string;
    EmployeeId: string;
    Channel: string;
    Summary: string;
    RequiresHumanVerification: string;
    CreatedAt: string;
  }>;
}

export interface AppSettings {
  ShiftStartTime: string;
  ShiftEndTime: string;
  LateGraceMinutes: string;
  ContinuousWorkReminderMinutes: string;
  SuggestedBreakMinutes: string;
  MonitoringRetentionDays: string;
  RequireWebcamConsent: string;
  ShowVisibleCameraIndicator: string;
  RequireFaceRecognitionConsent: string;
  AllowEmployeeAttendanceCorrections: string;
  UpdatedAt: string;
}

export interface AuditLogEntry {
  AuditId: string;
  Timestamp: string;
  ActorUserId: string;
  ActorRole: string;
  Action: string;
  TargetType: string;
  TargetId: string;
  Details: string;
}

export interface WsEvent {
  type: string;
  timestamp: string;
  payload: any;
}
