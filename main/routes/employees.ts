import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getDatabase, now } from '../db';
import { requireAnyPermission, requirePermission } from '../services/authorization';

const router = Router();
const WRITE = requireAnyPermission('staff.operational.manage', 'staff.privileged.manage');
const STATUSES = ['active', 'on_leave', 'terminated'] as const;

type EmployeeStatus = (typeof STATUSES)[number];

type EmployeeInput = {
  employee_number?: unknown;
  first_name?: unknown;
  last_name?: unknown;
  display_name?: unknown;
  phone?: unknown;
  email?: unknown;
  address?: unknown;
  emergency_contact_name?: unknown;
  emergency_contact_phone?: unknown;
  job_title?: unknown;
  department?: unknown;
  employment_status?: unknown;
  start_date?: unknown;
  end_date?: unknown;
  notes?: unknown;
};

const FIELDS = [
  'employee_number',
  'first_name',
  'last_name',
  'display_name',
  'phone',
  'email',
  'address',
  'emergency_contact_name',
  'emergency_contact_phone',
  'job_title',
  'department',
  'employment_status',
  'start_date',
  'end_date',
  'notes',
] as const;

function clean(value: unknown, max = 500): string | null {
  if (value === undefined || value === null) return null;
  const result = String(value).trim();
  if (result.length > max) throw new Error('field_too_long');
  return result || null;
}

function requestBody(req: Request): EmployeeInput {
  const body: unknown = req.body;
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as EmployeeInput)
    : {};
}

function actorId(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || '');
}

function readEmployee(id: string): Record<string, unknown> | undefined {
  return getDatabase()
    .prepare('SELECT * FROM employees WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
}

function writeAudit(
  employeeId: string,
  actor: string,
  action: string,
  before: unknown,
  after: unknown,
): void {
  getDatabase()
    .prepare(`
      INSERT INTO employee_audit_log (
        id, employee_id, actor_user_id, action, before_json, after_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      randomUUID(),
      employeeId,
      actor,
      action,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      now(),
    );
}

function parseInput(body: EmployeeInput, creating: boolean) {
  const values: Record<string, string | null> = {};
  try {
    for (const field of FIELDS) {
      if (!creating && !(field in body)) continue;
      values[field] = clean(
        body[field],
        field === 'notes' || field === 'address' ? 4000 : 200,
      );
    }
  } catch {
    return { error: 'One or more fields are too long' as const };
  }

  if (creating && (!values.first_name || !values.last_name)) {
    return { error: 'First name and last name are required' as const };
  }
  if (!creating && 'employee_number' in body && !values.employee_number) {
    return { error: 'Employee number cannot be empty' as const };
  }
  if (!creating && 'employment_status' in body && !values.employment_status) {
    return { error: 'Employment status is required' as const };
  }
  if (
    values.employment_status &&
    !STATUSES.includes(values.employment_status as EmployeeStatus)
  ) {
    return { error: 'Invalid employment status' as const };
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    return { error: 'Enter a valid email address' as const };
  }

  if (creating && !values.employee_number) {
    values.employee_number = `EMP-${randomUUID().slice(0, 8).toUpperCase()}`;
  }
  if (creating && !values.employment_status) {
    values.employment_status = 'active';
  }
  return { values };
}

router.get('/', requirePermission('staff.view'), (req: Request, res: Response) => {
  const db = getDatabase();
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const includeArchived = req.query.archived === 'true';
  const clauses = [includeArchived ? '1=1' : 'archived_at IS NULL'];
  const params: string[] = [];

  if (search) {
    clauses.push(
      '(employee_number LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR phone LIKE ? ' +
        'OR job_title LIKE ?)',
    );
    const term = `%${search}%`;
    params.push(term, term, term, term, term);
  }

  const employees = db
    .prepare(`
      SELECT * FROM employees
      WHERE ${clauses.join(' AND ')}
      ORDER BY
        CASE employment_status
          WHEN 'active' THEN 0
          WHEN 'on_leave' THEN 1
          ELSE 2
        END,
        last_name COLLATE NOCASE,
        first_name COLLATE NOCASE
    `)
    .all(...params);

  res.json({ employees });
});

router.get('/:id', requirePermission('staff.view'), (req: Request, res: Response) => {
  const employee = readEmployee(String(req.params.id));
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  res.json({ employee });
});

router.post('/', WRITE, (req: Request, res: Response) => {
  const parsed = parseInput(requestBody(req), true);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });

  const values = parsed.values;
  const db = getDatabase();
  const id = randomUUID();
  const timestamp = now();

  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO employees (
          id, employee_number, first_name, last_name, display_name, phone, email, address,
          emergency_contact_name, emergency_contact_phone, job_title, department,
          employment_status, start_date, end_date, notes, created_at, updated_at
        ) VALUES (${new Array(18).fill('?').join(', ')})
      `).run(
        id,
        values.employee_number,
        values.first_name,
        values.last_name,
        values.display_name,
        values.phone,
        values.email,
        values.address,
        values.emergency_contact_name,
        values.emergency_contact_phone,
        values.job_title,
        values.department,
        values.employment_status,
        values.start_date,
        values.end_date,
        values.notes,
        timestamp,
        timestamp,
      );
      writeAudit(id, actorId(req), 'created', null, readEmployee(id));
    })();
  } catch (error) {
    const message = String((error as Error)?.message || '');
    if (message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'Employee number already exists' });
    }
    throw error;
  }

  res.status(201).json({ employee: readEmployee(id) });
});

router.put('/:id', WRITE, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const before = readEmployee(id);
  if (!before) return res.status(404).json({ error: 'Employee not found' });

  const parsed = parseInput(requestBody(req), false);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });

  const entries = Object.entries(parsed.values);
  if (!entries.length) return res.status(400).json({ error: 'No fields to update' });

  const next = { ...before, ...parsed.values };
  if (!next.first_name || !next.last_name) {
    return res.status(400).json({ error: 'First name and last name are required' });
  }

  const db = getDatabase();
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE employees
        SET ${entries.map(([key]) => `${key} = ?`).join(', ')}, updated_at = ?
        WHERE id = ?
      `)
        .run(...entries.map(([, value]) => value), now(), id);
      writeAudit(id, actorId(req), 'updated', before, readEmployee(id));
    })();
  } catch (error) {
    const message = String((error as Error)?.message || '');
    if (message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'Employee number already exists' });
    }
    throw error;
  }

  res.json({ employee: readEmployee(id) });
});

router.post('/:id/archive', WRITE, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const before = readEmployee(id);
  if (!before) return res.status(404).json({ error: 'Employee not found' });
  if (before.archived_at) return res.json({ employee: before });

  const timestamp = now();
  getDatabase().transaction(() => {
    getDatabase()
      .prepare('UPDATE employees SET archived_at = ?, updated_at = ? WHERE id = ?')
      .run(timestamp, timestamp, id);
    writeAudit(id, actorId(req), 'archived', before, readEmployee(id));
  })();

  res.json({ employee: readEmployee(id) });
});

export const employeeRoutes = router;
