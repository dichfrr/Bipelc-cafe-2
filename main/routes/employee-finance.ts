import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getDatabase, getSettingValue, now } from '../db';
import { requirePermission, requireAnyPermission } from '../services/authorization';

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
  for (const [enabled, amount] of [
    ['outstanding_limit_enabled', 'outstanding_limit'],
    ['daily_limit_enabled', 'daily_limit'],
    ['monthly_limit_enabled', 'monthly_limit'],
  ]) {
    const isEnabled =
      body[enabled] === undefined
        ? Boolean(
            (
              getDatabase()
                .prepare(
                  'SELECT ' +
                    enabled +
                    ' AS enabled FROM employee_staff_policies WHERE employee_id = ?',
                )
                .get(employeeId) as any
            )?.enabled,
          )
        : body[enabled] === true;
    if (isEnabled && amounts[amount] === null && body[amount] === undefined) {
      return res.status(400).json({ error: amount + ' is required when its limit is enabled' });
    }
  }
  const db = getDatabase();
  const existing = db
    .prepare('SELECT * FROM employee_staff_policies WHERE employee_id = ?')
    .get(employeeId) as Record<string, unknown> | undefined;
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
      return res
        .status(409)
        .json({
          error: 'A pricing rule already exists for this employee and effective start date',
        });
    }
    throw error;
  }
  res
    .status(201)
    .json({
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

export const employeeFinanceRoutes = router;
