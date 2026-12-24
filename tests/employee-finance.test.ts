/**
 * Employee finance policy and ledger API tests.
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bipelc-employee-finance-'));
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as any);
};

const {
  initTestDb,
  createApp,
  startServer,
  seedOwnerUser,
  api,
  assertEqualOrThrow,
  assertOrThrow,
  closeDatabase,
  now,
} = require('./helpers/test-setup');
const { employeeFinanceRoutes } = require('../main/routes/employee-finance');

async function run() {
  console.log('Testing Employee Finance APIs...');
  const db = initTestDb();
  const { authHeader } = seedOwnerUser(db);
  const employeeId = 'employee-finance-test';
  db.prepare(`
    INSERT INTO employees (id, employee_number, first_name, last_name, employment_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?)
  `).run(employeeId, 'EMP-FIN-001', 'Test', 'Employee', now(), now());

  const app = createApp({ '/api/employee-finance': employeeFinanceRoutes });
  const { baseUrl, server } = await startServer(app);
  try {
    const initial = await api(baseUrl, `/api/employee-finance/${employeeId}/finance`, {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(initial.status, 200, 'Finance overview loads');
    assertEqualOrThrow(
      initial.data.policy.staff_orders_enabled,
      0,
      'Staff orders default to disabled',
    );
    assertEqualOrThrow(
      initial.data.policy.outstanding_limit_enabled,
      0,
      'Outstanding cap defaults to disabled',
    );
    assertEqualOrThrow(initial.data.balance, 0, 'New employee has zero balance');

    const saved = await api(baseUrl, `/api/employee-finance/${employeeId}/policy`, {
      method: 'PUT',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staff_orders_enabled: true,
        outstanding_limit_enabled: true,
        outstanding_limit: 250,
        daily_limit_enabled: true,
        daily_limit: 40,
        monthly_limit_enabled: false,
      }),
    });
    assertEqualOrThrow(saved.status, 200, 'Manager can save employee-specific limits');
    assertEqualOrThrow(saved.data.policy.staff_orders_enabled, 1, 'Staff orders enabled');
    assertEqualOrThrow(saved.data.policy.outstanding_limit, 250, 'Outstanding cap saved');
    assertEqualOrThrow(saved.data.policy.daily_limit, 40, 'Daily cap saved');
    assertEqualOrThrow(
      saved.data.policy.monthly_limit_enabled,
      0,
      'Monthly cap independently disabled',
    );

    const rejected = await api(baseUrl, `/api/employee-finance/${employeeId}/policy`, {
      method: 'PUT',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ daily_limit_enabled: true, daily_limit: -1 }),
    });
    assertEqualOrThrow(rejected.status, 400, 'Negative limit is rejected');

    db.prepare(`
      INSERT INTO employee_ledger (
        id, employee_id, entry_type, direction, amount, currency, business_date,
        source_type, source_id, idempotency_key, description, actor_user_id, created_at
      ) VALUES (?, ?, 'staff_order', 'debit', 12.5, 'USD', '2026-12-25',
        'order', 'order-1', 'test-ledger-order-1', 'Staff order', 'owner', ?)
    `).run('ledger-test-1', employeeId, now());

    const ledger = await api(baseUrl, `/api/employee-finance/${employeeId}/ledger`, {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(ledger.status, 200, 'Employee ledger loads');
    assertEqualOrThrow(
      ledger.data.summary.balance,
      12.5,
      'Ledger balance is computed from append-only entries',
    );
    assertOrThrow(ledger.data.entries.length === 1, 'Ledger returns recorded entry');

    let immutableLedger = false;
    try {
      db.prepare("UPDATE employee_ledger SET amount = 99 WHERE id = 'ledger-test-1'").run();
    } catch (error) {
      immutableLedger = String((error as Error)?.message || error).includes('append-only');
    }
    assertOrThrow(immutableLedger, 'Ledger rejects mutation of posted entries');

    db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('currency', 'USD', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    ).run(now());
    const contract = await api(baseUrl, `/api/employee-finance/${employeeId}/contracts`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        salary_basis: 'monthly',
        base_salary: 100,
        pay_frequency: 'monthly',
        starts_on: '2026-12-01',
        allowances: [{ name: 'Meal', amount: 10 }],
      }),
    });
    assertEqualOrThrow(contract.status, 201, 'Manager can create a versioned employee contract');
    const contractId = contract.data.contract.id;

    const period = await api(baseUrl, '/api/employee-finance/payroll', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        period_name: 'December 2026',
        starts_on: '2026-12-01',
        ends_on: '2026-12-31',
      }),
    });
    assertEqualOrThrow(period.status, 201, 'Manager can create a payroll period');
    const periodId = period.data.period.id;

    const line = await api(
      baseUrl,
      `/api/employee-finance/payroll/${periodId}/lines/${employeeId}`,
      {
        method: 'PUT',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contract_id: contractId,
          gross_salary: 100,
          allowances: 10,
          bonuses: 0,
          overtime: 0,
          other_deductions: 5,
        }),
      },
    );
    assertEqualOrThrow(line.status, 200, 'Payroll line can be prepared from an employee contract');
    const review = await api(baseUrl, `/api/employee-finance/payroll/${periodId}/review`, {
      method: 'POST',
      headers: authHeader,
    });
    assertEqualOrThrow(review.status, 200, 'Draft payroll can enter review');
    const approval = await api(baseUrl, `/api/employee-finance/payroll/${periodId}/approve`, {
      method: 'POST',
      headers: authHeader,
    });
    assertEqualOrThrow(approval.status, 200, 'Privileged manager can approve payroll');
    assertEqualOrThrow(
      approval.data.period.total_net,
      92.5,
      'Approved payroll deducts employee ledger balance from net pay',
    );
    const paid = await api(baseUrl, `/api/employee-finance/payroll/${periodId}/pay`, {
      method: 'POST',
      headers: authHeader,
    });
    assertEqualOrThrow(paid.status, 200, 'Approved payroll can be paid once');
    assertEqualOrThrow(paid.data.period.status, 'paid', 'Payroll period is closed as paid');
    const settledLedger = await api(baseUrl, `/api/employee-finance/${employeeId}/ledger`, {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(
      settledLedger.data.summary.balance,
      0,
      'Payroll settlement posts a credit against staff-order debt',
    );

    const lockedLine = await api(
      baseUrl,
      `/api/employee-finance/payroll/${periodId}/lines/${employeeId}`,
      {
        method: 'PUT',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ gross_salary: 1 }),
      },
    );
    assertEqualOrThrow(lockedLine.status, 409, 'Paid payroll lines cannot be changed');

    const missing = await api(baseUrl, '/api/employee-finance/not-found/finance', {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(missing.status, 404, 'Unknown employee is rejected');

    console.log('✓ Employee Finance API tests passed!');
  } finally {
    server.close();
    closeDatabase(db);
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Employee finance test failed:', err);
  process.exit(1);
});
