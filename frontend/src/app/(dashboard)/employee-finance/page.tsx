'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
};
type Product = { id: string; name: string; price: number };
type Policy = {
  staff_orders_enabled: number;
  outstanding_limit_enabled: number;
  outstanding_limit: number | null;
  daily_limit_enabled: number;
  daily_limit: number | null;
  monthly_limit_enabled: number;
  monthly_limit: number | null;
  allow_manager_override: number;
};
type Pricing = {
  id: string;
  product_id: string;
  product_name: string;
  pricing_mode: string;
  pricing_value: number;
  regular_price: number;
  ends_at: string | null;
};
type LedgerEntry = {
  id: string;
  entry_type: string;
  direction: string;
  amount: number;
  currency: string;
  business_date: string;
  description: string | null;
  created_at: string;
};

const EMPTY_POLICY: Policy = {
  staff_orders_enabled: 0,
  outstanding_limit_enabled: 0,
  outstanding_limit: null,
  daily_limit_enabled: 0,
  daily_limit: null,
  monthly_limit_enabled: 0,
  monthly_limit: null,
  allow_manager_override: 0,
};

export default function EmployeeFinancePage() {
  const { currentTenant } = useAuthStore();
  const canWrite =
    tenantCan(currentTenant, 'staff.operational.manage') ||
    tenantCan(currentTenant, 'staff.privileged.manage');
  const fa = currentTenant?.language === 'fa';
  const tr = useCallback((en: string, faText: string) => (fa ? faText : en), [fa]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [policy, setPolicy] = useState<Policy>(EMPTY_POLICY);
  const [pricing, setPricing] = useState<Pricing[]>([]);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [productId, setProductId] = useState('');
  const [pricingMode, setPricingMode] = useState('fixed');
  const [pricingValue, setPricingValue] = useState('0');

  const load = useCallback(
    async (id: string) => {
      if (!id) return;
      try {
        const [finance, ledger] = await Promise.all([
          api.get('/employee-finance/' + id + '/finance'),
          api.get('/employee-finance/' + id + '/ledger'),
        ]);
        setPolicy({
          staff_orders_enabled: Number(finance.data.policy.staff_orders_enabled) || 0,
          outstanding_limit_enabled: Number(finance.data.policy.outstanding_limit_enabled) || 0,
          outstanding_limit:
            finance.data.policy.outstanding_limit == null
              ? null
              : Number(finance.data.policy.outstanding_limit),
          daily_limit_enabled: Number(finance.data.policy.daily_limit_enabled) || 0,
          daily_limit:
            finance.data.policy.daily_limit == null
              ? null
              : Number(finance.data.policy.daily_limit),
          monthly_limit_enabled: Number(finance.data.policy.monthly_limit_enabled) || 0,
          monthly_limit:
            finance.data.policy.monthly_limit == null
              ? null
              : Number(finance.data.policy.monthly_limit),
          allow_manager_override: Number(finance.data.policy.allow_manager_override) || 0,
        });
        setPricing(finance.data.pricing || []);
        setBalance(Number(finance.data.balance) || 0);
        setEntries(ledger.data.entries || []);
      } catch {
        toast.error(tr('Could not load employee finance', 'بارگذاری حساب پرسنل انجام نشد'));
      }
    },
    [tr],
  );

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.get('/employees'),
      tenantCan(currentTenant, 'catalog.view')
        ? api.get('/products', { params: { active: true } })
        : Promise.resolve({ data: { products: [] } }),
    ])
      .then(([employeesResult, productsResult]) => {
        if (!alive) return;
        const list = employeesResult.data.employees || [];
        setEmployees(list);
        setProducts(productsResult.data.products || []);
        const requested = new URLSearchParams(window.location.search).get('employee') || '';
        const selected = list.some((item: Employee) => item.id === requested)
          ? requested
          : list[0]?.id || '';
        setEmployeeId(selected);
        if (selected) void load(selected);
      })
      .catch(() =>
        toast.error(tr('Could not load employee data', 'دریافت اطلاعات کارکنان انجام نشد')),
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [currentTenant, load, tr]);

  const selectedEmployee = useMemo(
    () => employees.find((item) => item.id === employeeId),
    [employees, employeeId],
  );

  const savePolicy = async () => {
    if (!employeeId) return;
    setSaving(true);
    try {
      await api.put('/employee-finance/' + employeeId + '/policy', {
        ...policy,
        staff_orders_enabled: Boolean(policy.staff_orders_enabled),
        outstanding_limit_enabled: Boolean(policy.outstanding_limit_enabled),
        daily_limit_enabled: Boolean(policy.daily_limit_enabled),
        monthly_limit_enabled: Boolean(policy.monthly_limit_enabled),
        allow_manager_override: Boolean(policy.allow_manager_override),
      });
      toast.success(tr('Employee policy saved', 'تنظیمات پرسنل ذخیره شد'));
      await load(employeeId);
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not save policy', 'ذخیره تنظیمات انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const addPricing = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!employeeId || !productId) return;
    setSaving(true);
    try {
      await api.post('/employee-finance/' + employeeId + '/pricing', {
        product_id: productId,
        pricing_mode: pricingMode,
        pricing_value: pricingMode === 'free' ? 0 : Number(pricingValue),
      });
      setProductId('');
      setPricingValue('0');
      toast.success(tr('Staff price added', 'قیمت پرسنلی ثبت شد'));
      await load(employeeId);
    } catch (error: unknown) {
      const message = (error as { response?: { data?: { error?: string } } })?.response?.data
        ?.error;
      toast.error(message || tr('Could not add staff price', 'ثبت قیمت پرسنلی انجام نشد'));
    } finally {
      setSaving(false);
    }
  };

  const endPricing = async (id: string) => {
    try {
      await api.delete('/employee-finance/' + employeeId + '/pricing/' + id);
      await load(employeeId);
    } catch {
      toast.error(tr('Could not end pricing rule', 'غیرفعال‌سازی قیمت انجام نشد'));
    }
  };

  const inputClass = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
  const labelClass = 'mb-1 block text-sm font-medium text-foreground';

  return (
    <main className="space-y-5" dir={fa ? 'rtl' : 'ltr'}>
      <header>
        <h1 className="text-2xl font-bold">
          {tr('Employee account & staff pricing', 'حساب پرسنل و قیمت‌گذاری')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr(
            'Configure staff-order access, per-person limits and product prices. Enabled employees can be selected directly in the cashier POS.',
            'دسترسی سفارش پرسنل، محدودیت‌های هر نفر و قیمت کالاها را تنظیم کن. کارکنان فعال و مجاز را می‌توانی مستقیماً از بخش صندوق برای ثبت سفارش انتخاب کنی.',
          )}
        </p>
      </header>

      <section className="rounded-xl border border-border bg-card p-4">
        <label className={labelClass}>{tr('Employee', 'کارمند')}</label>
        <select
          className={inputClass}
          value={employeeId}
          onChange={(event) => {
            setEmployeeId(event.target.value);
            void load(event.target.value);
          }}
        >
          {employees.map((item) => (
            <option key={item.id} value={item.id}>
              {item.employee_number} — {item.display_name || item.first_name + ' ' + item.last_name}
            </option>
          ))}
        </select>
        <div className="mt-4 flex flex-wrap gap-3">
          <div className="rounded-lg bg-muted/50 px-4 py-3">
            <div className="text-xs text-muted-foreground">
              {tr('Current balance', 'مانده حساب')}
            </div>
            <div className="text-xl font-bold tabular-nums">{balance.toLocaleString()}</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-4 py-3">
            <div className="text-xs text-muted-foreground">{tr('Pricing rules', 'قواعد قیمت')}</div>
            <div className="text-xl font-bold">
              {pricing.filter((item) => !item.ends_at).length}
            </div>
          </div>
        </div>
      </section>

      {canWrite && selectedEmployee && (
        <section className="rounded-xl border border-border bg-card p-4 space-y-4">
          <h2 className="font-semibold">
            {tr('Staff-order permissions & limits', 'دسترسی و محدودیت سفارش پرسنل')}
          </h2>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!policy.staff_orders_enabled}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, staff_orders_enabled: Number(e.target.checked) }))
              }
            />
            {tr('Allow staff orders', 'اجازه سفارش پرسنل')}
          </label>
          {(
            [
              [
                'outstanding_limit_enabled',
                'outstanding_limit',
                'Outstanding balance limit',
                'سقف بدهی کل',
              ],
              ['daily_limit_enabled', 'daily_limit', 'Daily spend limit', 'سقف مصرف روزانه'],
              ['monthly_limit_enabled', 'monthly_limit', 'Monthly spend limit', 'سقف مصرف ماهانه'],
            ] as const
          ).map(([enabledKey, amountKey, en, faText]) => (
            <div key={enabledKey} className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr] items-center">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={!!policy[enabledKey]}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, [enabledKey]: Number(e.target.checked) }))
                  }
                />
                {tr(en, faText)}
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!policy[enabledKey]}
                value={policy[amountKey] ?? ''}
                onChange={(e) =>
                  setPolicy((p) => ({
                    ...p,
                    [amountKey]: e.target.value === '' ? null : Number(e.target.value),
                  }))
                }
                className={inputClass}
                placeholder={tr('No cap when disabled', 'در حالت غیرفعال بدون سقف')}
              />
              <span className="text-xs text-muted-foreground">
                {tr(
                  'Each limit is independent. Disabled means unlimited.',
                  'هر سقف مستقل است؛ غیرفعال یعنی نامحدود.',
                )}
              </span>
            </div>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!policy.allow_manager_override}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, allow_manager_override: Number(e.target.checked) }))
              }
            />
            {tr(
              'Allow manager override (reason and audit required)',
              'اجازه عبور مدیر از محدودیت (با ثبت دلیل و گزارش)',
            )}
          </label>
          <div className="flex justify-end">
            <button
              disabled={saving}
              onClick={() => void savePolicy()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {saving ? tr('Saving…', 'در حال ذخیره…') : tr('Save limits', 'ذخیره محدودیت‌ها')}
            </button>
          </div>
        </section>
      )}

      {canWrite && products.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4 space-y-4">
          <h2 className="font-semibold">
            {tr('Employee-specific product prices', 'قیمت اختصاصی کالا برای کارمند')}
          </h2>
          <form onSubmit={addPricing} className="grid gap-3 sm:grid-cols-4">
            <select
              className={inputClass}
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              required
            >
              <option value="">{tr('Select product', 'انتخاب کالا')}</option>
              {products.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} — {item.price}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={pricingMode}
              onChange={(e) => setPricingMode(e.target.value)}
            >
              <option value="fixed">{tr('Fixed staff price', 'قیمت ثابت پرسنلی')}</option>
              <option value="percentage_discount">
                {tr('Percentage discount', 'تخفیف درصدی')}
              </option>
              <option value="amount_discount">{tr('Amount discount', 'تخفیف مبلغی')}</option>
              <option value="free">{tr('Free', 'رایگان')}</option>
            </select>
            <input
              className={inputClass}
              type="number"
              min="0"
              max={pricingMode === 'percentage_discount' ? 100 : undefined}
              step="0.01"
              value={pricingValue}
              disabled={pricingMode === 'free'}
              onChange={(e) => setPricingValue(e.target.value)}
            />
            <button
              disabled={saving}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {tr('Add price rule', 'ثبت قیمت')}
            </button>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-start text-muted-foreground">
                  <th className="py-2 text-start">{tr('Product', 'کالا')}</th>
                  <th className="py-2 text-start">{tr('Mode', 'نوع')}</th>
                  <th className="py-2 text-start">{tr('Value', 'مقدار')}</th>
                  <th className="py-2 text-start">{tr('Regular price', 'قیمت عادی')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pricing.map((item) => (
                  <tr key={item.id} className="border-b border-border">
                    <td className="py-2">{item.product_name}</td>
                    <td className="py-2">{item.pricing_mode}</td>
                    <td className="py-2">
                      {item.pricing_mode === 'free' ? tr('Free', 'رایگان') : item.pricing_value}
                    </td>
                    <td className="py-2">{item.regular_price}</td>
                    <td className="py-2 text-end">
                      {!item.ends_at && (
                        <button
                          onClick={() => void endPricing(item.id)}
                          className="text-destructive"
                        >
                          {tr('End rule', 'پایان دادن')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-border bg-card p-4 space-y-3">
        <h2 className="font-semibold">{tr('Employee ledger', 'گردش حساب پرسنل')}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-start text-muted-foreground">
                <th className="py-2 text-start">{tr('Date', 'تاریخ')}</th>
                <th className="py-2 text-start">{tr('Entry', 'شرح')}</th>
                <th className="py-2 text-start">{tr('Direction', 'جهت')}</th>
                <th className="py-2 text-end">{tr('Amount', 'مبلغ')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((item) => (
                <tr key={item.id} className="border-b border-border">
                  <td className="py-2">{item.business_date}</td>
                  <td className="py-2">{item.description || item.entry_type}</td>
                  <td className="py-2">{item.direction}</td>
                  <td className="py-2 text-end tabular-nums">
                    {item.amount.toLocaleString()} {item.currency}
                  </td>
                </tr>
              ))}
              {!loading && entries.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-muted-foreground">
                    {tr('No ledger entries yet', 'هنوز تراکنشی ثبت نشده است')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
