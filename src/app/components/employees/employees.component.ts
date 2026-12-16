import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { EmsApiService } from '../../services/ems-api.service';
import { WebSocketService } from '../../services/websocket.service';
import { Department, Employee, Manager } from '../../models/ems.models';

@Component({
  selector: 'app-employees',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="flex-between">
      <div>
        <h2>{{ isEmployee() ? 'My Employee Profile' : 'Employee Management Directory' }}</h2>
        <p class="muted">
          @if (isEmployee()) {
            View your personal XML record and update permitted contact details.
          } @else if (isManager()) {
            Viewing employees assigned to Manager {{ auth.currentUser()?.ManagerId }}.
          } @else {
            Create employees with automatic XML generation, indexing, and real-time sync.
          }
        </p>
      </div>

      @if (canManage()) {
        <div class="flex-row">
          <button class="btn btn-secondary btn-sm" (click)="openDepartmentModal()">+ Department</button>
          <button class="btn btn-secondary btn-sm" (click)="openManagerModal()">+ Manager</button>
          <button class="btn btn-primary" (click)="openAddModal()">+ Add Employee</button>
        </div>
      }
    </div>

    @if (feedbackMsg()) {
      <div class="alert-banner alert-success mt-2">{{ feedbackMsg() }}</div>
    }
    @if (errorMsg()) {
      <div class="alert-banner alert-error mt-2">{{ errorMsg() }}</div>
    }

    @if (!isEmployee()) {
      <div class="grid-stats mt-2">
        <div class="stat-card">
          <div class="stat-label">Total</div>
          <div class="stat-value">{{ stats().totalEmployees }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Active</div>
          <div class="stat-value">{{ stats().activeEmployees }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Inactive</div>
          <div class="stat-value">{{ stats().inactiveEmployees }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Managers</div>
          <div class="stat-value">{{ managers().length }}</div>
        </div>
      </div>

      <div class="card mt-2">
        <div class="filter-bar">
          <input
            class="input"
            [(ngModel)]="search"
            (ngModelChange)="onFilterChange()"
            placeholder="Search ID, name, email, designation..."
          />
          <select class="select" [(ngModel)]="departmentFilter" (ngModelChange)="onFilterChange()">
            <option value="">All Departments</option>
            @for (d of departments(); track d.DepartmentId) {
              <option [value]="d.Code">{{ d.Code }} - {{ d.Name }}</option>
            }
          </select>
          @if (canManage()) {
            <select class="select" [(ngModel)]="managerFilter" (ngModelChange)="onFilterChange()">
              <option value="">All Managers</option>
              @for (m of managers(); track m.ManagerId) {
                <option [value]="m.ManagerId">{{ m.Name }} ({{ m.ManagerId }})</option>
              }
            </select>
          }
          <select class="select" [(ngModel)]="statusFilter" (ngModelChange)="onFilterChange()">
            <option value="">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>

        <div class="table-wrap mt-2">
          <table>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Name</th>
                <th>Email</th>
                <th>Department</th>
                <th>Designation</th>
                <th>Manager</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              @for (emp of employees(); track emp.EmployeeId) {
                <tr>
                  <td><strong>{{ emp.EmployeeId }}</strong></td>
                  <td>{{ emp.Name }}</td>
                  <td>{{ emp.Email }}</td>
                  <td><span class="badge badge-info">{{ emp.Department }}</span></td>
                  <td>{{ emp.Designation }}</td>
                  <td>{{ emp.ManagerId || 'Unassigned' }}</td>
                  <td>
                    <span
                      class="badge"
                      [class.badge-success]="emp.Status === 'Active'"
                      [class.badge-danger]="emp.Status !== 'Active'"
                    >
                      {{ emp.Status }}
                    </span>
                  </td>
                  <td>
                    <div class="flex-row">
                      <button class="btn btn-secondary btn-sm" (click)="viewDetails(emp.EmployeeId)">
                        Details
                      </button>
                      @if (canManage()) {
                        <button class="btn btn-secondary btn-sm" (click)="openEditModal(emp)">
                          Edit
                        </button>
                        <button class="btn btn-secondary btn-sm" (click)="openAssignModal(emp)">
                          Manager
                        </button>
                        <button class="btn btn-secondary btn-sm" (click)="openTransferModal(emp)">
                          Transfer
                        </button>
                        @if (emp.Status === 'Active') {
                          <button class="btn btn-danger btn-sm" (click)="deactivate(emp)">
                            Deactivate
                          </button>
                        }
                      }
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="8" class="muted">No matching employees found.</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <div class="flex-between mt-2">
          <span class="muted">
            Page {{ page() }} of {{ totalPages() }} ({{ totalItems() }} total employees)
          </span>
          <div class="flex-row">
            <button
              class="btn btn-secondary btn-sm"
              [disabled]="page() <= 1"
              (click)="goPage(page() - 1)"
            >
              Previous
            </button>
            <button
              class="btn btn-secondary btn-sm"
              [disabled]="page() >= totalPages()"
              (click)="goPage(page() + 1)"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    } @else {
      @if (employees()[0]; as selfEmp) {
        <div class="card mt-2 profile-card">
          <div class="flex-between">
            <div>
              <h3>{{ selfEmp.Name }}</h3>
              <p class="muted">{{ selfEmp.EmployeeId }} • {{ selfEmp.Designation }}</p>
            </div>
            <span class="badge badge-success">{{ selfEmp.Status }}</span>
          </div>

          <div class="form-grid mt-2">
            <div><span class="stat-label">Email</span><p>{{ selfEmp.Email }}</p></div>
            <div><span class="stat-label">Department</span><p>{{ selfEmp.Department }}</p></div>
            <div><span class="stat-label">Manager ID</span><p>{{ selfEmp.ManagerId || 'None' }}</p></div>
            <div><span class="stat-label">Joining Date</span><p>{{ selfEmp.JoiningDate }}</p></div>
          </div>

          <div class="form-field mt-2" style="max-width: 320px;">
            <label for="selfPhone">Phone Number (Editable)</label>
            <div class="flex-row">
              <input id="selfPhone" class="input" [(ngModel)]="selfPhone" />
              <button class="btn btn-primary btn-sm" (click)="saveSelfPhone(selfEmp.EmployeeId)">
                Save
              </button>
            </div>
          </div>
        </div>
      }
    }

    <!-- Add / Edit Employee Modal -->
    @if (showEmployeeModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <h3>{{ editingEmployeeId() ? 'Edit Employee ' + editingEmployeeId() : 'Add New Employee' }}</h3>
          <p class="muted mt-1">
            {{ editingEmployeeId() ? 'Updates employee XML and central EmployeesIndex.xml.' : 'Auto-generates unique EMP & USR IDs and individual XML files.' }}
          </p>

          <form (ngSubmit)="saveEmployeeForm()" class="mt-2">
            <div class="form-grid">
              <div class="form-field">
                <label>Full Name</label>
                <input class="input" name="name" [(ngModel)]="empForm.name" required />
              </div>
              <div class="form-field">
                <label>Email</label>
                <input class="input" name="email" type="email" [(ngModel)]="empForm.email" required />
              </div>
              <div class="form-field">
                <label>Phone</label>
                <input class="input" name="phone" [(ngModel)]="empForm.phone" />
              </div>
              <div class="form-field">
                <label>Department</label>
                <select class="select" name="department" [(ngModel)]="empForm.department">
                  @for (d of departments(); track d.DepartmentId) {
                    <option [value]="d.Code">{{ d.Code }} - {{ d.Name }}</option>
                  }
                </select>
              </div>
              <div class="form-field">
                <label>Designation</label>
                <input class="input" name="designation" [(ngModel)]="empForm.designation" required />
              </div>
              <div class="form-field">
                <label>Assigned Manager</label>
                <select class="select" name="managerId" [(ngModel)]="empForm.managerId">
                  <option value="">Unassigned</option>
                  @for (m of managers(); track m.ManagerId) {
                    <option [value]="m.ManagerId">{{ m.Name }} ({{ m.Department }})</option>
                  }
                </select>
              </div>
              <div class="form-field">
                <label>Joining Date</label>
                <input class="input" type="date" name="joiningDate" [(ngModel)]="empForm.joiningDate" />
              </div>
              @if (!editingEmployeeId()) {
                <div class="form-field">
                  <label>Initial Password</label>
                  <input class="input" type="password" name="password" [(ngModel)]="empForm.password" placeholder="Default: Employee@123" />
                </div>
              }
            </div>

            <div class="flex-row mt-3">
              <button class="btn btn-primary" type="submit">Save Employee</button>
              <button class="btn btn-secondary" type="button" (click)="showEmployeeModal.set(false)">
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Details Modal -->
    @if (selectedEmployee(); as detail) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="flex-between">
            <h3>{{ detail.Name }} ({{ detail.EmployeeId }})</h3>
            <span class="badge badge-info">{{ detail.Status }}</span>
          </div>
          <div class="form-grid mt-2">
            <div><span class="stat-label">User ID</span><p>{{ detail.UserId }}</p></div>
            <div><span class="stat-label">Email</span><p>{{ detail.Email }}</p></div>
            <div><span class="stat-label">Phone</span><p>{{ detail.Phone || '-' }}</p></div>
            <div><span class="stat-label">Department</span><p>{{ detail.Department }}</p></div>
            <div><span class="stat-label">Designation</span><p>{{ detail.Designation }}</p></div>
            <div><span class="stat-label">Manager ID</span><p>{{ detail.ManagerId || 'Unassigned' }}</p></div>
            <div><span class="stat-label">Joining Date</span><p>{{ detail.JoiningDate }}</p></div>
            <div><span class="stat-label">XML Storage</span><p>Employees/{{ detail.EmployeeId }}.xml</p></div>
          </div>
          <div class="mt-3">
            <button class="btn btn-secondary" (click)="selectedEmployee.set(null)">Close</button>
          </div>
        </div>
      </div>
    }

    <!-- Assign Manager / Transfer Modal -->
    @if (actionModalMode()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <h3>
            {{ actionModalMode() === 'assign' ? 'Assign Manager' : 'Transfer Department' }}
            — {{ actionTargetName() }}
          </h3>
          <div class="form-grid mt-2">
            @if (actionModalMode() === 'transfer') {
              <div class="form-field">
                <label>New Department</label>
                <select class="select" [(ngModel)]="actionDepartment">
                  @for (d of departments(); track d.DepartmentId) {
                    <option [value]="d.Code">{{ d.Code }} - {{ d.Name }}</option>
                  }
                </select>
              </div>
            }
            <div class="form-field">
              <label>Manager</label>
              <select class="select" [(ngModel)]="actionManagerId">
                <option value="">Unassigned</option>
                @for (m of managers(); track m.ManagerId) {
                  <option [value]="m.ManagerId">{{ m.Name }} ({{ m.Department }})</option>
                }
              </select>
            </div>
          </div>
          <div class="flex-row mt-3">
            <button class="btn btn-primary" (click)="submitActionModal()">Confirm</button>
            <button class="btn btn-secondary" (click)="actionModalMode.set(null)">Cancel</button>
          </div>
        </div>
      </div>
    }

    <!-- Create Manager Modal -->
    @if (showManagerModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <h3>Create Manager</h3>
          <form (ngSubmit)="saveManager()" class="mt-2">
            <div class="form-grid">
              <div class="form-field">
                <label>Name</label>
                <input class="input" name="mName" [(ngModel)]="mgrForm.name" required />
              </div>
              <div class="form-field">
                <label>Email</label>
                <input class="input" name="mEmail" type="email" [(ngModel)]="mgrForm.email" required />
              </div>
              <div class="form-field">
                <label>Phone</label>
                <input class="input" name="mPhone" [(ngModel)]="mgrForm.phone" />
              </div>
              <div class="form-field">
                <label>Department</label>
                <select class="select" name="mDept" [(ngModel)]="mgrForm.department">
                  @for (d of departments(); track d.DepartmentId) {
                    <option [value]="d.Code">{{ d.Code }}</option>
                  }
                </select>
              </div>
              <div class="form-field">
                <label>Designation</label>
                <input class="input" name="mDesig" [(ngModel)]="mgrForm.designation" />
              </div>
              <div class="form-field">
                <label>Password</label>
                <input class="input" type="password" name="mPass" [(ngModel)]="mgrForm.password" placeholder="Default: Manager@123" />
              </div>
            </div>
            <div class="flex-row mt-3">
              <button class="btn btn-primary" type="submit">Create Manager</button>
              <button class="btn btn-secondary" type="button" (click)="showManagerModal.set(false)">Cancel</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Create Department Modal -->
    @if (showDepartmentModal()) {
      <div class="modal-backdrop">
        <div class="modal-card">
          <h3>Create Department</h3>
          <form (ngSubmit)="saveDepartment()" class="mt-2">
            <div class="form-grid">
              <div class="form-field">
                <label>Code (e.g. QA)</label>
                <input class="input" name="dCode" [(ngModel)]="deptForm.code" required />
              </div>
              <div class="form-field">
                <label>Department Name</label>
                <input class="input" name="dName" [(ngModel)]="deptForm.name" required />
              </div>
            </div>
            <div class="flex-row mt-3">
              <button class="btn btn-primary" type="submit">Create Department</button>
              <button class="btn btn-secondary" type="button" (click)="showDepartmentModal.set(false)">Cancel</button>
            </div>
          </form>
        </div>
      </div>
    }
  `,
  styles: `
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
    .filter-bar {
      display: grid;
      grid-template-columns: 2fr 1fr 1fr 1fr;
      gap: 0.75rem;
    }
    .profile-card {
      max-width: 720px;
    }
    @media (max-width: 780px) {
      .filter-bar {
        grid-template-columns: 1fr;
      }
    }
  `,
})
export class EmployeesComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(EmsApiService);
  private readonly ws = inject(WebSocketService);

  readonly employees = signal<Employee[]>([]);
  readonly managers = signal<Manager[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly stats = signal({
    totalEmployees: 0,
    activeEmployees: 0,
    inactiveEmployees: 0,
    departmentCounts: {} as Record<string, number>,
  });
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly totalItems = signal(0);

  readonly feedbackMsg = signal('');
  readonly errorMsg = signal('');
  readonly selectedEmployee = signal<Employee | null>(null);
  readonly showEmployeeModal = signal(false);
  readonly editingEmployeeId = signal<string | null>(null);

  readonly actionModalMode = signal<'assign' | 'transfer' | null>(null);
  readonly actionEmployeeId = signal('');
  readonly actionTargetName = signal('');
  actionDepartment = 'IT';
  actionManagerId = '';

  readonly showManagerModal = signal(false);
  readonly showDepartmentModal = signal(false);

  search = '';
  departmentFilter = '';
  managerFilter = '';
  statusFilter = '';
  selfPhone = '';

  empForm = {
    name: '',
    email: '',
    phone: '',
    department: 'IT',
    designation: 'Software Developer',
    managerId: '',
    joiningDate: new Date().toISOString().slice(0, 10),
    password: '',
  };

  mgrForm = {
    name: '',
    email: '',
    phone: '',
    department: 'IT',
    designation: 'Team Manager',
    password: '',
  };

  deptForm = {
    code: '',
    name: '',
  };

  readonly isEmployee = computed(() => this.auth.role() === 'Employee');
  readonly isManager = computed(() => this.auth.role() === 'Manager');
  readonly canManage = computed(() => this.auth.hasRole('SuperAdmin', 'Admin'));

  private wsSub?: Subscription;

  ngOnInit(): void {
    void this.loadAll();
    this.wsSub = this.ws.events$.subscribe((ev) => {
      if (ev.type.startsWith('employee.')) {
        void this.loadEmployees();
      }
    });
  }

  ngOnDestroy(): void {
    this.wsSub?.unsubscribe();
  }

  async loadAll(): Promise<void> {
    await Promise.all([this.loadEmployees(), this.loadReferenceData()]);
  }

  async loadReferenceData(): Promise<void> {
    try {
      const deptRes = await this.api.listDepartments();
      this.departments.set(deptRes.departments);
      if (!this.isEmployee()) {
        const mgrRes = await this.api.listManagers();
        this.managers.set(mgrRes.managers);
      }
    } catch {
      // Ignore if scoped
    }
  }

  async loadEmployees(): Promise<void> {
    this.errorMsg.set('');
    try {
      const res = await this.api.listEmployees({
        search: this.search,
        department: this.departmentFilter,
        managerId: this.managerFilter,
        status: this.statusFilter,
        page: this.page(),
        pageSize: 10,
      });
      this.employees.set(res.items);
      this.stats.set(res.stats);
      this.totalPages.set(res.pagination.totalPages);
      this.totalItems.set(res.pagination.total);
      if (this.isEmployee() && res.items[0]) {
        this.selfPhone = res.items[0].Phone || '';
      }
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to load employees');
    }
  }

  onFilterChange(): void {
    this.page.set(1);
    void this.loadEmployees();
  }

  goPage(nextPage: number): void {
    this.page.set(nextPage);
    void this.loadEmployees();
  }

  async viewDetails(employeeId: string): Promise<void> {
    try {
      const res = await this.api.getEmployee(employeeId);
      this.selectedEmployee.set(res.employee);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Unable to load details');
    }
  }

  openAddModal(): void {
    this.editingEmployeeId.set(null);
    this.empForm = {
      name: '',
      email: '',
      phone: '',
      department: this.departments()[0]?.Code || 'IT',
      designation: 'Software Developer',
      managerId: this.managers()[0]?.ManagerId || '',
      joiningDate: new Date().toISOString().slice(0, 10),
      password: '',
    };
    this.showEmployeeModal.set(true);
  }

  openEditModal(emp: Employee): void {
    this.editingEmployeeId.set(emp.EmployeeId);
    this.empForm = {
      name: emp.Name,
      email: emp.Email,
      phone: emp.Phone || '',
      department: emp.Department,
      designation: emp.Designation,
      managerId: emp.ManagerId || '',
      joiningDate: emp.JoiningDate,
      password: '',
    };
    this.showEmployeeModal.set(true);
  }

  async saveEmployeeForm(): Promise<void> {
    this.errorMsg.set('');
    this.feedbackMsg.set('');
    try {
      const editId = this.editingEmployeeId();
      if (editId) {
        await this.api.updateEmployee(editId, {
          name: this.empForm.name,
          email: this.empForm.email,
          phone: this.empForm.phone,
          department: this.empForm.department,
          designation: this.empForm.designation,
          managerId: this.empForm.managerId,
          joiningDate: this.empForm.joiningDate,
        } as any);
        this.feedbackMsg.set(`Updated ${editId} XML record.`);
      } else {
        const res = await this.api.createEmployee(this.empForm);
        this.feedbackMsg.set(
          `Created ${res.employee.EmployeeId} (${res.employee.UserId}) and updated EmployeesIndex.xml.`,
        );
      }
      this.showEmployeeModal.set(false);
      await this.loadEmployees();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to save employee');
    }
  }

  openAssignModal(emp: Employee): void {
    this.actionModalMode.set('assign');
    this.actionEmployeeId.set(emp.EmployeeId);
    this.actionTargetName.set(emp.Name);
    this.actionManagerId = emp.ManagerId || '';
  }

  openTransferModal(emp: Employee): void {
    this.actionModalMode.set('transfer');
    this.actionEmployeeId.set(emp.EmployeeId);
    this.actionTargetName.set(emp.Name);
    this.actionDepartment = emp.Department;
    this.actionManagerId = emp.ManagerId || '';
  }

  async submitActionModal(): Promise<void> {
    try {
      const empId = this.actionEmployeeId();
      if (this.actionModalMode() === 'assign') {
        await this.api.assignManager(empId, this.actionManagerId);
        this.feedbackMsg.set(`Assigned manager ${this.actionManagerId} to ${empId}.`);
      } else if (this.actionModalMode() === 'transfer') {
        await this.api.transferDepartment(empId, this.actionDepartment, this.actionManagerId);
        this.feedbackMsg.set(`Transferred ${empId} to ${this.actionDepartment}.`);
      }
      this.actionModalMode.set(null);
      await this.loadEmployees();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Action failed');
    }
  }

  async deactivate(emp: Employee): Promise<void> {
    try {
      await this.api.deactivateEmployee(emp.EmployeeId);
      this.feedbackMsg.set(`Deactivated ${emp.Name} (${emp.EmployeeId}).`);
      await this.loadEmployees();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to deactivate employee');
    }
  }

  async saveSelfPhone(employeeId: string): Promise<void> {
    try {
      await this.api.updateEmployee(employeeId, { phone: this.selfPhone } as any);
      this.feedbackMsg.set('Personal phone number updated.');
      await this.loadEmployees();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Update failed');
    }
  }

  openManagerModal(): void {
    this.mgrForm = {
      name: '',
      email: '',
      phone: '',
      department: this.departments()[0]?.Code || 'IT',
      designation: 'Team Manager',
      password: '',
    };
    this.showManagerModal.set(true);
  }

  async saveManager(): Promise<void> {
    try {
      const res = await this.api.createManager(this.mgrForm);
      this.feedbackMsg.set(`Created Manager ${res.manager.ManagerId}.`);
      this.showManagerModal.set(false);
      await this.loadReferenceData();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to create manager');
    }
  }

  openDepartmentModal(): void {
    this.deptForm = { code: '', name: '' };
    this.showDepartmentModal.set(true);
  }

  async saveDepartment(): Promise<void> {
    try {
      const res = await this.api.createDepartment(this.deptForm);
      this.feedbackMsg.set(`Created Department ${res.department.Code}.`);
      this.showDepartmentModal.set(false);
      await this.loadReferenceData();
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Failed to create department');
    }
  }
}
