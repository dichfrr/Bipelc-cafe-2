import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getDatabase, getSettingValue, now } from '../db';
import { requirePermission, requireAnyPermission } from '../services/authorization';
import { getCurrencyFractionDigits } from '../countries';

const router = Router();
const READ = requirePermission('staff.view');
const WRITE = requireAnyPermission('staff.operational.manage', 'staff.privileged.manage');
const FINANCE_READ = requireAnyPermission('staff.view', 'reports.view');

function actorId(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || '');
}

function employeeExists(id: string): boolean {
  return Boolean(
    getDatabase().prepare('SELECT 1 FROM employees WHERE id = ? AND archived_at IS NULL').get(id),
  );
}

function writeEmployeeFinanceAudit(
  employeeId: string,
  actor: string,
  action: string,
  before: unknown,
  after: unknown,
): void {
  getDatabase()
    .prepare(`
    INSERT INTO employee_audit_log
      (id, employee_id, actor_user_id, action, before_json, after_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
    .run(
      randomUUID(),
      employeeId,
      actor,
      action,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      now(),
    );
}

function positiveOrNull(value: unknown): number | null {
  if (value === null || value === '' || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000)
    throw new Error('invalid_limit');
  return number;
}

router.get(
  '/staff-orders/eligible',
  requirePermission('orders.create'),
  (_req: Request, res: Response) => {
    const employees = getDatabase()
      .prepare(`
    SELECT e.id, e.employee_number, e.first_name, e.last_name, e.display_name
    FROM employees e
    JOIN employee_staff_policies p ON p.employee_id = e.id
    WHERE e.employment_status = 'active'
      AND e.archived_at IS NULL
      AND p.staff_orders_enabled = 1
    ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE
  `)
      .all();
    res.json({ employees });
  },
);

router.get('/:employeeId/finance', READ, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const db = getDatabase();
  const policy = db
    .prepare('SELECT * FROM employee_staff_policies WHERE employee_id = ?')
    .get(employeeId) || {
    employee_id: employeeId,
    staff_orders_enabled: 0,
    outstanding_limit_enabled: 0,
    outstanding_limit: null,
    daily_limit_enabled: 0,
    daily_limit: null,
    monthly_limit_enabled: 0,
    monthly_limit: null,
    allow_manager_override: 0,
  };
  const pricing = db
    .prepare(`
    SELECT p.id, p.employee_id, p.product_id, p.pricing_mode, p.pricing_value,
           p.starts_at, p.ends_at, p.updated_at, products.name AS product_name,
           products.price AS regular_price
    FROM employee_item_pricing p
    JOIN products ON products.id = p.product_id
    WHERE p.employee_id = ?
    ORDER BY products.name COLLATE NOCASE
  `)
    .all(employeeId);
  const balance = db
    .prepare(`
    SELECT COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE -amount END), 0) AS balance
    FROM employee_ledger WHERE employee_id = ?
  `)
    .get(employeeId);
  res.json({ policy, pricing, balance: Number((balance as { balance: number }).balance || 0) });
});

router.put('/:employeeId/policy', WRITE, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const booleanFields = [
    'staff_orders_enabled',
    'outstanding_limit_enabled',
    'daily_limit_enabled',
    'monthly_limit_enabled',
    'allow_manager_override',
  ] as const;
  const numericFields = ['outstanding_limit', 'daily_limit', 'monthly_limit'] as const;
  for (const field of booleanFields) {
    if (body[field] !== undefined && typeof body[field] !== 'boolean')
      return res.status(400).json({ error: field + ' must be a boolean' });
  }
  let amounts: Record<string, number | null> = {};
  try {
    for (const field of numericFields) amounts[field] = positiveOrNull(body[field]);
  } catch {
    return res.status(400).json({ error: 'Limits must be non-negative finite amounts' });
  }
  const db = getDatabase();
  const existing = db
    .prepare('SELECT * FROM employee_staff_policies WHERE employee_id = ?')
    .get(employeeId) as Record<string, unknown> | undefined;
  for (const [enabled, amount] of [
    ['outstanding_limit_enabled', 'outstanding_limit'],
    ['daily_limit_enabled', 'daily_limit'],
    ['monthly_limit_enabled', 'monthly_limit'],
  ]) {
    const isEnabled =
      body[enabled] === undefined ? Boolean(existing?.[enabled]) : body[enabled] === true;
    const nextAmount = body[amount] === undefined ? (existing?.[amount] ?? null) : amounts[amount];
    if (isEnabled && nextAmount === null) {
      return res.status(400).json({ error: amount + ' is required when its limit is enabled' });
    }
  }
  const next = {
    staff_orders_enabled: body.staff_orders_enabled ?? existing?.staff_orders_enabled ?? false,
    outstanding_limit_enabled:
      body.outstanding_limit_enabled ?? existing?.outstanding_limit_enabled ?? false,
    outstanding_limit:
      body.outstanding_limit !== undefined
        ? amounts.outstanding_limit
        : (existing?.outstanding_limit ?? null),
    daily_limit_enabled: body.daily_limit_enabled ?? existing?.daily_limit_enabled ?? false,
    daily_limit:
      body.daily_limit !== undefined ? amounts.daily_limit : (existing?.daily_limit ?? null),
    monthly_limit_enabled: body.monthly_limit_enabled ?? existing?.monthly_limit_enabled ?? false,
    monthly_limit:
      body.monthly_limit !== undefined ? amounts.monthly_limit : (existing?.monthly_limit ?? null),
    allow_manager_override:
      body.allow_manager_override ?? existing?.allow_manager_override ?? false,
  };
  const timestamp = now();
  const before = existing || null;
  db.transaction(() => {
    db.prepare(`
    INSERT INTO employee_staff_policies (
      employee_id, staff_orders_enabled, outstanding_limit_enabled, outstanding_limit,
      daily_limit_enabled, daily_limit, monthly_limit_enabled, monthly_limit,
      allow_manager_override, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id) DO UPDATE SET
      staff_orders_enabled = excluded.staff_orders_enabled,
      outstanding_limit_enabled = excluded.outstanding_limit_enabled,
      outstanding_limit = excluded.outstanding_limit,
      daily_limit_enabled = excluded.daily_limit_enabled,
      daily_limit = excluded.daily_limit,
      monthly_limit_enabled = excluded.monthly_limit_enabled,
      monthly_limit = excluded.monthly_limit,
      allow_manager_override = excluded.allow_manager_override,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(
      employeeId,
      Number(next.staff_orders_enabled),
      Number(next.outstanding_limit_enabled),
      next.outstanding_limit,
      Number(next.daily_limit_enabled),
      next.daily_limit,
      Number(next.monthly_limit_enabled),
      next.monthly_limit,
      Number(next.allow_manager_override),
      actorId(req),
      timestamp,
    );
    const after = db
      .prepare('SELECT * FROM employee_staff_policies WHERE employee_id = ?')
      .get(employeeId);
    writeEmployeeFinanceAudit(employeeId, actorId(req), 'staff_policy_updated', before, after);
  })();
  res.json({
    policy: db
      .prepare('SELECT * FROM employee_staff_policies WHERE employee_id = ?')
      .get(employeeId),
  });
});

router.post('/:employeeId/pricing', WRITE, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const productId = typeof body.product_id === 'string' ? body.product_id.trim() : '';
  const mode = body.pricing_mode;
  const value = Number(body.pricing_value ?? 0);
  if (!productId || !['fixed', 'percentage_discount', 'amount_discount', 'free'].includes(mode)) {
    return res.status(400).json({ error: 'A product and valid pricing mode are required' });
  }
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1_000_000_000 ||
    (mode === 'percentage_discount' && value > 100) ||
    (mode === 'free' && value !== 0)
  ) {
    return res.status(400).json({ error: 'Invalid pricing value' });
  }
  if (!getDatabase().prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) {
    return res.status(404).json({ error: 'Product not found' });
  }
  const timestamp = now();
  const id = randomUUID();
  try {
    getDatabase()
      .prepare(`
      INSERT INTO employee_item_pricing
        (id, employee_id, product_id, pricing_mode, pricing_value, starts_at, ends_at, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      .run(
        id,
        employeeId,
        productId,
        mode,
        value,
        typeof body.starts_at === 'string' && body.starts_at ? body.starts_at : null,
        typeof body.ends_at === 'string' && body.ends_at ? body.ends_at : null,
        actorId(req),
        timestamp,
        timestamp,
      );
  } catch (error) {
    if (String((error as Error).message).includes('UNIQUE constraint')) {
      return res.status(409).json({
        error: 'A pricing rule already exists for this employee and effective start date',
      });
    }
    throw error;
  }
  res.status(201).json({
    pricing: getDatabase().prepare('SELECT * FROM employee_item_pricing WHERE id = ?').get(id),
  });
});

router.delete('/:employeeId/pricing/:pricingId', WRITE, (req: Request, res: Response) => {
  const db = getDatabase();
  const employeeId = String(req.params.employeeId);
  const pricingId = String(req.params.pricingId);
  const before = db
    .prepare('SELECT * FROM employee_item_pricing WHERE id = ? AND employee_id = ?')
    .get(pricingId, employeeId) as Record<string, unknown> | undefined;
  if (!before) return res.status(404).json({ error: 'Pricing rule not found' });
  const timestamp = now();
  db.transaction(() => {
    db.prepare(
      'UPDATE employee_item_pricing SET ends_at = ?, updated_at = ? WHERE id = ? AND employee_id = ?',
    ).run(timestamp, timestamp, pricingId, employeeId);
    const after = db.prepare('SELECT * FROM employee_item_pricing WHERE id = ?').get(pricingId);
    writeEmployeeFinanceAudit(employeeId, actorId(req), 'staff_pricing_ended', before, after);
  })();
  res.status(204).end();
});

router.get('/:employeeId/ledger', FINANCE_READ, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const limit = Math.min(
    250,
    Math.max(1, Number.parseInt(String(req.query.limit || '100'), 10) || 100),
  );
  const rows = getDatabase()
    .prepare(`
    SELECT * FROM employee_ledger WHERE employee_id = ?
    ORDER BY created_at DESC, id DESC LIMIT ?
  `)
    .all(employeeId, limit);
  const summary = getDatabase()
    .prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE 0 END), 0) AS total_debits,
      COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE 0 END), 0) AS total_credits,
      COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE -amount END), 0) AS balance
    FROM employee_ledger WHERE employee_id = ?
  `)
    .get(employeeId);
  res.json({ entries: rows, summary, currency: getSettingValue('currency') || '' });
});

function payrollNumber(value: unknown): number | null {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number >= 0 && number <= 1_000_000_000 ? number : null;
}

function payrollDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function findPayrollPeriod(id: string): Record<string, any> | undefined {
  return getDatabase().prepare('SELECT * FROM payroll_periods WHERE id = ?').get(id) as
    | Record<string, any>
    | undefined;
}

router.get('/:employeeId/contracts', FINANCE_READ, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const contracts = getDatabase()
    .prepare(
      'SELECT * FROM employee_contracts WHERE employee_id = ? ORDER BY starts_on DESC, created_at DESC',
    )
    .all(employeeId);
  res.json({ contracts });
});

router.post('/:employeeId/contracts', WRITE, (req: Request, res: Response) => {
  const employeeId = String(req.params.employeeId);
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (
    !['monthly', 'hourly', 'daily'].includes(body.salary_basis) ||
    !['weekly', 'biweekly', 'monthly'].includes(body.pay_frequency) ||
    !payrollDate(body.starts_on) ||
    (body.ends_on != null && body.ends_on !== '' && !payrollDate(body.ends_on)) ||
    (body.ends_on && body.ends_on < body.starts_on)
  ) {
    return res
      .status(400)
      .json({ error: 'Valid salary basis, pay frequency and contract dates are required' });
  }
  const baseSalary = payrollNumber(body.base_salary);
  if (baseSalary === null) return res.status(400).json({ error: 'Invalid base salary' });
  const rawAllowances = body.allowances === undefined ? [] : body.allowances;
  if (!Array.isArray(rawAllowances) || rawAllowances.length > 50) {
    return res.status(400).json({ error: 'Invalid contract allowances' });
  }
  const allowances: Array<{ name: string; amount: number }> = [];
  for (const entry of rawAllowances) {
    const amount = payrollNumber(entry?.amount);
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      !entry.name.trim() ||
      entry.name.length > 100 ||
      amount === null
    ) {
      return res.status(400).json({ error: 'Each allowance needs a name and a valid amount' });
    }
    allowances.push({ name: entry.name.trim(), amount });
  }
  const db = getDatabase();
  const id = randomUUID();
  const timestamp = now();
  db.transaction(() => {
    db.prepare(
      'INSERT INTO employee_contracts (id, employee_id, contract_number, status, salary_basis, base_salary, pay_frequency, starts_on, ends_on, allowances_json, terms, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      employeeId,
      typeof body.contract_number === 'string'
        ? body.contract_number.trim().slice(0, 100) || null
        : null,
      body.status === 'draft' ? 'draft' : 'active',
      body.salary_basis,
      baseSalary,
      body.pay_frequency,
      body.starts_on,
      body.ends_on || null,
      JSON.stringify(allowances),
      typeof body.terms === 'string' ? body.terms.slice(0, 10000) : null,
      actorId(req),
      timestamp,
      timestamp,
    );
    writeEmployeeFinanceAudit(
      employeeId,
      actorId(req),
      'employee_contract_version_created',
      null,
      db.prepare('SELECT * FROM employee_contracts WHERE id = ?').get(id),
    );
  })();
  res
    .status(201)
    .json({ contract: db.prepare('SELECT * FROM employee_contracts WHERE id = ?').get(id) });
});

router.get('/payroll', FINANCE_READ, (_req: Request, res: Response) => {
  const periods = getDatabase()
    .prepare(
      'SELECT p.*, (SELECT COUNT(*) FROM payroll_lines l WHERE l.payroll_period_id = p.id) AS employee_count FROM payroll_periods p ORDER BY p.starts_on DESC, p.created_at DESC',
    )
    .all();
  res.json({ periods });
});

router.post('/payroll', WRITE, (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (
    typeof body.period_name !== 'string' ||
    !body.period_name.trim() ||
    body.period_name.length > 100 ||
    !payrollDate(body.starts_on) ||
    !payrollDate(body.ends_on) ||
    body.ends_on < body.starts_on
  ) {
    return res.status(400).json({ error: 'A period name and valid start/end dates are required' });
  }
  const db = getDatabase();
  const overlap = db
    .prepare(
      "SELECT id FROM payroll_periods WHERE status != 'voided' AND starts_on <= ? AND ends_on >= ? LIMIT 1",
    )
    .get(body.ends_on, body.starts_on);
  if (overlap) return res.status(409).json({ error: 'Payroll period overlaps an existing period' });
  const currency = String(getSettingValue('currency') || '').toUpperCase();
  if (!currency)
    return res
      .status(409)
      .json({ error: 'Configure the business currency before creating payroll' });
  const id = randomUUID();
  const timestamp = now();
  db.prepare(
    "INSERT INTO payroll_periods (id, period_name, starts_on, ends_on, status, currency, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?)",
  ).run(
    id,
    body.period_name.trim(),
    body.starts_on,
    body.ends_on,
    currency,
    actorId(req),
    timestamp,
    timestamp,
  );
  res.status(201).json({ period: findPayrollPeriod(id) });
});

router.get('/payroll/:periodId', FINANCE_READ, (req: Request, res: Response) => {
  const db = getDatabase();
  const period = findPayrollPeriod(String(req.params.periodId));
  if (!period) return res.status(404).json({ error: 'Payroll period not found' });
  const lines = db
    .prepare(
      'SELECT l.*, e.employee_number, e.first_name, e.last_name, e.display_name FROM payroll_lines l JOIN employees e ON e.id = l.employee_id WHERE l.payroll_period_id = ? ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE',
    )
    .all(period.id);
  res.json({ period, lines });
});

router.put('/payroll/:periodId/lines/:employeeId', WRITE, (req: Request, res: Response) => {
  const db = getDatabase();
  const periodId = String(req.params.periodId);
  const employeeId = String(req.params.employeeId);
  const period = findPayrollPeriod(periodId);
  if (!period) return res.status(404).json({ error: 'Payroll period not found' });
  if (!['draft', 'review'].includes(period.status))
    return res.status(409).json({ error: 'Payroll lines are locked' });
  if (!employeeExists(employeeId)) return res.status(404).json({ error: 'Employee not found' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const amounts: Record<string, number> = {};
  for (const field of ['gross_salary', 'allowances', 'bonuses', 'overtime', 'other_deductions']) {
    const value = payrollNumber(body[field]);
    if (value === null) return res.status(400).json({ error: 'Invalid amount: ' + field });
    amounts[field] = value;
  }
  const contractId =
    typeof body.contract_id === 'string' && body.contract_id ? body.contract_id : null;
  if (
    contractId &&
    !db
      .prepare('SELECT 1 FROM employee_contracts WHERE id = ? AND employee_id = ?')
      .get(contractId, employeeId)
  ) {
    return res.status(400).json({ error: 'Contract does not belong to this employee' });
  }
  const timestamp = now();
  const id = randomUUID();
  const gross = amounts.gross_salary + amounts.allowances + amounts.bonuses + amounts.overtime;
  const net = Math.max(0, gross - amounts.other_deductions);
  db.prepare(
    'INSERT INTO payroll_lines (id, payroll_period_id, employee_id, contract_id, gross_salary, allowances, bonuses, overtime, other_deductions, staff_orders_deduction, net_pay, currency, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT(payroll_period_id, employee_id) DO UPDATE SET contract_id = excluded.contract_id, gross_salary = excluded.gross_salary, allowances = excluded.allowances, bonuses = excluded.bonuses, overtime = excluded.overtime, other_deductions = excluded.other_deductions, staff_orders_deduction = 0, net_pay = excluded.net_pay, notes = excluded.notes, updated_at = excluded.updated_at',
  ).run(
    id,
    periodId,
    employeeId,
    contractId,
    amounts.gross_salary,
    amounts.allowances,
    amounts.bonuses,
    amounts.overtime,
    amounts.other_deductions,
    net,
    period.currency,
    typeof body.notes === 'string' ? body.notes.slice(0, 2000) : null,
    timestamp,
    timestamp,
  );
  res.json({
    line: db
      .prepare('SELECT * FROM payroll_lines WHERE payroll_period_id = ? AND employee_id = ?')
      .get(periodId, employeeId),
  });
});

router.post('/payroll/:periodId/review', WRITE, (req: Request, res: Response) => {
  const db = getDatabase();
  const periodId = String(req.params.periodId);
  const period = findPayrollPeriod(periodId);
  if (!period) return res.status(404).json({ error: 'Payroll period not found' });
  if (period.status !== 'draft')
    return res.status(409).json({ error: 'Only draft payroll can enter review' });
  const count = Number(
    (
      db
        .prepare('SELECT COUNT(*) AS count FROM payroll_lines WHERE payroll_period_id = ?')
        .get(periodId) as any
    ).count,
  );
  if (!count) return res.status(409).json({ error: 'Add at least one employee before review' });
  db.prepare("UPDATE payroll_periods SET status = 'review', updated_at = ? WHERE id = ?").run(
    now(),
    periodId,
  );
  res.json({ period: findPayrollPeriod(periodId) });
});

router.post(
  '/payroll/:periodId/approve',
  requirePermission('staff.privileged.manage'),
  (req: Request, res: Response) => {
    const db = getDatabase();
    const periodId = String(req.params.periodId);
    const period = findPayrollPeriod(periodId);
    if (!period) return res.status(404).json({ error: 'Payroll period not found' });
    if (period.status !== 'review')
      return res.status(409).json({ error: 'Only payroll in review can be approved' });
    const lines = db
      .prepare('SELECT * FROM payroll_lines WHERE payroll_period_id = ?')
      .all(periodId) as Array<Record<string, any>>;
    if (!lines.length) return res.status(409).json({ error: 'Payroll has no employee lines' });
    const factor = 10 ** getCurrencyFractionDigits(period.currency);
    const timestamp = now();
    db.transaction(() => {
      let grossTotal = 0;
      let deductionsTotal = 0;
      let netTotal = 0;
      for (const line of lines) {
        const balance = Number(
          (
            db
              .prepare(
                "SELECT COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE -amount END), 0) AS balance FROM employee_ledger WHERE employee_id = ? AND currency = ? AND business_date <= ?",
              )
              .get(line.employee_id, period.currency, period.ends_on) as any
          ).balance || 0,
        );
        const gross =
          Number(line.gross_salary) +
          Number(line.allowances) +
          Number(line.bonuses) +
          Number(line.overtime);
        const staffDeduction =
          Math.round(
            Math.min(Math.max(0, balance), Math.max(0, gross - Number(line.other_deductions))) *
              factor,
          ) / factor;
        const netPay = Math.max(
          0,
          Math.round((gross - Number(line.other_deductions) - staffDeduction) * factor) / factor,
        );
        db.prepare(
          'UPDATE payroll_lines SET staff_orders_deduction = ?, net_pay = ?, updated_at = ? WHERE id = ?',
        ).run(staffDeduction, netPay, timestamp, line.id);
        grossTotal += gross;
        deductionsTotal += Number(line.other_deductions) + staffDeduction;
        netTotal += netPay;
      }
      db.prepare(
        "UPDATE payroll_periods SET status = 'approved', total_gross = ?, total_deductions = ?, total_net = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?",
      ).run(
        Math.round(grossTotal * factor) / factor,
        Math.round(deductionsTotal * factor) / factor,
        Math.round(netTotal * factor) / factor,
        actorId(req),
        timestamp,
        timestamp,
        periodId,
      );
    })();
    res.json({ period: findPayrollPeriod(periodId) });
  },
);

router.post(
  '/payroll/:periodId/pay',
  requirePermission('staff.privileged.manage'),
  (req: Request, res: Response) => {
    const db = getDatabase();
    const periodId = String(req.params.periodId);
    const period = findPayrollPeriod(periodId);
    if (!period) return res.status(404).json({ error: 'Payroll period not found' });
    if (period.status !== 'approved')
      return res.status(409).json({ error: 'Only approved payroll can be marked paid' });
    const timestamp = now();
    db.transaction(() => {
      const lines = db
        .prepare('SELECT * FROM payroll_lines WHERE payroll_period_id = ?')
        .all(periodId) as Array<Record<string, any>>;
      for (const line of lines) {
        const amount = Number(line.staff_orders_deduction || 0);
        if (amount <= 0) continue;
        db.prepare(
          "INSERT INTO employee_ledger (id, employee_id, entry_type, direction, amount, currency, business_date, source_type, source_id, idempotency_key, description, actor_user_id, created_at) VALUES (?, ?, 'payroll_settlement', 'credit', ?, ?, ?, 'payroll', ?, ?, ?, ?, ?)",
        ).run(
          randomUUID(),
          line.employee_id,
          amount,
          period.currency,
          period.ends_on,
          periodId,
          'payroll:' + periodId + ':' + line.employee_id,
          'Staff-order balance settled through payroll ' + period.period_name,
          actorId(req),
          timestamp,
        );
      }
      db.prepare(
        "UPDATE payroll_periods SET status = 'paid', paid_by = ?, paid_at = ?, updated_at = ? WHERE id = ?",
      ).run(actorId(req), timestamp, timestamp, periodId);
    })();
    res.json({ period: findPayrollPeriod(periodId) });
  },
);

export const employeeFinanceRoutes = router;
