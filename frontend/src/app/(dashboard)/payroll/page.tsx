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
  employment_status: string;
};

type PayrollPeriod = {
  id: string;
  period_name: string;
  starts_on: string;
  ends_on: string;
  status: 'draft' | 'review' | 'approved' | 'paid' | 'voided';
  currency: string;
  total_gross: number;
  total_deductions: number;
  total_net: number;
  employee_count: number;
};

type PayrollLine = {
  id: string;
  employee_id: string;
  contract_id: string | null;
  gross_salary: number;
  allowances: number;
  bonuses: number;
  overtime: number;
  other_deductions: number;
  staff_orders_deduction: number;
  net_pay: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  display_name: string | null;
};

const emptyPeriod = { period_name: '', starts_on: '', ends_on: '' };
const emptyLine = {
  gross_salary: '0',
  allowances: '0',
  bonuses: '0',
  overtime: '0',
  other_deductions: '0',
};

export default function PayrollPage() {
  const { currentTenant } = useAuthStore();
  const fa = currentTenant?.language === 'fa';
  const tr = useCallback((en: string, faText: string) => (fa ? faText : en), [fa]);
  const canWrite =
    tenantCan(currentTenant, 'staff.operational.manage') ||
    tenantCan(currentTenant, 'staff.privileged.manage');
  const canApprove = tenantCan(currentTenant, 'staff.privileged.manage');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [periods, setPeriods] = useState<PayrollPeriod[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [lines, setLines] = useState<PayrollLine[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [periodForm, setPeriodForm] = useState(emptyPeriod);
  const [lineForm, setLineForm] = useState(emptyLine);
  const [contractForm, setContractForm] = useState({
    salary_basis: 'monthly',
    base_salary: '0',
    pay_frequency: 'monthly',
    starts_on: '',
    ends_on: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const selectedPeriod = useMemo(
    () => periods.find((item) => item.id === selectedPeriodId) || null,
    [periods, selectedPeriodId],
  );

  const loadPeriods = useCallback(async () => {
    const { data } = await api.get('/employee-finance/payroll');
    const list = (data.periods || []) as PayrollPeriod[];
    setPeriods(list);
    setSelectedPeriodId((current) =>
      current && list.some((item) => item.id === current) ? current : list[0]?.id || '',
    );
  }, []);

  const loadLines = useCallback(async (id: string) => {
    if (!id) {
      setLines([]);
      return;
    }
    const { data } = await api.get('/employee-finance/payroll/' + id);
    setLines((data.lines || []) as PayrollLine[]);
  }, []);

  const loadInitialData = useCallback(async () => {
    try {
      const [employeeResult, payrollResult] = await Promise.all([
        api.get('/employees'),
        api.get('/employee-finance/payroll'),
      ]);
      const people = (employeeResult.data.employees || []) as Employee[];
      const list = (payrollResult.data.periods || []) as PayrollPeriod[];
      setEmployees(people);
      setPeriods(list);
      setEmployeeId(people.find((person) => person.employment_status === 'active')?.id || '');
      setSelectedPeriodId(list[0]?.id || '');
    } catch {
      toast.error(tr('Could not load payroll data', 'بارگذاری اطلاعات حقوق انجام نشد'));
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadInitialData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadInitialData]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLines(selectedPeriodId).catch(() =>
        toast.error(tr('Could not load payroll lines', 'بارگذاری ردیف‌های حقوق انجام نشد')),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLines, selectedPeriodId, tr]);

  const createPeriod = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.post('/employee-finance/payroll', periodForm);
      toast.success(tr('Payroll period created', 'دوره حقوق ایجاد شد'));
      setPeriodForm(emptyPeriod);
      await loadPeriods();
      setSelectedPeriodId(data.period.id);
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not create payroll period', 'ایجاد دوره حقوق انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const saveLine = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPeriodId || !employeeId) return;
    setSaving(true);
    try {
      await api.put('/employee-finance/payroll/' + selectedPeriodId + '/lines/' + employeeId, {
        ...Object.fromEntries(Object.entries(lineForm).map(([key, value]) => [key, Number(value)])),
      });
      toast.success(tr('Payroll line saved', 'ردیف حقوق ذخیره شد'));
      await loadLines(selectedPeriodId);
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not save payroll line', 'ذخیره ردیف حقوق انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const createContract = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!employeeId) return;
    setSaving(true);
    try {
      await api.post('/employee-finance/' + employeeId + '/contracts', {
        ...contractForm,
        base_salary: Number(contractForm.base_salary),
      });
      toast.success(tr('Contract version created', 'نسخه قرارداد ثبت شد'));
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not create contract', 'ثبت قرارداد انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const transition = async (action: 'review' | 'approve' | 'pay') => {
    if (!selectedPeriodId) return;
    setSaving(true);
    try {
      await api.post('/employee-finance/payroll/' + selectedPeriodId + '/' + action);
      toast.success(tr('Payroll status updated', 'وضعیت حقوق به‌روزرسانی شد'));
      await loadPeriods();
      await loadLines(selectedPeriodId);
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not update payroll status', 'تغییر وضعیت حقوق انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';
  const labelClass = 'mb-1 block text-sm font-medium text-foreground';
  const activeEmployees = employees.filter((item) => item.employment_status === 'active');

  return (
    <main className="space-y-5" dir={fa ? 'rtl' : 'ltr'}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            {tr('Contracts & payroll', 'قراردادها و حقوق و دستمزد')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr(
              'Versioned contracts, reviewable payroll periods and staff-account settlement.',
              'مدیریت نسخه‌های قرارداد، دوره حقوق و تسویه بدهی پرسنل.',
            )}
          </p>
        </div>
        <Link href="/employees" className="rounded-lg border border-border px-3 py-2 text-sm">
          {tr('Employee directory', 'پرونده پرسنل')}
        </Link>
      </header>

      {loading ? (
        <p className="text-sm text-muted-foreground">{tr('Loading…', 'در حال بارگذاری…')}</p>
      ) : (
        <>
          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-lg font-semibold">
              {tr('Create payroll period', 'ایجاد دوره حقوق')}
            </h2>
            {canWrite ? (
              <form onSubmit={createPeriod} className="grid gap-3 md:grid-cols-4">
                <label>
                  <span className={labelClass}>{tr('Period name', 'نام دوره')}</span>
                  <input
                    required
                    maxLength={100}
                    className={inputClass}
                    value={periodForm.period_name}
                    onChange={(e) => setPeriodForm({ ...periodForm, period_name: e.target.value })}
                  />
                </label>
                <label>
                  <span className={labelClass}>{tr('Start date', 'تاریخ شروع')}</span>
                  <input
                    required
                    type="date"
                    className={inputClass}
                    value={periodForm.starts_on}
                    onChange={(e) => setPeriodForm({ ...periodForm, starts_on: e.target.value })}
                  />
                </label>
                <label>
                  <span className={labelClass}>{tr('End date', 'تاریخ پایان')}</span>
                  <input
                    required
                    type="date"
                    className={inputClass}
                    value={periodForm.ends_on}
                    onChange={(e) => setPeriodForm({ ...periodForm, ends_on: e.target.value })}
                  />
                </label>
                <div className="flex items-end">
                  <button
                    disabled={saving}
                    className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                  >
                    {tr('Create period', 'ایجاد دوره')}
                  </button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">
                {tr(
                  'You do not have permission to create payroll.',
                  'مجوز ایجاد دوره حقوق را ندارید.',
                )}
              </p>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{tr('Payroll periods', 'دوره‌های حقوق')}</h2>
              <select
                className={inputClass + ' max-w-sm'}
                value={selectedPeriodId}
                onChange={(e) => setSelectedPeriodId(e.target.value)}
              >
                <option value="">{tr('Select a period', 'انتخاب دوره')}</option>
                {periods.map((period) => (
                  <option key={period.id} value={period.id}>
                    {period.period_name} · {period.status}
                  </option>
                ))}
              </select>
            </div>
            {selectedPeriod && (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-4">
                  <div className="rounded-lg bg-muted/50 p-3">
                    <div className="text-xs text-muted-foreground">{tr('Status', 'وضعیت')}</div>
                    <div className="font-semibold">{selectedPeriod.status}</div>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-3">
                    <div className="text-xs text-muted-foreground">{tr('Gross', 'ناخالص')}</div>
                    <div className="font-semibold tabular-nums">
                      {Number(selectedPeriod.total_gross).toLocaleString()}{' '}
                      {selectedPeriod.currency}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-3">
                    <div className="text-xs text-muted-foreground">
                      {tr('Deductions', 'کسورات')}
                    </div>
                    <div className="font-semibold tabular-nums">
                      {Number(selectedPeriod.total_deductions).toLocaleString()}{' '}
                      {selectedPeriod.currency}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-3">
                    <div className="text-xs text-muted-foreground">
                      {tr('Net pay', 'خالص پرداختی')}
                    </div>
                    <div className="font-semibold tabular-nums">
                      {Number(selectedPeriod.total_net).toLocaleString()} {selectedPeriod.currency}
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {canWrite && selectedPeriod.status === 'draft' && (
                    <button
                      disabled={saving || !lines.length}
                      onClick={() => void transition('review')}
                      className="rounded-lg border border-border px-3 py-2 text-sm"
                    >
                      {tr('Send to review', 'ارسال برای بررسی')}
                    </button>
                  )}
                  {canApprove && selectedPeriod.status === 'review' && (
                    <button
                      disabled={saving}
                      onClick={() => void transition('approve')}
                      className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                    >
                      {tr('Approve & calculate staff debt', 'تأیید و محاسبه بدهی پرسنل')}
                    </button>
                  )}
                  {canApprove && selectedPeriod.status === 'approved' && (
                    <button
                      disabled={saving}
                      onClick={() => void transition('pay')}
                      className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                    >
                      {tr('Mark paid & settle staff debt', 'ثبت پرداخت و تسویه بدهی')}
                    </button>
                  )}
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-muted-foreground">
                      <tr>
                        {[
                          tr('Employee', 'کارمند'),
                          tr('Gross', 'ناخالص'),
                          tr('Other deductions', 'سایر کسورات'),
                          tr('Staff debt', 'بدهی پرسنلی'),
                          tr('Net', 'خالص'),
                        ].map((heading) => (
                          <th key={heading} className="px-3 py-2 text-start font-medium">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line) => (
                        <tr key={line.id} className="border-t border-border">
                          <td className="px-3 py-2">
                            {line.display_name || line.first_name + ' ' + line.last_name}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {Number(
                              line.gross_salary + line.allowances + line.bonuses + line.overtime,
                            ).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {Number(line.other_deductions).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {Number(line.staff_orders_deduction).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 font-semibold tabular-nums">
                            {Number(line.net_pay).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {canWrite && selectedPeriod && ['draft', 'review'].includes(selectedPeriod.status) && (
            <section className="grid gap-4 xl:grid-cols-2">
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="mb-3 text-lg font-semibold">{tr('Payroll line', 'ردیف حقوق')}</h2>
                <form onSubmit={saveLine} className="space-y-3">
                  <label>
                    <span className={labelClass}>{tr('Employee', 'کارمند')}</span>
                    <select
                      required
                      className={inputClass}
                      value={employeeId}
                      onChange={(e) => setEmployeeId(e.target.value)}
                    >
                      {activeEmployees.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.employee_number} —{' '}
                          {person.display_name || person.first_name + ' ' + person.last_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {Object.entries(lineForm).map(([key, value]) => (
                      <label key={key}>
                        <span className={labelClass}>
                          {tr(
                            key.replaceAll('_', ' '),
                            key === 'gross_salary'
                              ? 'حقوق پایه'
                              : key === 'allowances'
                                ? 'مزایا'
                                : key === 'bonuses'
                                  ? 'پاداش'
                                  : key === 'overtime'
                                    ? 'اضافه‌کاری'
                                    : 'سایر کسورات',
                          )}
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className={inputClass}
                          value={value}
                          onChange={(e) => setLineForm({ ...lineForm, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    disabled={saving || !employeeId}
                    className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                  >
                    {tr('Save payroll line', 'ذخیره ردیف حقوق')}
                  </button>
                </form>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="mb-3 text-lg font-semibold">
                  {tr('Create contract version', 'ثبت نسخه قرارداد')}
                </h2>
                <form onSubmit={createContract} className="space-y-3">
                  <label>
                    <span className={labelClass}>{tr('Employee', 'کارمند')}</span>
                    <select
                      required
                      className={inputClass}
                      value={employeeId}
                      onChange={(e) => setEmployeeId(e.target.value)}
                    >
                      {activeEmployees.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.employee_number} —{' '}
                          {person.display_name || person.first_name + ' ' + person.last_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      <span className={labelClass}>{tr('Salary basis', 'مبنای حقوق')}</span>
                      <select
                        className={inputClass}
                        value={contractForm.salary_basis}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, salary_basis: e.target.value })
                        }
                      >
                        <option value="monthly">{tr('Monthly', 'ماهانه')}</option>
                        <option value="hourly">{tr('Hourly', 'ساعتی')}</option>
                        <option value="daily">{tr('Daily', 'روزانه')}</option>
                      </select>
                    </label>
                    <label>
                      <span className={labelClass}>{tr('Pay frequency', 'دوره پرداخت')}</span>
                      <select
                        className={inputClass}
                        value={contractForm.pay_frequency}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, pay_frequency: e.target.value })
                        }
                      >
                        <option value="monthly">{tr('Monthly', 'ماهانه')}</option>
                        <option value="biweekly">{tr('Biweekly', 'دو هفته یک‌بار')}</option>
                        <option value="weekly">{tr('Weekly', 'هفتگی')}</option>
                      </select>
                    </label>
                    <label>
                      <span className={labelClass}>{tr('Base salary', 'حقوق پایه')}</span>
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClass}
                        value={contractForm.base_salary}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, base_salary: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <span className={labelClass}>{tr('Starts on', 'شروع قرارداد')}</span>
                      <input
                        required
                        type="date"
                        className={inputClass}
                        value={contractForm.starts_on}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, starts_on: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <span className={labelClass}>
                        {tr('Ends on (optional)', 'پایان قرارداد (اختیاری)')}
                      </span>
                      <input
                        type="date"
                        className={inputClass}
                        value={contractForm.ends_on}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, ends_on: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <button
                    disabled={saving || !employeeId}
                    className="rounded-lg border border-border px-4 py-2 text-sm"
                  >
                    {tr('Save new contract version', 'ثبت نسخه جدید قرارداد')}
                  </button>
                </form>
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
