'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import toast from 'react-hot-toast';

type Employee = { id: string; first_name: string; last_name: string; employee_number: string; employment_status: string };
type Finance = {
  policy: { enabled: number; daily_limit_minor: number | null; monthly_limit_minor: number | null; debt_limit_minor: number | null } | null;
  prices: Array<{ product_id: string; price_minor: number | null; is_free: number }>;
  ledger: Array<{ id: string; entry_type: string; amount_minor: number; note: string | null; created_at: string }>;
  payroll: Array<{ id: string; period: string; net_salary_minor: number; status: string }>;
  balance: { balance_minor: number };
  prices: Array<{ product_id: string; price_minor: number; is_free: number }>;
};

type Product = { id: string; name: string; sku?: string | null };
type ProductOption = { id: string; name: string };
type EmployeePriceDraft = { price_minor: string; is_free: boolean };

const inputClass = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';
const labelClass = 'mb-1 block text-sm font-medium text-foreground';

export default function EmployeeFinancePage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [employeePriceMinor, setEmployeePriceMinor] = useState('');
  const [employeePriceFree, setEmployeePriceFree] = useState(false);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [data, setData] = useState<Finance | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, EmployeePriceDraft>>({});
  const [saving, setSaving] = useState(false);
  const [policy, setPolicy] = useState({ enabled: false, daily: '', monthly: '', debt: '' });
  const [ledger, setLedger] = useState({ entry_type: 'payment', amount_minor: '', note: '' });
  const [payroll, setPayroll] = useState({ period: '', base: '', allowances: '', overtime: '', bonus: '', advance: '', deductions: '', deductDebt: false });

  const refreshFinance = async () => {
    if (!employeeId) return;
    try {
      const response = await api.get('/employee-finance/' + employeeId);
      const result = response.data as Finance;
      setData(result);
      setPriceDrafts(Object.fromEntries(result.prices.map((price) => [price.product_id, {
        price_minor: price.price_minor == null ? '' : String(price.price_minor),
        is_free: price.is_free === 1,
      }])));
      setPolicy({
        enabled: result.policy?.enabled === 1,
        daily: result.policy?.daily_limit_minor == null ? '' : String(result.policy.daily_limit_minor),
        monthly: result.policy?.monthly_limit_minor == null ? '' : String(result.policy.monthly_limit_minor),
        debt: result.policy?.debt_limit_minor == null ? '' : String(result.policy.debt_limit_minor),
      });
    } catch {
      toast.error('بارگذاری اطلاعات مالی پرسنل انجام نشد');
    }
  };

  useEffect(() => {
    let active = true;
    api.get('/products?active=true')
      .then((response) => {
        if (active) setProducts((response.data.products || []) as ProductOption[]);
      })
      .catch(() => {
        if (active) toast.error('بارگذاری فهرست محصولات برای قیمت پرسنلی انجام نشد');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    api.get('/employees')
      .then((response) => {
        if (!active) return;
        const list = (response.data.employees || []) as Employee[];
        setEmployees(list);
        setEmployeeId((current) => current || list[0]?.id || '');
      })
      .catch(() => {
        if (active) toast.error('بارگذاری فهرست کارکنان انجام نشد');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    api.get('/products?active=1')
      .then((response) => {
        if (active) setProducts((response.data.products || []) as Product[]);
      })
      .catch(() => {
        if (active) toast.error('بارگذاری فهرست محصولات انجام نشد');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!employeeId) return;
    let active = true;
    api.get('/employee-finance/' + employeeId)
      .then((response) => {
        if (!active) return;
        const result = response.data as Finance;
        setData(result);
        setPriceDrafts(Object.fromEntries(result.prices.map((price) => [price.product_id, {
          price_minor: price.price_minor == null ? '' : String(price.price_minor),
          is_free: price.is_free === 1,
        }])));
        setPolicy({
          enabled: result.policy?.enabled === 1,
          daily: result.policy?.daily_limit_minor == null ? '' : String(result.policy.daily_limit_minor),
          monthly: result.policy?.monthly_limit_minor == null ? '' : String(result.policy.monthly_limit_minor),
          debt: result.policy?.debt_limit_minor == null ? '' : String(result.policy.debt_limit_minor),
        });
      })
      .catch(() => {
        if (active) toast.error('بارگذاری اطلاعات مالی پرسنل انجام نشد');
      });
    return () => { active = false; };
  }, [employeeId]);

  const savePolicy = async () => {
    setSaving(true);
    try {
      const parse = (v: string) => v.trim() === '' ? null : Number(v);
      await api.put('/employee-finance/' + employeeId + '/policy', {
        enabled: policy.enabled,
        daily_limit_minor: parse(policy.daily),
        monthly_limit_minor: parse(policy.monthly),
        debt_limit_minor: parse(policy.debt),
      });
      toast.success('محدودیت‌های مصرف ذخیره شد');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ذخیره محدودیت‌ها انجام نشد');
    } finally { setSaving(false); }
  };

  const saveEmployeePrice = async (productId: string) => {
    const draft = priceDrafts[productId] || { price_minor: '', is_free: false };
    if (!draft.is_free && (!/^\\d+$/.test(draft.price_minor) || Number(draft.price_minor) < 0)) {
      toast.error('قیمت باید عدد صحیح و به واحد خرد پول باشد');
      return;
    }
    setSaving(true);
    try {
      await api.put('/employee-finance/' + employeeId + '/prices/' + productId, {
        is_free: draft.is_free,
        price_minor: draft.is_free ? null : Number(draft.price_minor),
      });
      toast.success('قیمت پرسنلی ذخیره شد');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ذخیره قیمت پرسنلی انجام نشد');
    } finally {
      setSaving(false);
    }
  };

  const removeEmployeePrice = async (productId: string) => {
    setSaving(true);
    try {
      await api.delete('/employee-finance/' + employeeId + '/prices/' + productId);
      toast.success('قیمت اختصاصی حذف شد؛ قیمت عادی محصول اعمال می‌شود');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'حذف قیمت اختصاصی انجام نشد');
    } finally {
      setSaving(false);
    }
  };

  const saveEmployeePrice = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!employeeId || !selectedProductId) return;
    setSaving(true);
    try {
      await api.put('/employee-finance/' + employeeId + '/prices/' + selectedProductId, {
        price_minor: employeePriceFree ? 0 : Number(employeePriceMinor),
        is_free: employeePriceFree,
      });
      toast.success('قیمت ویژه پرسنل ذخیره شد');
      setEmployeePriceMinor('');
      setEmployeePriceFree(false);
      await refreshFinance();
    } catch (error: unknown) {
      toast.error(
        (error as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'ذخیره قیمت ویژه انجام نشد',
      );
    } finally {
      setSaving(false);
    }
  };

  const removeEmployeePrice = async (productId: string) => {
    try {
      await api.delete('/employee-finance/' + employeeId + '/prices/' + productId);
      toast.success('قیمت ویژه حذف شد');
      await refreshFinance();
    } catch {
      toast.error('حذف قیمت ویژه انجام نشد');
    }
  };

  const addLedgerEntry = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/employee-finance/' + employeeId + '/ledger', {
        entry_type: ledger.entry_type,
        amount_minor: Number(ledger.amount_minor),
        note: ledger.note,
      });
      setLedger({ entry_type: 'payment', amount_minor: '', note: '' });
      toast.success('تراکنش ثبت شد');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ثبت تراکنش انجام نشد');
    } finally { setSaving(false); }
  };

  const savePayroll = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/employee-finance/' + employeeId + '/payroll', {
        period: payroll.period,
        base_salary_minor: Number(payroll.base || 0),
        allowances_minor: Number(payroll.allowances || 0),
        overtime_minor: Number(payroll.overtime || 0),
        bonus_minor: Number(payroll.bonus || 0),
        advance_minor: Number(payroll.advance || 0),
        deductions_minor: Number(payroll.deductions || 0),
        deduct_staff_debt: payroll.deductDebt,
      });
      toast.success('فیش حقوقی پیش‌نویس ذخیره شد');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ثبت حقوق انجام نشد');
    } finally { setSaving(false); }
  };

  const payPayroll = async (period: string) => {
    if (!window.confirm('پرداخت این فیش ثبت شود؟ این عملیات در دفتر حساب نیز ثبت می‌شود.')) return;
    try {
      await api.post('/employee-finance/' + employeeId + '/payroll/' + period + '/pay');
      toast.success('پرداخت حقوق ثبت شد');
      await refreshFinance();
    } catch (error: unknown) {
      toast.error((error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'پرداخت حقوق انجام نشد');
    }
  };

  const moneyLabel = (value: number | null | undefined) => Number(value || 0).toLocaleString('fa-IR');

  return (
    <div className="space-y-5" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold text-foreground">مالی و حقوق پرسنل</h1>
        <p className="mt-1 text-sm text-muted-foreground">سقف مصرف، دفتر بدهی و فیش حقوقی کارکنان</p>
      </div>
      <section className="rounded-xl border border-border bg-card p-4 space-y-3">
        <label className={labelClass}>انتخاب کارمند</label>
        <select className={inputClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">انتخاب کنید</option>
          {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.first_name} {employee.last_name} — {employee.employee_number}</option>)}
        </select>
        {data && <div className="rounded-lg bg-muted p-3"><span className="text-sm text-muted-foreground">مانده حساب (واحد خرد پول فروشگاه)</span><div className="text-2xl font-bold tabular-nums">{moneyLabel(data.balance?.balance_minor)}</div></div>}
      </section>
      {employeeId && <>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h2 className="font-semibold">محدودیت سفارش پرسنلی</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={policy.enabled} onChange={(e) => setPolicy({ ...policy, enabled: e.target.checked })} /> سفارش پرسنلی فعال باشد</label>
          <p className="text-xs text-muted-foreground">مبالغ را به کوچک‌ترین واحد پول فروشگاه وارد کنید. خالی گذاشتن هر سقف یعنی بدون محدودیت برای همان مورد.</p>
          <div className="grid gap-3 md:grid-cols-3">
            <label><span className={labelClass}>سقف روزانه</span><input className={inputClass} inputMode="numeric" value={policy.daily} onChange={(e) => setPolicy({ ...policy, daily: e.target.value })} /></label>
            <label><span className={labelClass}>سقف ماهانه</span><input className={inputClass} inputMode="numeric" value={policy.monthly} onChange={(e) => setPolicy({ ...policy, monthly: e.target.value })} /></label>
            <label><span className={labelClass}>سقف بدهی</span><input className={inputClass} inputMode="numeric" value={policy.debt} onChange={(e) => setPolicy({ ...policy, debt: e.target.value })} /></label>
          </div>
          <button disabled={saving} onClick={() => void savePolicy()} className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">ذخیره محدودیت‌ها</button>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div>
            <h2 className="font-semibold">قیمت اختصاصی محصولات برای این کارمند</h2>
            <p className="mt-1 text-xs text-muted-foreground">قیمت را به کوچک‌ترین واحد پول فروشگاه وارد کن. اگر قیمت اختصاصی ثبت نکنی، قیمت عادی محصول اعمال می‌شود.</p>
          </div>
          <div className="space-y-3">
            {products.map((product) => {
              const draft = priceDrafts[product.id] || { price_minor: '', is_free: false };
              const hasCustomPrice = data?.prices.some((price) => price.product_id === product.id) || false;
              return (
                <div key={product.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_140px_auto_auto] sm:items-center">
                  <span className="text-sm font-medium">{product.name}</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    aria-label={'قیمت پرسنلی ' + product.name}
                    disabled={draft.is_free || saving}
                    className={inputClass}
                    placeholder="قیمت اختصاصی"
                    value={draft.price_minor}
                    onChange={(event) => setPriceDrafts((current) => ({
                      ...current,
                      [product.id]: { ...draft, price_minor: event.target.value },
                    }))}
                  />
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={draft.is_free}
                      disabled={saving}
                      onChange={(event) => setPriceDrafts((current) => ({
                        ...current,
                        [product.id]: { ...draft, is_free: event.target.checked },
                      }))}
                    />
                    رایگان
                  </label>
                  <div className="flex gap-2">
                    <button type="button" disabled={saving} onClick={() => void saveEmployeePrice(product.id)} className="rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50">ذخیره</button>
                    {hasCustomPrice && <button type="button" disabled={saving} onClick={() => void removeEmployeePrice(product.id)} className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-50">حذف</button>}
                  </div>
                </div>
              );
            })}
            {products.length === 0 && <p className="text-sm text-muted-foreground">محصول فعالی برای تنظیم قیمت وجود ندارد.</p>}
          </div>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h2 className="font-semibold">قیمت ویژه محصولات برای پرسنل</h2>
          <p className="text-xs text-muted-foreground">
            این قیمت فقط هنگام ثبت سفارش برای همین کارمند در صندوق اعمال می‌شود.
            مبلغ را به کوچک‌ترین واحد پول فروشگاه وارد کنید.
          </p>
          <form onSubmit={saveEmployeePrice} className="grid gap-3 md:grid-cols-3">
            <label>
              <span className={labelClass}>محصول</span>
              <select
                required
                className={inputClass}
                value={selectedProductId}
                onChange={(event) => setSelectedProductId(event.target.value)}
              >
                <option value="">انتخاب محصول</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}{product.sku ? ' — ' + product.sku : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>قیمت ویژه</span>
              <input
                type="number"
                min="0"
                required={!employeePriceFree}
                disabled={employeePriceFree}
                className={inputClass}
                value={employeePriceMinor}
                onChange={(event) => setEmployeePriceMinor(event.target.value)}
              />
            </label>
            <div className="flex items-end gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={employeePriceFree}
                  onChange={(event) => setEmployeePriceFree(event.target.checked)}
                />
                رایگان
              </label>
              <button
                disabled={saving || !selectedProductId || (!employeePriceFree && !employeePriceMinor)}
                className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
              >
                ذخیره قیمت
              </button>
            </div>
          </form>
          <div className="space-y-2">
            {data?.prices.map((price) => {
              const product = products.find((item) => item.id === price.product_id);
              return (
                <div
                  key={price.product_id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm"
                >
                  <span>
                    {product?.name || price.product_id}
                    <span className="ms-2 text-muted-foreground">
                      {price.is_free ? 'رایگان' : moneyLabel(price.price_minor)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeEmployeePrice(price.product_id)}
                    className="rounded-lg border border-border px-3 py-1.5"
                  >
                    حذف
                  </button>
                </div>
              );
            })}
          </div>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h2 className="font-semibold">ثبت در دفتر حساب</h2>
          <form onSubmit={addLedgerEntry} className="grid gap-3 md:grid-cols-4">
            <select className={inputClass} value={ledger.entry_type} onChange={(e) => setLedger({ ...ledger, entry_type: e.target.value })}>
              <option value="consumption">ثبت مصرف پرسنلی</option><option value="payment">پرداخت / تسویه بدهی</option><option value="adjustment_debit">افزایش بدهی</option><option value="adjustment_credit">کاهش بدهی</option>
            </select>
            <input required min="1" type="number" className={inputClass} placeholder="مبلغ به واحد خرد پول" value={ledger.amount_minor} onChange={(e) => setLedger({ ...ledger, amount_minor: e.target.value })} />
            <input className={inputClass} placeholder="توضیحات" value={ledger.note} onChange={(e) => setLedger({ ...ledger, note: e.target.value })} />
            <button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">ثبت تراکنش</button>
          </form>
          <div className="space-y-2">{data?.ledger.map((entry) => <div key={entry.id} className="flex flex-wrap justify-between gap-2 border-b border-border py-2 text-sm"><span>{entry.note || entry.entry_type} <span className="text-muted-foreground">{new Date(entry.created_at).toLocaleString('fa-IR')}</span></span><strong className="tabular-nums">{moneyLabel(entry.amount_minor)}</strong></div>)}</div>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h2 className="font-semibold">حقوق و دستمزد</h2>
          <form onSubmit={savePayroll} className="grid gap-3 md:grid-cols-3">
            <label><span className={labelClass}>دوره</span><input required type="month" className={inputClass} value={payroll.period} onChange={(e) => setPayroll({ ...payroll, period: e.target.value })} /></label>
            {([['base','حقوق پایه'],['allowances','مزایا'],['overtime','اضافه‌کاری'],['bonus','پاداش'],['advance','مساعده'],['deductions','کسورات']] as const).map(([key,title]) => <label key={key}><span className={labelClass}>{title}</span><input type="number" min="0" className={inputClass} value={payroll[key]} onChange={(e) => setPayroll({ ...payroll, [key]: e.target.value })} /></label>)}
            <label className="flex items-center gap-2 text-sm md:col-span-3"><input type="checkbox" checked={payroll.deductDebt} onChange={(e) => setPayroll({ ...payroll, deductDebt: e.target.checked })} /> کسر بدهی سفارش‌های پرسنلی از حقوق (تا سقف بدهی موجود)</label>
            <button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">ذخیره پیش‌نویس فیش</button>
          </form>
          <div className="space-y-2">{data?.payroll.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm"><span>{item.period} — خالص: <strong>{moneyLabel(item.net_salary_minor)}</strong> — {item.status === 'paid' ? 'پرداخت شده' : 'پیش‌نویس'}</span>{item.status === 'draft' && <button onClick={() => void payPayroll(item.period)} className="rounded-lg border border-border px-3 py-1.5">ثبت پرداخت</button>}</div>)}</div>
        </section>
      </>}

    </div>
  );
}
