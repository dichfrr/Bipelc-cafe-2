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
  seedCategory,
  seedProduct,
} = require('./helpers/test-setup');
const { employeeFinanceRoutes } = require('../main/routes/employee-finance');
const { orderRoutes } = require('../main/routes/orders');

async function run() {
  console.log('Testing Employee Finance APIs...');
  const db = initTestDb();
  const { authHeader } = seedOwnerUser(db);
  const employeeId = 'employee-finance-test';
  db.prepare(`
    INSERT INTO employees (id, employee_number, first_name, last_name, employment_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?)
  `).run(employeeId, 'EMP-FIN-001', 'Test', 'Employee', now(), now());

  const app = createApp({
    '/api/employee-finance': employeeFinanceRoutes,
    '/api/orders': orderRoutes,
  });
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

    seedCategory(db, 'staff-order-category', 'Staff order tests');
    seedProduct(db, 'staff-order-product', 'staff-order-category', 'Staff meal', 100, {
      track_inventory: true,
      stock_quantity: 5,
    });
    const eligibleStaff = await api(baseUrl, '/api/employee-finance/staff-orders/eligible', {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(
      eligibleStaff.status,
      200,
      'Cashier can load eligible staff-order destinations',
    );
    assertEqualOrThrow(
      eligibleStaff.data.employees[0].id,
      employeeId,
      'Eligible list contains only enabled active employees',
    );

    const pricingRule = await api(baseUrl, `/api/employee-finance/${employeeId}/pricing`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product_id: 'staff-order-product',
        pricing_mode: 'fixed',
        pricing_value: 50,
      }),
    });
    assertEqualOrThrow(pricingRule.status, 201, 'Manager can create a fixed staff price');
    const overridePolicy = await api(baseUrl, `/api/employee-finance/${employeeId}/policy`, {
      method: 'PUT',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ allow_manager_override: true }),
    });
    assertEqualOrThrow(overridePolicy.status, 200, 'Manager override policy update succeeds');
    assertEqualOrThrow(
      Number(overridePolicy.data.policy.allow_manager_override),
      1,
      'Manager override policy response is enabled',
    );
    assertEqualOrThrow(
      Number(
        (
          db
            .prepare(
              'SELECT allow_manager_override FROM employee_staff_policies WHERE employee_id = ?',
            )
            .get(employeeId) as any
        ).allow_manager_override,
      ),
      1,
      'Staff-order manager override policy is persisted',
    );

    const refusedStaffOrder = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: authHeader,
      body: {
        type: 'takeaway',
        staff_employee_id: employeeId,
        items: [{ product_id: 'staff-order-product', quantity: 1 }],
      },
    });
    assertEqualOrThrow(
      refusedStaffOrder.status,
      409,
      'Staff-order daily limit is enforced by the order API',
    );
    assertEqualOrThrow(
      refusedStaffOrder.data.code,
      'STAFF_ORDER_LIMIT_REACHED',
      'Staff-order limit refusal has a stable code',
    );
    assertEqualOrThrow(
      (
        db
          .prepare("SELECT stock_quantity FROM products WHERE id = 'staff-order-product'")
          .get() as any
      ).stock_quantity,
      5,
      'A refused staff order does not consume stock',
    );

    const staffOrder = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: authHeader,
      body: {
        type: 'takeaway',
        staff_employee_id: employeeId,
        staff_order_override_reason: 'Approved by owner for staff meal allowance',
        items: [{ product_id: 'staff-order-product', quantity: 1 }],
      },
    });
    assertEqualOrThrow(
      staffOrder.status,
      201,
      'Owner can override a staff-order limit with a reason',
    );
    assertEqualOrThrow(
      staffOrder.data.order.staff_employee_id,
      employeeId,
      'Order records the selected employee',
    );
    assertEqualOrThrow(
      staffOrder.data.order.staff_regular_total,
      100,
      'Order snapshots regular menu value',
    );
    assertEqualOrThrow(
      staffOrder.data.order.staff_discount_total,
      50,
      'Order snapshots staff discount',
    );
    assertEqualOrThrow(
      staffOrder.data.order.staff_payable_total,
      50,
      'Order snapshots employee payable amount',
    );
    assertEqualOrThrow(
      staffOrder.data.order.items[0].unit_price,
      50,
      'Staff price is applied to the order item',
    );
    assertEqualOrThrow(
      (
        db
          .prepare("SELECT stock_quantity FROM products WHERE id = 'staff-order-product'")
          .get() as any
      ).stock_quantity,
      4,
      'A successful staff order consumes stock',
    );
    const staffBalance = await api(baseUrl, `/api/employee-finance/${employeeId}/ledger`, {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(
      staffBalance.data.summary.balance,
      50,
      'Staff order posts a ledger debit, not a cash receipt',
    );

    const appendToStaffOrder = await api(baseUrl, `/api/orders/${staffOrder.data.order.id}/items`, {
      method: 'POST',
      headers: authHeader,
      body: { items: [{ product_id: 'staff-order-product', quantity: 1 }] },
    });
    assertEqualOrThrow(appendToStaffOrder.status, 409, 'Staff order cannot be appended to');
    const discountStaffOrder = await api(
      baseUrl,
      `/api/orders/${staffOrder.data.order.id}/discount`,
      {
        method: 'PATCH',
        headers: authHeader,
        body: { discount_type: 'amount', discount_value: 5, discount_reason: 'test' },
      },
    );
    assertEqualOrThrow(
      discountStaffOrder.status,
      409,
      'Staff order cannot receive a second order-level discount',
    );
    const discountStaffItem = await api(
      baseUrl,
      `/api/orders/${staffOrder.data.order.id}/items/${staffOrder.data.order.items[0].id}/discount`,
      {
        method: 'PATCH',
        headers: authHeader,
        body: { discount_type: 'amount', discount_value: 5 },
      },
    );
    assertEqualOrThrow(
      discountStaffItem.status,
      409,
      'Staff order item discount cannot bypass pricing rules',
    );
    const priceStaffItem = await api(
      baseUrl,
      `/api/orders/${staffOrder.data.order.id}/items/${staffOrder.data.order.items[0].id}/price`,
      {
        method: 'PATCH',
        headers: authHeader,
        body: { price: 40, reason: 'test price override' },
      },
    );
    assertEqualOrThrow(
      priceStaffItem.status,
      409,
      'Manual price override cannot bypass staff pricing rules',
    );

    const cancelledStaffItem = await api(
      baseUrl,
      `/api/orders/${staffOrder.data.order.id}/items/${staffOrder.data.order.items[0].id}/cancel`,
      {
        method: 'PATCH',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: { reason: 'Staff order cancelled in test' },
      },
    );
    assertEqualOrThrow(cancelledStaffItem.status, 200, 'Staff order item can be cancelled');
    const reversedStaffBalance = await api(baseUrl, `/api/employee-finance/${employeeId}/ledger`, {
      method: 'GET',
      headers: authHeader,
    });
    assertEqualOrThrow(
      reversedStaffBalance.data.summary.balance,
      0,
      'Cancellation posts an append-only ledger reversal',
    );
    assertEqualOrThrow(
      (
        db
          .prepare("SELECT stock_quantity FROM products WHERE id = 'staff-order-product'")
          .get() as any
      ).stock_quantity,
      5,
      'Cancelling a staff order restores inventory',
    );
    const restoreStaffItem = await api(
      baseUrl,
      `/api/orders/${staffOrder.data.order.id}/items/${staffOrder.data.order.items[0].id}/restore`,
      { method: 'PATCH', headers: authHeader },
    );
    assertEqualOrThrow(
      restoreStaffItem.status,
      409,
      'A cancelled staff-order item cannot be restored without reapplying staff limits',
    );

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
