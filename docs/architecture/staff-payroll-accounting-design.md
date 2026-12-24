# Staff, Staff Orders, and Payroll — Technical Design

Status: design proposal; no runtime behavior or database schema has been changed by this document.

## Product decisions
- Staff orders are created by the cashier from the existing POS. Staff do not need a software login.
- The cashier chooses Staff order instead of a table, then selects an active employee.
- Staff orders use the normal order, kitchen, recipe, inventory, and cancellation flows wherever applicable.
- Each employee has configurable staff prices/discounts per menu item, including a zero-price (free) rule.
- Staff order charges are posted to that employee's balance on the business day the order is placed.
- All staff-order limits are configurable by the manager per employee; there are no hard-coded mandatory limits. Independently enable/disable an overall outstanding-balance limit, a daily order-spend limit, and a monthly order-spend limit. Each enabled limit has a manager-defined amount. A new order is rejected if it breaches any enabled limit; any override must be permission-gated, require a reason, and be audited. If all limits are disabled, the employee has no staff-order limit.
- Payroll is a separate monthly/contractual settlement process. At payroll close, approved staff-order balance is deducted from net pay. Daily means daily posting to the employee ledger, not daily payment of salary.
- Staff order transactions must never silently become cash/card payments or ordinary unpaid customer receivables.

## Existing architecture discovered
- The app uses one local SQLite database (better-sqlite3) and an append-only, versioned migration registry in main/db.ts.
- Existing users are authentication identities with roles, passwords, and optional PINs. They are not a safe substitute for an employee directory because many employees will have no application login.
- Existing POS orders are stored in orders and order_items; bills/payment state is stored separately.
- The project already has staff/user administration, authorization, order audit, recipes, inventory deduction, backup/recovery, and POS UI infrastructure.

## Domain model proposal
Keep employee HR identity separate from login identities.

### employees
- id, employee_number (unique), first_name, last_name, display_name
- phone, email, address, emergency_contact (optional)
- job_title, department, employment_status
- start_date, end_date, notes
- created_at, updated_at, archived_at
- Optional nullable user_id only if a future employee also receives a software login. Do not require it.

### employee_contracts
- id, employee_id, contract_type, start_date, end_date
- base_salary, salary_period, currency
- pay_day / payroll schedule, working-time terms, status
- Versioned history: do not overwrite a contract that has already affected a closed payroll period.

### employee_bank_accounts
- id, employee_id, bank_name, account_holder, card_number, iban
- Encrypt sensitive values at rest using a managed OS-backed key (Electron safeStorage or an established project security abstraction); never log or expose full values in normal list views.
- Permission-gate reveal/edit/export operations and audit them. Mask values by default.

### employee_staff_order_policy
- employee_id, is_staff_ordering_enabled
- Independently configurable controls: `outstanding_balance_limit_enabled` + `outstanding_balance_limit_amount`; `daily_spend_limit_enabled` + `daily_spend_limit_amount`; `monthly_spend_limit_enabled` + `monthly_spend_limit_amount`.
- Manager can enable any combination, disable all limits, and edit each amount per employee from the management UI. No fixed defaults may silently impose a limit; newly created employee policies must make the chosen limit state explicit.
- Outstanding-balance limit is calculated from posted debits minus settlements and credits, not lifetime spend. Daily/monthly spend limits use staff orders within the configured business-day/month boundaries; specify whether cancelled/reversed orders are excluded from spend.
- Effective dates, currency, timezone/business-date basis, and actor/audit metadata must be stored.

### staff_item_prices
- employee_id or employee group, product_id, pricing_mode (fixed, discount_percent, discount_amount, free)
- value, effective_from, effective_to, is_active
- Snapshot the applied rule and computed price onto each order item at order creation so later menu/rule edits do not rewrite history.

### employee_account_ledger
Append-only financial ledger:
- id, employee_id, entry_type, amount, currency
- source_type, source_id (e.g. staff order, payroll settlement, manual adjustment)
- business_date, created_at, created_by_user_id
- description, reversal_of_id for corrections.
- Staff order debit is recorded once, idempotently, in the same database transaction as order creation.
- Corrections use reversal/credit entries; never edit or delete posted financial entries.

### Payroll
- payroll_periods: period dates, status (draft, review, approved, paid, void), totals, approver, timestamps.
- payroll_lines: employee, contract snapshot, gross pay, allowances, overtime, bonuses, advances, statutory/other deductions, staff-order deduction, net pay.
- payroll_payments: payment date, payment method/reference, amount, status, actor.
- Closed/paid periods are immutable; corrections happen through adjustment entries or a later period.

## POS staff-order flow
1. Cashier opens POS and selects Staff order (not a table).
2. Cashier searches and selects an active employee.
3. POS loads that employee's current eligibility, outstanding balance, each enabled limit and remaining allowance, and applicable item pricing.
4. Cashier adds products and modifiers using the normal cart.
5. Server recalculates prices and validates the limit; the client is never trusted for the final amount.
6. On successful submit, one database transaction creates the order, order-item price snapshots, inventory deductions, and employee-ledger debit.
7. Order is routed to the same kitchen/bar workflow as other orders.
8. Cancellation/void follows existing order permissions and inventory-restoration rules, and creates a matching ledger reversal. No silent deletion.
9. POS and employee profile show today's staff orders, outstanding balance, and remaining credit.

## Accounting and reporting rules
- Preserve separately: normal menu value, staff discount, employee payable amount, and recipe/stock cost snapshot.
- A free item has zero employee payable but still consumes stock and carries its real cost.
- Reports distinguish staff consumption from public customer sales; do not inflate cash/card receipts.
- Define the accounting treatment for staff discounts/free meals (discount expense, staff benefit, or another configured account) before claiming statutory accounting completeness.
- Daily ledger posting is not the same as salary payment. Payroll settlement deducts the approved outstanding amount and creates a settlement entry to close/reduce the employee balance.
- All amounts must use the app's established currency precision and money utilities; do not introduce ad-hoc float arithmetic.

## Permissions and audit
Add narrow permissions rather than reusing broad user-management permissions:
- employees.view, employees.create, employees.update, employees.archive
- employees.bank.view, employees.bank.manage
- staff_orders.create, staff_orders.price_policy.manage, staff_orders.limit_override
- payroll.view, payroll.manage, payroll.approve, payroll.pay
- employee_ledger.adjust

Cashiers may create staff orders and see only the minimum employee data needed for selection and credit validation. Bank details, contracts, salary, and payroll remain restricted to authorized managers/owners. Record actor, timestamp, reason, before/after values, and source references for sensitive changes.

## Delivery plan
### Phase 0 — verify and lock domain contracts
- Confirm business timezone/day-boundary behavior and currency precision.
- Inspect existing order types, bill/payment settlement, inventory cancellation, audit log, authorization, and backup/migration tests.
- Confirm manager-configurable per-employee limit controls (outstanding balance, daily spend, monthly spend), business timezone/day boundary, and whether cancelled/reversed orders count toward spend.
- Confirm payroll period cadence and which deductions are permitted under the applicable employment rules.

### Phase 1 — employee directory
- Add append-only DB migration and employee CRUD API.
- Add employee list/detail/create/edit/archive screens.
- Add contracts and bank details with masking, encryption, and permission tests.
- Keep existing login users and their role administration unchanged.

### Phase 2 — staff pricing and POS order destination
- Add employee pricing policies and manager-configurable per-employee limit controls (overall outstanding balance, daily spend, monthly spend), each independently switchable.
- Add Staff order destination in POS; cashier selects employee.
- Integrate with existing order creation, kitchen routing, inventory, and order audit.
- Add atomic ledger debit, cancellation reversal, idempotency, and limit enforcement.
- Add end-to-end tests for fixed price, percent discount, amount discount, free item, limit reached, cancellation, and duplicate submission.

### Phase 3 — employee account and daily close
- Add employee ledger and account statement.
- Add daily staff-consumption report and outstanding balance view.
- Add cash settlement support only if explicitly required; default behavior is payroll deduction.

### Phase 4 — payroll
- Add contract-based salary configuration, recurring allowances, one-off earnings/deductions, advances, and payroll periods.
- Calculate draft payroll with staff-order deduction separated as its own line.
- Add review/approval/payment workflow, printable payslip, and immutable close.
- Add regression tests for rounding, contract changes, reversals, partial payments, and closed periods.

### Phase 5 — integrated accounting
- Map sales, inventory cost, staff benefits, payroll, cash/bank, and liabilities to a coherent chart of accounts.
- Add journal entries and reconciliation only after accounting policy and local statutory requirements are agreed.
- Do not market the result as complete statutory accounting before this phase is implemented and independently validated.

## Release and data-safety gates
- Every schema change is a new migration; never rewrite a shipped migration.
- Preserve the existing SQLite file and app identity; take/verify pre-migration backups.
- Run targeted tests plus the project's required CI checks.
- Ship behind a feature flag or disabled-by-default setting until migration, POS, ledger, and rollback/recovery tests pass.
- Test the in-app updater with a real installed prior release before asking the café to rely on the feature.
- No production release may silently modify existing customer orders, historical bills, stock movements, or payroll records.