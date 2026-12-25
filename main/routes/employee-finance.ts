import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getDatabase, now } from '../db';
import { requireAnyPermission, requirePermission } from '../services/authorization';

const router = Router();
const WRITE = requireAnyPermission('staff.operational.manage', 'staff.privileged.manage');
const MAX_MONEY = 9_000_000_000_000;

type EmployeePolicy = {
  enabled: number;
  daily_limit_minor: number | null;
  monthly_limit_minor: number | null;
  debt_limit_minor: number | null;
};

function money(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= MAX_MONEY ? parsed : null;
}

function employeeExists(id: string): boolean {
  return Boolean(
    getDatabase().prepare('SELECT 1 FROM employees WHERE id = ? AND archived_at IS NULL').get(id),
  );
}

function actor(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || '');
}

function fail(res: Response, status: number, error: string) {
  return res.status(status).json({ error });
}

function employeeBalance(employeeId: string): number {
  const row = getDatabase()
    .prepare(`
      SELECT COALESCE(
        SUM(
          CASE
            WHEN entry_type IN ('consumption', 'debit', 'adjustment_debit') THEN amount_minor
            ELSE -amount_minor
          END
        ),
        0
      ) AS total
      FROM employee_ledger
      WHERE employee_id = ?
    `)
    .get(employeeId) as { total: number };
  return Number(row.total) || 0;
}

// Monetary values are integer minor units in the tenant currency.
router.get('/ordering-employees', requirePermission('orders.create'), (_req, res) => {
  const db = getDatabase();
  const employees = db
    .prepare(`
        SELECT e.id, e.first_name, e.last_name, e.display_name, e.employee_number
        FROM employees e
        INNER JOIN employee_finance_policy p ON p.employee_id = e.id
        WHERE e.archived_at IS NULL
          AND e.employment_status = 'active'
          AND p.enabled = 1
        ORDER BY e.last_name, e.first_name
      `)
    .all() as Array<{
    id: string;
    first_name: string;
    last_name: string;
    display_name: string | null;
    employee_number: string;
  }>;
  const prices = db.prepare(`
    SELECT product_id, price_minor, is_free
    FROM employee_product_prices
    WHERE employee_id = ?
    ORDER BY product_id
  `);
  res.json({
    employees: employees.map((employee) => ({
      ...employee,
      product_prices: prices.all(employee.id),
    })),
  });
});

router.get('/:employeeId', requirePermission('staff.view'), (req, res) => {
  const id = String(req.params.employeeId);
  if (!employeeExists(id)) return fail(res, 404, 'Employee not found');

  const db = getDatabase();
  const policy =
    db.prepare('SELECT * FROM employee_finance_policy WHERE employee_id = ?').get(id) || null;
  const prices = db
    .prepare(`
      SELECT employee_id, product_id, price_minor, is_free, updated_at
      FROM employee_product_prices
      WHERE employee_id = ?
      ORDER BY product_id
    `)
    .all(id);
  const ledger = db
    .prepare(`
      SELECT id, entry_type, amount_minor, note, reference, created_by, created_at
      FROM employee_ledger
      WHERE employee_id = ?
      ORDER BY created_at DESC
      LIMIT 100
    `)
    .all(id);
  const payroll = db
    .prepare('SELECT * FROM employee_payroll WHERE employee_id = ? ORDER BY period DESC LIMIT 24')
    .all(id);
  const balance = { balance_minor: employeeBalance(id) };

  res.json({ policy, prices, ledger, payroll, balance });
});

router.put('/:employeeId/policy', WRITE, (req, res) => {
  const id = String(req.params.employeeId);
  if (!employeeExists(id)) return fail(res, 404, 'Employee not found');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const daily = body.daily_limit_minor === null ? null : money(body.daily_limit_minor);
  const monthly = body.monthly_limit_minor === null ? null : money(body.monthly_limit_minor);
  const debt = body.debt_limit_minor === null ? null : money(body.debt_limit_minor);

  if (
    (body.daily_limit_minor != null && daily === null) ||
    (body.monthly_limit_minor != null && monthly === null) ||
    (body.debt_limit_minor != null && debt === null)
  ) {
    return fail(res, 400, 'Limits must be non-negative integer minor units');
  }

  const enabled =
    body.enabled === undefined ? 1 : body.enabled === true ? 1 : body.enabled === false ? 0 : -1;
  if (enabled < 0) return fail(res, 400, 'enabled must be boolean');

  getDatabase()
    .prepare(`
      INSERT INTO employee_finance_policy (
        employee_id, enabled, daily_limit_minor, monthly_limit_minor, debt_limit_minor, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(employee_id) DO UPDATE SET
        enabled = excluded.enabled,
        daily_limit_minor = excluded.daily_limit_minor,
        monthly_limit_minor = excluded.monthly_limit_minor,
        debt_limit_minor = excluded.debt_limit_minor,
        updated_at = excluded.updated_at
    `)
    .run(id, enabled, daily, monthly, debt, now());

  const policy = getDatabase()
    .prepare('SELECT * FROM employee_finance_policy WHERE employee_id = ?')
    .get(id);
  res.json({ policy });
});

router.put('/:employeeId/prices/:productId', WRITE, (req, res) => {
  const employeeId = String(req.params.employeeId);
  const productId = String(req.params.productId);
  if (!employeeExists(employeeId)) return fail(res, 404, 'Employee not found');

  const productExists = getDatabase().prepare('SELECT 1 FROM products WHERE id = ?').get(productId);
  if (!productExists) return fail(res, 404, 'Product not found');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const isFree = body.is_free === true ? 1 : body.is_free === false ? 0 : -1;
  const price = body.price_minor === null ? null : money(body.price_minor);
  if (isFree < 0 || (!isFree && price === null)) {
    return fail(res, 400, 'Provide a valid price_minor or set is_free=true');
  }

  getDatabase()
    .prepare(`
      INSERT INTO employee_product_prices (
        employee_id, product_id, price_minor, is_free, updated_at
      )
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(employee_id, product_id) DO UPDATE SET
        price_minor = excluded.price_minor,
        is_free = excluded.is_free,
        updated_at = excluded.updated_at
    `)
    .run(employeeId, productId, isFree ? 0 : price, isFree, now());

  const savedPrice = getDatabase()
    .prepare('SELECT * FROM employee_product_prices WHERE employee_id = ? AND product_id = ?')
    .get(employeeId, productId);
  res.json({ price: savedPrice });
});

router.delete('/:employeeId/prices/:productId', WRITE, (req, res) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return fail(res, 404, 'Employee not found');

  getDatabase()
    .prepare('DELETE FROM employee_product_prices WHERE employee_id = ? AND product_id = ?')
    .run(employeeId, String(req.params.productId));
  res.json({ success: true });
});

router.post('/:employeeId/ledger', WRITE, (req, res) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return fail(res, 404, 'Employee not found');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const type = body.entry_type;
  if (!['consumption', 'payment', 'adjustment_debit', 'adjustment_credit'].includes(type)) {
    return fail(res, 400, 'Invalid ledger entry_type');
  }

  const amount = money(body.amount_minor);
  if (amount === null || amount === 0) {
    return fail(res, 400, 'amount_minor must be a positive integer');
  }

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
  const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 120) : null;
  if (
    reference?.startsWith('staff-order-cancel:') ||
    reference?.startsWith('staff-order-refund:')
  ) {
    return fail(res, 400, 'This ledger reference is reserved for automatic order reversals');
  }
  const db = getDatabase();
  const id = randomUUID();
  const timestamp = now();

  try {
    db.transaction(() => {
      if (type === 'consumption') {
        const policy = db
          .prepare('SELECT * FROM employee_finance_policy WHERE employee_id = ?')
          .get(employeeId) as EmployeePolicy | undefined;
        if (!policy?.enabled) {
          throw Object.assign(new Error('Staff ordering is disabled for this employee'), {
            statusCode: 409,
          });
        }

        const daily = db
          .prepare(`
            SELECT COALESCE(SUM(amount_minor - COALESCE((
              SELECT SUM(r.amount_minor) FROM employee_ledger r
              WHERE r.employee_id = l.employee_id
                AND r.entry_type = 'payment'
                AND (
                  r.reference = 'staff-order-cancel:' || l.reference
                  OR r.reference LIKE 'staff-order-refund:' || l.reference || ':%'
                )
            ), 0)), 0) AS total
            FROM employee_ledger l
            WHERE l.employee_id = ?
              AND l.entry_type = 'consumption'
              AND substr(l.created_at, 1, 10) = substr(?, 1, 10)
          `)
          .get(employeeId, timestamp) as { total: number };
        const monthly = db
          .prepare(`
            SELECT COALESCE(SUM(amount_minor - COALESCE((
              SELECT SUM(r.amount_minor) FROM employee_ledger r
              WHERE r.employee_id = l.employee_id
                AND r.entry_type = 'payment'
                AND (
                  r.reference = 'staff-order-cancel:' || l.reference
                  OR r.reference LIKE 'staff-order-refund:' || l.reference || ':%'
                )
            ), 0)), 0) AS total
            FROM employee_ledger l
            WHERE l.employee_id = ?
              AND l.entry_type = 'consumption'
              AND substr(l.created_at, 1, 7) = substr(?, 1, 7)
          `)
          .get(employeeId, timestamp) as { total: number };
        const balance = employeeBalance(employeeId);

        if (policy.daily_limit_minor !== null && daily.total + amount > policy.daily_limit_minor) {
          throw Object.assign(new Error('Daily staff consumption limit exceeded'), {
            statusCode: 409,
          });
        }
        if (
          policy.monthly_limit_minor !== null &&
          monthly.total + amount > policy.monthly_limit_minor
        ) {
          throw Object.assign(new Error('Monthly staff consumption limit exceeded'), {
            statusCode: 409,
          });
        }
        if (policy.debt_limit_minor !== null && balance + amount > policy.debt_limit_minor) {
          throw Object.assign(new Error('Staff debt limit exceeded'), { statusCode: 409 });
        }
      }

      db.prepare(`
        INSERT INTO employee_ledger (
          id, employee_id, entry_type, amount_minor, note, reference, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, employeeId, type, amount, note || null, reference, actor(req), timestamp);
    })();
  } catch (error) {
    const typed = error as { statusCode?: number; message?: string };
    return fail(
      res,
      typed.statusCode || 500,
      typed.message || 'Could not record employee ledger entry',
    );
  }

  const entry = db.prepare('SELECT * FROM employee_ledger WHERE id = ?').get(id);
  res.status(201).json({ entry });
});

router.post('/:employeeId/payroll', WRITE, (req, res) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return fail(res, 404, 'Employee not found');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const period =
    typeof body.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.period)
      ? body.period
      : null;
  if (!period) return fail(res, 400, 'period must use YYYY-MM format');

  const fields = [
    'base_salary_minor',
    'allowances_minor',
    'overtime_minor',
    'bonus_minor',
    'advance_minor',
    'deductions_minor',
  ] as const;
  const values = fields.map((field) => money(body[field] ?? 0));
  if (values.some((value) => value === null)) {
    return fail(res, 400, 'Payroll amounts must be non-negative integer minor units');
  }

  const [base, allowances, overtime, bonus, advance, deductions] = values as number[];
  const grossAfterRegularDeductions = base + allowances + overtime + bonus - advance - deductions;
  const debtDeduction =
    body.deduct_staff_debt === true
      ? Math.min(Math.max(0, employeeBalance(employeeId)), Math.max(0, grossAfterRegularDeductions))
      : 0;
  const net = grossAfterRegularDeductions - debtDeduction;
  if (!Number.isSafeInteger(net) || net < 0) {
    return fail(res, 400, 'Net salary cannot be negative or exceed safe limits');
  }

  const id = randomUUID();
  const timestamp = now();
  const writeResult = getDatabase()
    .prepare(`
      INSERT INTO employee_payroll (
        id, employee_id, period, base_salary_minor, allowances_minor, overtime_minor, bonus_minor,
        advance_minor, deductions_minor, debt_deduction_minor, net_salary_minor, status,
        created_by, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)
      ON CONFLICT(employee_id, period) DO UPDATE SET
        base_salary_minor = excluded.base_salary_minor,
        allowances_minor = excluded.allowances_minor,
        overtime_minor = excluded.overtime_minor,
        bonus_minor = excluded.bonus_minor,
        advance_minor = excluded.advance_minor,
        deductions_minor = excluded.deductions_minor,
        debt_deduction_minor = excluded.debt_deduction_minor,
        net_salary_minor = excluded.net_salary_minor,
        updated_at = excluded.updated_at
      WHERE employee_payroll.status = 'draft'
    `)
    .run(
      id,
      employeeId,
      period,
      base,
      allowances,
      overtime,
      bonus,
      advance,
      deductions,
      debtDeduction,
      net,
      actor(req),
      timestamp,
      timestamp,
    );

  const payroll = getDatabase()
    .prepare('SELECT * FROM employee_payroll WHERE employee_id = ? AND period = ?')
    .get(employeeId, period) as { status?: string } | undefined;
  if (!writeResult.changes && payroll?.status === 'paid') {
    return fail(res, 409, 'Paid payroll cannot be edited');
  }
  res.status(201).json({ payroll });
});

router.post('/:employeeId/payroll/:period/pay', WRITE, (req, res) => {
  const employeeId = String(req.params.employeeId);
  const period = String(req.params.period);
  const db = getDatabase();
  const payroll = db
    .prepare('SELECT * FROM employee_payroll WHERE employee_id = ? AND period = ?')
    .get(employeeId, period) as
    | {
        id: string;
        status: string;
        net_salary_minor: number;
        debt_deduction_minor: number;
      }
    | undefined;

  if (!payroll) return fail(res, 404, 'Payroll not found');
  if (payroll.status !== 'draft') return fail(res, 409, 'Payroll is already paid');
  try {
    db.transaction(() => {
      // Recheck inside the write transaction: an intervening ledger payment or
      // adjustment must not let payroll deduct more debt than remains.
      if (payroll.debt_deduction_minor > Math.max(0, employeeBalance(employeeId))) {
        throw Object.assign(
          new Error('Employee debt changed after this payroll draft; update the draft first'),
          { statusCode: 409 },
        );
      }
      const paidAt = now();
      const update = db
        .prepare(
          "UPDATE employee_payroll SET status='paid', paid_at=?, updated_at=? WHERE id=? AND status='draft'",
        )
        .run(paidAt, paidAt, payroll.id);
      if (update.changes !== 1) {
        throw Object.assign(new Error('Payroll is already paid'), { statusCode: 409 });
      }
      if (payroll.debt_deduction_minor > 0) {
        db.prepare(
          "INSERT INTO employee_ledger (id, employee_id, entry_type, amount_minor, note, reference, created_by, created_at) VALUES (?, ?, 'payment', ?, ?, ?, ?, ?)",
        ).run(
          randomUUID(),
          employeeId,
          payroll.debt_deduction_minor,
          'Staff debt deducted from payroll ' + period,
          'payroll-debt:' + period,
          actor(req),
          paidAt,
        );
      }
    })();
  } catch (error) {
    const typed = error as { statusCode?: number; message?: string };
    return fail(res, typed.statusCode || 500, typed.message || 'Could not record payroll payment');
  }
  res.json({ payroll: db.prepare('SELECT * FROM employee_payroll WHERE id = ?').get(payroll.id) });
});

export const employeeFinanceRoutes = router;
