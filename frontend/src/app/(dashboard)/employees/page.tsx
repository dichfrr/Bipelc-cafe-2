'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { tenantCan } from '@/lib/permissions';
import toast from 'react-hot-toast';

type Employee = {
  id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  display_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  job_title: string | null;
  department: string | null;
  employment_status: 'active' | 'on_leave' | 'terminated';
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
  archived_at: string | null;
};

const emptyForm = {
  employee_number: '',
  first_name: '',
  last_name: '',
  display_name: '',
  phone: '',
  email: '',
  address: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  job_title: '',
  department: '',
  employment_status: 'active',
  start_date: '',
  end_date: '',
  notes: '',
};

export default function EmployeesPage() {
  const { currentTenant } = useAuthStore();
  const canWrite =
    tenantCan(currentTenant, 'staff.operational.manage') ||
    tenantCan(currentTenant, 'staff.privileged.manage');
  const fa = currentTenant?.language === 'fa';
  const tr = useCallback((en: string, farsi: string) => (fa ? farsi : en), [fa]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/employees', { params: search ? { q: search } : {} });
      setEmployees(data.employees || []);
    } catch {
      toast.error(tr('Could not load employees', 'بارگذاری فهرست کارکنان انجام نشد'));
    } finally {
      setLoading(false);
    }
  }, [search, tr]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const activeCount = useMemo(
    () => employees.filter((item) => item.employment_status === 'active').length,
    [employees],
  );

  const startCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm });
    setOpen(true);
  };

  const startEdit = (employee: Employee) => {
    setEditing(employee);
    setForm({
      employee_number: employee.employee_number || '',
      first_name: employee.first_name || '',
      last_name: employee.last_name || '',
      display_name: employee.display_name || '',
      phone: employee.phone || '',
      email: employee.email || '',
      address: employee.address || '',
      emergency_contact_name: employee.emergency_contact_name || '',
      emergency_contact_phone: employee.emergency_contact_phone || '',
      job_title: employee.job_title || '',
      department: employee.department || '',
      employment_status: employee.employment_status || 'active',
      start_date: employee.start_date || '',
      end_date: employee.end_date || '',
      notes: employee.notes || '',
    });
    setOpen(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      if (editing) await api.put('/employees/' + editing.id, form);
      else await api.post('/employees', form);
      toast.success(tr('Employee saved', 'اطلاعات کارمند ذخیره شد'));
      setOpen(false);
      await load();
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not save employee', 'ذخیره اطلاعات انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const archive = async (employee: Employee) => {
    if (
      !window.confirm(
        tr(
          'Archive this employee? They will be hidden from the active list.',
          'این کارمند بایگانی شود؟ از فهرست فعال پنهان خواهد شد.',
        ),
      )
    )
      return;
    try {
      await api.post('/employees/' + employee.id + '/archive');
      toast.success(tr('Employee archived', 'کارمند بایگانی شد'));
      await load();
    } catch {
      toast.error(tr('Could not archive employee', 'بایگانی کارمند انجام نشد'));
    }
  };

  const inputClass =
    'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring';
  const labelClass = 'mb-1 block text-sm font-medium text-foreground';

  return (
    <div className="space-y-5" dir={fa ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            {tr('Employee directory', 'پرونده پرسنل')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr(
              'Employee records are separate from POS login accounts.',
              'پرونده کارکنان مستقل از حساب‌های ورود به صندوق است.',
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/payroll"
            className="rounded-lg border border-border px-4 py-2 text-sm font-semibold"
          >
            {tr('Contracts & payroll', 'قراردادها و حقوق')}
          </Link>
          {canWrite && (
            <button
              onClick={startCreate}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              {tr('Add employee', 'افزودن کارمند')}
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">
            {tr('Visible employees', 'کارکنان ثبت‌شده')}
          </div>
          <div className="mt-1 text-2xl font-bold text-foreground">{employees.length}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{tr('Active', 'فعال')}</div>
          <div className="mt-1 text-2xl font-bold text-foreground">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{tr('Search', 'جست‌وجو')}</div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('Name, number, phone or job title', 'نام، شماره پرسنلی، تلفن یا سمت')}
            className={inputClass}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-start text-muted-foreground">
              <tr>
                {[
                  tr('Employee no.', 'شماره پرسنلی'),
                  tr('Name', 'نام'),
                  tr('Position', 'سمت'),
                  tr('Phone', 'تلفن'),
                  tr('Status', 'وضعیت'),
                  tr('Actions', 'عملیات'),
                ].map((label) => (
                  <th key={label} className="px-4 py-3 text-start font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => (
                <tr key={employee.id} className="border-t border-border">
                  <td className="px-4 py-3 font-mono">{employee.employee_number}</td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {employee.display_name ||
                      [employee.first_name, employee.last_name].filter(Boolean).join(' ')}
                  </td>
                  <td className="px-4 py-3">
                    {[employee.job_title, employee.department].filter(Boolean).join(' / ') || '—'}
                  </td>
                  <td className="px-4 py-3" dir="ltr">
                    {employee.phone || '—'}
                  </td>
                  <td className="px-4 py-3">
                    {tr(
                      employee.employment_status === 'active'
                        ? 'Active'
                        : employee.employment_status === 'on_leave'
                          ? 'On leave'
                          : 'Terminated',
                      employee.employment_status === 'active'
                        ? 'فعال'
                        : employee.employment_status === 'on_leave'
                          ? 'مرخصی'
                          : 'قطع همکاری',
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      {canWrite && (
                        <>
                          <Link
                            href={`/employee-finance?employee=${employee.id}`}
                            className="rounded-md border border-border px-2 py-1"
                          >
                            {tr('Finance', 'حساب پرسنل')}
                          </Link>
                          <button
                            onClick={() => startEdit(employee)}
                            className="rounded-md border border-border px-2 py-1"
                          >
                            {tr('Edit', 'ویرایش')}
                          </button>
                          <button
                            onClick={() => void archive(employee)}
                            className="rounded-md border border-border px-2 py-1 text-destructive"
                          >
                            {tr('Archive', 'بایگانی')}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && employees.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                    {tr('No employees yet', 'هنوز کارمندی ثبت نشده است')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {loading && (
          <div className="p-5 text-center text-muted-foreground">
            {tr('Loading…', 'در حال بارگذاری…')}
          </div>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-card p-6 shadow-xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">
                {editing ? tr('Edit employee', 'ویرایش کارمند') : tr('New employee', 'کارمند جدید')}
              </h2>
              <button onClick={() => setOpen(false)} aria-label={tr('Close', 'بستن')}>
                ✕
              </button>
            </div>
            <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['employee_number', tr('Employee number', 'شماره پرسنلی')],
                  ['first_name', tr('First name', 'نام')],
                  ['last_name', tr('Last name', 'نام خانوادگی')],
                  ['display_name', tr('Display name (optional)', 'نام نمایشی (اختیاری)')],
                  ['phone', tr('Phone', 'تلفن')],
                  ['email', tr('Email', 'ایمیل')],
                  ['address', tr('Address', 'نشانی')],
                  ['emergency_contact_name', tr('Emergency contact name', 'نام فرد تماس اضطراری')],
                  ['emergency_contact_phone', tr('Emergency contact phone', 'تلفن تماس اضطراری')],
                  ['job_title', tr('Job title', 'سمت شغلی')],
                  ['department', tr('Department', 'بخش')],
                  ['start_date', tr('Start date', 'تاریخ شروع همکاری')],
                  ['end_date', tr('End date', 'تاریخ پایان همکاری')],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="block">
                  <span className={labelClass}>{label}</span>
                  <input
                    type={
                      key === 'start_date' || key === 'end_date'
                        ? 'date'
                        : key === 'email'
                          ? 'email'
                          : 'text'
                    }
                    value={form[key]}
                    onChange={(e) => setForm((current) => ({ ...current, [key]: e.target.value }))}
                    className={inputClass}
                    required={key === 'first_name' || key === 'last_name'}
                  />
                </label>
              ))}
              <label className="block">
                <span className={labelClass}>{tr('Employment status', 'وضعیت همکاری')}</span>
                <select
                  value={form.employment_status}
                  onChange={(e) =>
                    setForm((current) => ({ ...current, employment_status: e.target.value }))
                  }
                  className={inputClass}
                >
                  <option value="active">{tr('Active', 'فعال')}</option>
                  <option value="on_leave">{tr('On leave', 'مرخصی')}</option>
                  <option value="terminated">{tr('Terminated', 'قطع همکاری')}</option>
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className={labelClass}>{tr('Notes', 'یادداشت')}</span>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm((current) => ({ ...current, notes: e.target.value }))}
                  className={inputClass}
                />
              </label>
              <div className="flex justify-end gap-2 sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-border px-4 py-2"
                >
                  {tr('Cancel', 'انصراف')}
                </button>
                <button
                  disabled={saving}
                  className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {saving ? tr('Saving…', 'در حال ذخیره…') : tr('Save employee', 'ذخیره کارمند')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
