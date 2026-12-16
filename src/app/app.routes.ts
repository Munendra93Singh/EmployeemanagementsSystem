import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './guards/auth.guard';
import { LoginComponent } from './components/login/login.component';
import { ShellComponent } from './components/shell/shell.component';
import { DashboardComponent } from './components/dashboard/dashboard.component';
import { EmployeesComponent } from './components/employees/employees.component';
import { AttendanceComponent } from './components/attendance/attendance.component';
import { MonitoringComponent } from './components/monitoring/monitoring.component';
import { AdminSettingsComponent } from './components/admin-settings/admin-settings.component';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  {
    path: '',
    component: ShellComponent,
    children: [
      // Onload renders the full EMS Dashboard immediately on /
      { path: 'dashboard', component: DashboardComponent },
      { path: 'employees', component: EmployeesComponent, canActivate: [authGuard] },
      { path: 'attendance', component: AttendanceComponent, canActivate: [authGuard] },
      { path: 'monitoring', component: MonitoringComponent, canActivate: [authGuard] },
      {
        path: 'admin-settings',
        component: AdminSettingsComponent,
        canActivate: [roleGuard('SuperAdmin', 'Admin')],
      },
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
