export class DepartmentService {
  constructor(xmlService, auditService) {
    this.xml = xmlService;
    this.audit = auditService;
    this.filePath = 'Departments/Departments.xml';
  }

  async ensureDefaultDepartments() {
    const exists = await this.xml.exists(this.filePath);
    if (exists) return;

    const defaults = [
      { DepartmentId: 'DEPT001', Code: 'IT', Name: 'Information Technology', Status: 'Active' },
      { DepartmentId: 'DEPT002', Code: 'HR', Name: 'Human Resources', Status: 'Active' },
      { DepartmentId: 'DEPT003', Code: 'FIN', Name: 'Finance & Operations', Status: 'Active' },
      { DepartmentId: 'DEPT004', Code: 'OPS', Name: 'Office Operations', Status: 'Active' },
    ].map((d) => ({
      ...d,
      HeadManagerId: '',
      CreatedAt: new Date().toISOString(),
      UpdatedAt: new Date().toISOString(),
    }));

    await this.xml.writeXmlFile(this.filePath, {
      Departments: {
        UpdatedAt: new Date().toISOString(),
        Department: defaults,
      },
    });
  }

  async listDepartments() {
    const doc = await this.xml.readXmlFile(this.filePath, {
      defaultValue: { Departments: { Department: [] } },
    });
    return this.xml.ensureArray(doc?.Departments?.Department);
  }

  async createDepartment({ code, name, headManagerId = '' }, actor) {
    const cleanCode = String(code || '').trim().toUpperCase();
    const cleanName = String(name || '').trim();
    if (!cleanCode || !cleanName) {
      throw new Error('Department code and name are required');
    }

    const existing = await this.listDepartments();
    if (existing.some((d) => d.Code.toUpperCase() === cleanCode || d.Name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error(`Department "${cleanCode}" already exists`);
    }

    const departmentId = await this.xml.generateUniqueId('DEPT', 3);
    const now = new Date().toISOString();
    const record = {
      DepartmentId: departmentId,
      Code: cleanCode,
      Name: cleanName,
      HeadManagerId: headManagerId || '',
      Status: 'Active',
      CreatedAt: now,
      UpdatedAt: now,
    };

    await this.xml.updateXmlFile(
      this.filePath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.Departments?.Department);
        list.push(record);
        return {
          Departments: {
            UpdatedAt: now,
            Department: list,
          },
        };
      },
      { defaultValue: { Departments: { Department: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'DEPARTMENT_CREATED',
        targetType: 'Department',
        targetId: departmentId,
        details: `${cleanCode} - ${cleanName}`,
      });
    }

    return record;
  }
}
