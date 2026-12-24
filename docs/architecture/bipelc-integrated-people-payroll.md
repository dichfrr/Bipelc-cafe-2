# Bipelc Cafe — Integrated People, Staff Orders, and Payroll

Status: implementation plan for the next bundled release. The current 3.14.15 release remains the stable baseline.

## Release rule

Ship the employee directory completion, staff-order workflow, employee ledger, configurable limits/pricing, payroll, and product-facing rebrand/link cleanup together in one release. Do not publish partial feature releases. Keep new workflows behind an owner-controlled feature flag until all migration, permissions, backup/restore, POS, accounting, and Windows updater tests pass.

## Employee identity and directory

- Employee records are separate from POS authentication users; staff do not need a login.

- Retain employee number, legal/display names, contact details, emergency contact, job/department, employment status, hire/termination dates, notes, contracts, bank details, and audit history.

- Restrict salary, contract, bank and payroll fields to explicitly authorized managers. Mask bank/card/IBAN values by default; encrypt sensitive values at rest with the existing supported OS-backed secret mechanism.

- Do not silently convert an employee record into a POS user.

## Staff orders

- Cashier is the only ordering operator. In POS, cashier chooses Staff order instead of a table, then selects the employee.

- Reuse the normal cart, modifiers, kitchen/bar routing, recipes, inventory consumption, receipt/order history and cancellation permissions.

- Apply employee-specific item pricing: regular price, fixed staff price, percentage/amount discount, or free. Snapshot the applied pricing rule and all calculated amounts onto order items.

- A staff order is not a cash/card receipt and must not be posted as an ordinary customer receivable.

- A free item has zero employee payable but still consumes stock and records its real recipe cost.

- Order submission, stock movement and employee-ledger debit must be atomic and idempotent. Cancellation/void must restore inventory through existing rules and append a matching ledger reversal; never delete posted financial entries.

## Employee limits and ledger

- Manager can enable/disable independently for each employee: outstanding-balance cap, daily spend cap, monthly spend cap. Each enabled cap has a manager-entered amount; disabling all means unlimited. No hard-coded monetary caps.

- Enforce limits on the server in the same transaction as order posting. Show current balance and remaining allowances to the cashier. Any manager override requires a permission, reason, and audit record.

- Daily means post each staff order to the employee's ledger on the configured business date; it does not mean pay salary daily.

- Ledger is append-only: order debits, reversals, payroll settlements and authorized adjustments are separately recorded and traceable. Daily/monthly spend calculations must exclude voided/reversed amounts according to a documented policy and use the tenant's configured business timezone.

- Preserve regular menu value, staff discount, employee payable and stock/recipe cost as separate figures.

## Contracts and payroll

- Version contracts so historical payroll periods are never rewritten by later edits.

- Support salary basis/pay period, contract dates, allowances, overtime, bonuses, advances, permitted deductions, payment details, payroll periods, review, approval, payment, payslips and immutable close.

- At payroll close, deduct the approved outstanding staff-order balance as its own line from net pay and post a settlement to the employee ledger. Prevent duplicate payroll runs/payments and support partial settlement with audit trail.

- Closed/paid payroll periods are immutable; corrections go through later adjustment entries.

- Do not claim statutory accounting completeness until local employment, tax and accounting treatment has been specified and independently reviewed.

## Branding and links

- Product-facing name, logo, publisher text, descriptions, help/about/support copy, and visible labels should identify the product as **Bipelc Cafe** / **Bipelc Studio**. Remove user-visible FloCafe references from app screens and metadata where safe.

- Disable external website, community, feedback, donation, documentation, and support link actions in the application for now. Show them as unavailable or hide them; do not leave dead clickable controls.

- Preserve the in-app update mechanism and its required release endpoint; it is infrastructure, not a user-facing external link. Its publish target must be this Bipelc Cafe repository.

- Preserve the installed app's stable identifiers (appId, executable/data directory identifiers, database location, and package identity where changing them would break upgrades or data continuity). Do not rename internal identifiers blindly.

- This repository is a fork under the upstream MIT license. Keep the upstream LICENSE and required copyright/attribution notices intact; changing legal attribution is not a branding task and would violate the license. User-facing product branding can still be fully Bipelc.

- Do not change upstream source files merely to erase every historical/internal occurrence of FloCafe where that would break attribution, migrations, identifiers, compatibility, or technical references.

## Delivery and acceptance gates

1. Inspect and document the existing employee API/migration, POS order creation and cancellation transactions, stock movement ledger, RBAC, backup/restore, currency precision, tenant timezone and update flow.

2. Add append-only migrations for staff pricing, policies, ledger, contracts and payroll. Verify upgrade from 3.14.15 and backup/restore across the new schema.

3. Add API validation and server-side authorization; test idempotency, concurrent limit checks, reversals, partial settlements and immutable closed payroll.

4. Add cashier POS staff-order destination and manager screens for employee pricing/limits, ledger, contracts and payroll.

5. Add regression and end-to-end tests for free/discounted items, limit reached/override, cancelled orders, stock restoration, duplicate requests, payroll deduction and rollback/recovery.

6. Rebrand visible UI and disable external navigation while verifying the internal updater still finds and installs releases from this repository.

7. Run the complete required CI suite and test an installed Windows 3.14.15 client updating in place, preserving its SQLite data.

8. Publish one release only after all gates pass. Until then, do not ask the user to update.

