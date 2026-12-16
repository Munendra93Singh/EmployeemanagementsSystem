import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createBackendApp } from '../src/app.mjs';

async function startTestServer() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ems-xml-test-'));
  const { server, services, wsHub } = await createBackendApp({
    dbRoot: tempDir,
    jwtSecret: 'test-secret-key',
    seedDemo: true,
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  return {
    tempDir,
    baseUrl,
    wsUrl,
    services,
    async cleanup() {
      wsHub.close();
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tempDir, { recursive: true, force: true });
    },
  };
}

async function login(baseUrl, identifier, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

function connectWs(wsUrl, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    const messages = [];
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString());
      messages.push(parsed);
      if (parsed.type === 'ws.connected') {
        resolve({ ws, messages });
      }
    });
    ws.on('error', reject);
  });
}

test('XmlFileService blocks path traversal, XXE/DOCTYPE, and supports backup recovery', async () => {
  const env = await startTestServer();
  try {
    const { xml } = env.services;

    assert.throws(() => xml.resolveSafePath('../../etc/passwd'), /Path traversal blocked/);
    assert.throws(
      () => xml.validateXmlString('<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><A/>'),
      /DOCTYPE and ENTITY/,
    );

    await xml.writeXmlFile('Employees/TEST01.xml', { Employee: { EmployeeId: 'TEST01', Name: 'Alpha' } });
    await xml.writeXmlFile('Employees/TEST01.xml', { Employee: { EmployeeId: 'TEST01', Name: 'Beta' } });

    // Corrupt primary file and ensure backup recovery works
    const corruptedPath = xml.resolveSafePath('Employees/TEST01.xml');
    await fs.writeFile(corruptedPath, '<Broken><Xml', 'utf8');
    const recovered = await xml.readXmlFile('Employees/TEST01.xml');
    assert.equal(recovered.Employee.Name, 'Alpha');

    // Deletion requires explicit authorization
    await assert.rejects(() => xml.deleteXmlFile('Employees/TEST01.xml', {}), /Explicit authorization/);
    const del = await xml.deleteXmlFile('Employees/TEST01.xml', { authorized: true, reason: 'Test cleanup' });
    assert.equal(del.deleted, true);
  } finally {
    await env.cleanup();
  }
});

test('Automatic XML employee creation, indexing, encryption, and RBAC enforcement', async () => {
  const env = await startTestServer();
  try {
    const adminAuth = await login(env.baseUrl, 'admin@ems.local', 'Admin@123');
    const mgrItAuth = await login(env.baseUrl, 'manager.it@ems.local', 'Manager@123');
    const mgrHrAuth = await login(env.baseUrl, 'manager.hr@ems.local', 'Manager@123');
    const empRahulAuth = await login(env.baseUrl, 'rahul@example.com', 'Employee@123');
    const superAuth = await login(env.baseUrl, 'superadmin@ems.local', 'SuperAdmin@123');

    // Connect WebSockets for Admin, IT Manager, and HR Manager
    const adminWs = await connectWs(env.wsUrl, adminAuth.token);
    const itMgrWs = await connectWs(env.wsUrl, mgrItAuth.token);
    const hrMgrWs = await connectWs(env.wsUrl, mgrHrAuth.token);

    // Admin creates a new IT employee assigned to MGR001
    const createRes = await fetch(`${env.baseUrl}/api/employees`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: 'Aarav Patel',
        email: 'aarav@example.com',
        phone: '9777777777',
        department: 'IT',
        designation: 'Backend Engineer',
        managerId: 'MGR001',
        password: 'Password@123',
      }),
    });
    assert.equal(createRes.status, 201);
    const { employee } = await createRes.json();
    assert.match(employee.EmployeeId, /^EMP\d{3,}$/);
    assert.match(employee.UserId, /^USR\d{3,}$/);

    // Verify individual XML file and EmployeesIndex.xml exist and match
    const empXmlRaw = await fs.readFile(
      path.join(env.tempDir, 'Employees', `${employee.EmployeeId}.xml`),
      'utf8',
    );
    assert.match(empXmlRaw, /<Name>Aarav Patel<\/Name>/);

    const indexRaw = await fs.readFile(
      path.join(env.tempDir, 'Indexes', 'EmployeesIndex.xml'),
      'utf8',
    );
    assert.match(indexRaw, new RegExp(employee.EmployeeId));

    // Verify User XML stores bcrypt hash, never plaintext password
    const userXmlRaw = await fs.readFile(
      path.join(env.tempDir, 'Users', `${employee.UserId}.xml`),
      'utf8',
    );
    assert.ok(!userXmlRaw.includes('Password@123'));
    assert.match(userXmlRaw, /\$2[aby]\$/);

    // Give WebSocket a moment to deliver broadcast events
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(adminWs.messages.some((m) => m.type === 'employee.created' && m.payload.employee.EmployeeId === employee.EmployeeId));
    assert.ok(itMgrWs.messages.some((m) => m.type === 'employee.created' && m.payload.employee.EmployeeId === employee.EmployeeId));
    // HR Manager must NOT receive IT Manager's confidential employee creation event
    assert.ok(!hrMgrWs.messages.some((m) => m.type === 'employee.created' && m.payload.employee.EmployeeId === employee.EmployeeId));

    adminWs.ws.close();
    itMgrWs.ws.close();
    hrMgrWs.ws.close();

    // Manager scoping: IT Manager sees IT employees only, NOT Priya (HR / MGR002)
    const itListRes = await fetch(`${env.baseUrl}/api/employees`, {
      headers: { Authorization: `Bearer ${mgrItAuth.token}` },
    });
    const itList = await itListRes.json();
    assert.ok(itList.items.some((e) => e.EmployeeId === employee.EmployeeId));
    assert.ok(!itList.items.some((e) => e.EmployeeId === 'EMP002'));

    // IT Manager attempting direct GET on EMP002 (HR) gets 403 Forbidden
    const forbiddenMgrRes = await fetch(`${env.baseUrl}/api/employees/EMP002`, {
      headers: { Authorization: `Bearer ${mgrItAuth.token}` },
    });
    assert.equal(forbiddenMgrRes.status, 403);

    // Employee attempting to view EMP002 or create employee gets 403 Forbidden
    const empForbiddenView = await fetch(`${env.baseUrl}/api/employees/EMP002`, {
      headers: { Authorization: `Bearer ${empRahulAuth.token}` },
    });
    assert.equal(empForbiddenView.status, 403);

    const empForbiddenCreate = await fetch(`${env.baseUrl}/api/employees`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${empRahulAuth.token}`,
      },
      body: JSON.stringify({ name: 'Hacker', email: 'hack@example.com' }),
    });
    assert.equal(empForbiddenCreate.status, 403);

    // Admin cannot create another Admin (SuperAdmin only)
    const adminCreateAdminRes = await fetch(`${env.baseUrl}/api/users/admins`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ name: 'Sub Admin', email: 'sub@ems.local', password: 'Password@123' }),
    });
    assert.equal(adminCreateAdminRes.status, 403);

    // SuperAdmin CAN create an Admin
    const superCreateAdminRes = await fetch(`${env.baseUrl}/api/users/admins`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ name: 'Second Admin', email: 'admin2@ems.local', password: 'Password@123' }),
    });
    assert.equal(superCreateAdminRes.status, 201);
  } finally {
    await env.cleanup();
  }
});

test('Attendance working hours formula and 1-hour continuous work break reminder', async () => {
  const env = await startTestServer();
  try {
    const rahulAuth = await login(env.baseUrl, 'rahul@example.com', 'Employee@123');
    const today = new Date().toISOString().slice(0, 10);

    // Check in at 09:00Z and check out at 11:00Z (120 mins office time)
    const checkInRes = await fetch(`${env.baseUrl}/api/attendance/EMP001/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rahulAuth.token}`,
      },
      body: JSON.stringify({ timestamp: `${today}T09:00:00.000Z` }),
    });
    assert.equal(checkInRes.status, 201);

    // Evaluate 60-minute continuous work reminder
    const remRes = await fetch(`${env.baseUrl}/api/breaks/EMP001/check-reminder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rahulAuth.token}`,
      },
      body: JSON.stringify({ simulatedContinuousMinutes: 60 }),
    });
    assert.equal(remRes.status, 200);
    const remData = await remRes.json();
    assert.equal(remData.reminderTriggered, true);
    assert.equal(
      remData.alert.Message,
      'Hello Rahul Sharma, you have completed one hour of continuous work. Please take a five-minute break.',
    );

    // Start & complete a break, then check out
    const startBreakRes = await fetch(`${env.baseUrl}/api/breaks/EMP001/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rahulAuth.token}`,
      },
      body: JSON.stringify({ breakType: 'RestBreak' }),
    });
    assert.equal(startBreakRes.status, 201);

    const endBreakRes = await fetch(`${env.baseUrl}/api/breaks/EMP001/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rahulAuth.token}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(endBreakRes.status, 200);
    const { breakRecord } = await endBreakRes.json();
    assert.ok(Number(breakRecord.DurationMinutes) >= 1);

    const checkOutRes = await fetch(`${env.baseUrl}/api/attendance/EMP001/check-out`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rahulAuth.token}`,
      },
      body: JSON.stringify({ timestamp: `${today}T11:00:00.000Z` }),
    });
    assert.equal(checkOutRes.status, 200);
    const { record } = await checkOutRes.json();
    assert.equal(Number(record.TotalOfficeMinutes), 120);
    assert.equal(
      Number(record.ActualWorkingMinutes),
      Number(record.TotalOfficeMinutes) - Number(record.TotalBreakMinutes),
    );
  } finally {
    await env.cleanup();
  }
});
