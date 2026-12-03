# Loaf & Ledger — Technical Architecture

*Technical reference covering design decisions, the dual-database OLTP/OLAP architecture,
tax engine internals, API surface, frontend design system, test verification, and repository layout.*

**Release:** `v0.3.1` (2026-12-03) · **Target:** Local, self-hosted, single-user, PHP (`₱`) only

For a high-level product overview, see [`README.md`](README.md). For setup steps and day-to-day
workflows, see [`WALKTHROUGH.md`](WALKTHROUGH.md). For backend operations and database migrations,
see [`backend/README.md`](backend/README.md). Release history is tracked in
[`CHANGELOGS.md`](CHANGELOGS.md).

---

## 1. Problem & motivation

Most budgeting apps store money as a flat list of categorized rows, which makes two things
structurally impossible: proving the books are internally consistent, and separating *moving*
money from *spending* it. Loaf & Ledger is scoped for a salaried worker in the Philippines who
wants to reason about **gross-to-net pay under PH statutory rules** while maintaining a real
double-entry ledger.

It runs **two databases on purpose**:
1. The write side is a normalized, constraint-enforced **double-entry journal** (OLTP)
   where every entry's debits equal its credits.
2. The read side is a physically separate **DuckDB star schema** (OLAP), kept in step
   via **write-through ETL** so analytics are never stale, and rebuildable from the journal
   at any time.

A strategy-pattern **tax engine** computes statutory payroll deductions under Philippine TRAIN
law and 2025 contribution schedules. Payslips post directly into the ledger as balanced
multi-line entries — gross credited to income, withholdings debited to statutory accounts, and
net take-home debited to the chosen deposit account.

---

## 2. Design decisions

Every architectural decision is evaluated against the requirements recorded in
[`CHANGELOGS.md`](CHANGELOGS.md):

| Area | Decision | Why |
|------|----------|-----|
| **Repo** | Monorepo: `backend/` + `frontend/` | Atomic cross-stack changes for a solo build; JS workspaces add needless complexity across a Python backend. |
| **Write model** | **Double-entry journal** — balanced debit/credit lines against a PH chart of accounts | Makes the books provable: trial balances tie, and internal transfers between assets/liabilities are structurally distinct from spending. A payslip becomes *one* multi-line journal entry instead of disconnected rows. |
| **The balance invariant** | Enforced in one service (`services/journal.py`), re-checked by `integrity_check()` | `SUM(debit) = SUM(credit)` spans rows across lines, which standard portable SQL table `CHECK` constraints cannot enforce. One writer owns it; per-line `CHECK`s cover single-row constraints (non-negative, single-sided, non-zero). |
| **Read model** | Dedicated **DuckDB star schema** (`warehouse.duckdb`), never OLTP tables | The stores serve distinct workloads: OLTP handles atomic ACID entries; OLAP answers multi-month multidimensional aggregations in a single columnar scan without Python loop overhead. |
| **Store synchronization** | **Write-through ETL** on every mutation, plus in-process & CLI rebuild | New ledger entries are queryable in analytics before the HTTP response returns — zero refresh lag. On warehouse failure, the store marks itself stale and reports drift via `/warehouse/status` without failing the ledger write (OLTP is system of record). |
| **Tax engine** | Strategy interface (`TaxRule`) + versioned regional rules | Bracket logic lives in expressive, tested code; statutory parameters live in modular region definitions (`app/tax/regions/ph.py`). The registry allows additional jurisdictions without modifying callers. |
| **Currency** | **PHP only** — no stored currency columns | Storing multiple currencies and converting on every read created a hot-path performance tax for a domestic user. A single constant (`models.base.CURRENCY`) marks the extension seam. |
| **Timestamps** | Single non-null `occurred_at` datetime | Collapsed legacy `occurred_on` date and nullable `occurred_time` into a single UTC datetime, eliminating `time or time.min` coalesce hacks and timezone drift across date boundaries. |
| **Deletes & Auditability** | **Soft deletes**: entries voided, accounts archived | Erasing historical ledger rows destroys auditability. Accounts with historical postings are archived (`archived_at`) rather than dropped, preserving historical journal lines. |
| **Color & Accessibility** | CVD-validated 8-slot categorical palette | Validated with colour-vision deficiency simulation on both light and dark themes (light: CVD $\Delta E$ 9.1 / normal 19.6; dark: CVD $\Delta E$ 8.4 / normal 19.3). Semantic financial roles (credit, debit, good, warn) are reserved and never cycled into series colors. |
| **Auth** | None (single implicit user) | Scoped as a personal, local, self-hosted tool. User models retain foreign-key relationships and `APP_PASSWORD` reserves a config seam without requiring a schema overhaul. |
| **Insights** | Deterministic rule-based heuristics | Transparent, explainable, and verifiable by hand (`services/insights.py`). No external AI dependencies or statistical black boxes for financial advice. |
| **Frontend state** | TanStack Query (server state) + Zustand (section periods & UI preferences) | Read-heavy and cache-friendly. Zustand persists independent Dashboard, Accounts, and Analytics periods plus appearance/accessibility preferences. Query hooks receive explicit date bounds; Budgets uses the current month and Ledger paginates across all dates. |
| **Datastores** | SQLite (dev) / PostgreSQL (prod) for OLTP; DuckDB for OLAP | Zero-configuration local startup with SQLite; production keeps indexable `JSONB` via SQLAlchemy `JSONVariant`. `DATABASE_URL` and `WAREHOUSE_PATH` configure each datastore independently. |

---

## 3. Dual-database architecture

Two stores, two jobs. The synchronous write-through ETL arrow between them forms the backbone
of the system.

```text
        ┌───────────────────── frontend/ (Vite + React + TS) ─────────────────────┐
        │  Zustand { periods by section, theme, UI & accessibility preferences }  │
        │  TanStack Query hooks ───────────────▶  /api/v1/*                        │
        └────────────────────────────────────┬────────────────────────────────────┘
                                             │ (Vite dev proxy)
        ┌────────────────────────────────────▼───────────────── backend/ (FastAPI) ┐
        │                                                                          │
        │   WRITE PATH                              READ PATH                      │
        │   ──────────                              ─────────                      │
        │   routers/{accounts,payees,ledger,        routers/{analytics,dashboard,   │
        │            salary,budgets,system}                  budgets,system}       │
        │        │                                       │                         │
        │        ▼                                       ▼                         │
        │   services/journal.py  ← the balance      warehouse/queries.py           │
        │        │  invariant lives here                 │                         │
        │        ▼                                       │                         │
        │   ┌──────────────────┐   write-through   ┌─────▼──────────────────┐      │
        │   │  OLTP (SQLite /  │──── ETL, in the ──▶│  OLAP (DuckDB)         │      │
        │   │  PostgreSQL)     │     same request   │  warehouse.duckdb      │      │
        │   │                  │                    │                        │      │
        │   │ accounts         │◀─── rebuild_all ───│ dim_date · dim_account │      │
        │   │ payees           │     (CLI or POST)  │ dim_payee · dim_source │      │
        │   │ journal_entries  │                    │ fact_ledger_line       │      │
        │   │ journal_lines    │                    │ fact_payslip_item      │      │
        │   │ budgets · salary │                    │ agg_monthly_account    │      │
        │   │ fund_overrides   │                    │ agg_daily_cashflow     │      │
        │   │ SYSTEM OF RECORD │                    │ DERIVED — safe to drop │      │
        │   └──────────────────┘                    └────────────────────────┘      │
        └──────────────────────────────────────────────────────────────────────────┘
              Alembic migrations                        DDL applied on connect
```

### Write-through ETL vs. batch jobs

Batch-scheduled warehouses introduce data lag: a salary or expense just recorded would be
missing from analytics until the next batch run. Loaf & Ledger avoids lag by invoking
`etl.apply_entry()` (via `etl.safe_apply_entry()`) within the same request lifecycle as the
ledger write:
- Upserts the entry's fact rows in `fact_ledger_line` using a deterministic delete-and-reinsert path.
- Recalculates affected monthly account rollups (`agg_monthly_account`) and daily cashflows (`agg_daily_cashflow`).
- Edits, voids, and replays follow the exact same idempotent path.
- Salary profile creation, activation, and deletion synchronize `fact_payslip_item` via `etl.safe_apply_payslip()`.

### Resilience & failure isolation

OLTP is the system of record. Warehouse write operations are wrapped in safe exception handling:
if DuckDB writes fail (for example, due to a temporary file lock), the error is logged, the
warehouse is flagged stale in `etl_watermark`, and the ledger transaction still commits.
- `GET /api/v1/warehouse/status` compares OLTP line counts against OLAP fact counts, reporting `drift` and running `journal.integrity_check()`.
- When drift is detected, the UI displays an actionable **Rebuild warehouse** banner.
- `POST /api/v1/warehouse/rebuild` truncates mutable dimensions, facts, and rollups and reloads from OLTP in-process without downtime.
- CLI reload (`uv run python -m app.warehouse.rebuild`) performs the same rebuild offline when the API server is stopped.

### Warehouse star schema & grain

The DuckDB OLAP warehouse models financial history across four dimensions, two facts, two
materialized rollups, and a watermark status table (`app/warehouse/ddl.py`):

| Table | Type | Role & Grain |
|---|---|---|
| `dim_date` | Dimension | Static generated calendar day dimension (`2020-01-01` to `2035-12-31`: `date_key`, `year`, `quarter`, `month`, `month_key`, `day_of_week`, `iso_week`, `is_weekend`, `is_month_end`). Preserved across rebuilds. |
| `dim_account` | Dimension | Denormalized chart of accounts (`code`, `name`, `type`, `subtype`, `is_statutory`, `normal_balance`, `flow_class`, `is_active`). |
| `dim_payee` | Dimension | Payees (`payee_key`, `payee_id`, `name`). |
| `dim_source` | Dimension | Static entry provenance lookup (`manual`, `payslip`, `opening`, `transfer`, `import`). Preserved across rebuilds. |
| `fact_ledger_line` | Fact | Atomic fact: **one journal line**. Stores `debit`, `credit`, `signed_amount`, `amount`, and `is_transfer`. |
| `fact_payslip_item` | Fact | One line-item of a saved statutory salary breakdown (`gross`, `tax`, `social`, `net`), carrying both period and annual amounts plus `is_active`. Powers the gross-to-net waterfall. |
| `agg_monthly_account` | Rollup | Monthly inflow, outflow, net amount, and entry count per account. Feeds stacked expense mix charts. |
| `agg_daily_cashflow` | Rollup | Daily inflows, outflows, net change, and cumulative running balance. |
| `etl_watermark` | Metadata | Tracks load timestamps, row counts, and `is_stale` state. |

> **The `is_transfer` flag:** During fact loading, an entry is classified as a transfer
> (`is_transfer = true`) when no line touches an `income` or `expense` account (all lines hit
> balance-sheet accounts: `asset`, `liability`, or `equity`). Analytical queries for income
> and expense automatically filter transfers out, ensuring moves between checking, savings, and
> e-wallets never distort spending or savings rates.

### Feature → endpoint map

All application routes are mounted under `API_PREFIX` (`/api/v1` by default), except `/health`:

| Module | Endpoints | Description |
|---|---|---|
| **Health** | `GET /health` | Service liveness check returning `status` and API `version`. |
| **Accounts** | `GET /accounts`<br>`POST /accounts`<br>`PATCH /accounts/{id}`<br>`DELETE /accounts/{id}`<br>`GET /accounts/balances` | Chart of accounts CRUD (including `created_at` listing timestamps), soft archiving (`DELETE`), and period debit/credit + closing normal-balance aggregation. |
| **Payees** | `GET /payees`<br>`POST /payees` | Payee directory for transaction tagging. |
| **F1 Salary** | `POST /salary/calculate`<br>`GET /salary/profiles`<br>`GET /salary/profiles/active`<br>`POST /salary/profiles`<br>`POST /salary/profiles/{id}/activate`<br>`DELETE /salary/profiles/{id}`<br>**`POST /salary/profiles/{id}/post`** | Gross-to-net tax calculation (`weekly`, `fortnightly`, `monthly`, `annual`), profile management, active-flag warehouse sync, and **one-click idempotent payslip posting** to the journal. |
| **F2 Ledger** | `GET /ledger/entries`<br>`GET /ledger/entries/page`<br>`POST /ledger/entries`<br>`GET /ledger/entries/{id}`<br>`PATCH /ledger/entries/{id}`<br>`DELETE /ledger/entries/{id}`<br>`POST /ledger/entries/simple` | Complete journal CRUD, soft-voiding (`DELETE`), paginated history with running `cash_balance`, and two-line quick entry posting. |
| **F3 Analytics** | `GET /analytics/overview`<br>`GET /analytics/monthly`<br>`GET /analytics/monthly-by-account`<br>`GET /analytics/running-balance`<br>`GET /analytics/earnings` | DuckDB OLAP queries: summary totals, stacked monthly mix, daily cashflow series, and payslip waterfall items. |
| **F4 Budgets** | `GET /budgets`<br>`POST /budgets`<br>`DELETE /budgets/{id}`<br>`GET /budgets/status`<br>`GET /budgets/fund`<br>`POST /budgets/fund`<br>`DELETE /budgets/fund` | Expense account budget limits with optional `description` (`<= 120` chars), multi-month period status, and initial fund tracking with carryover/overrides. |
| **F5 Export** | `GET /export/ledger.csv`<br>`GET /export/trial-balance.csv` | Streamed CSVs: granular journal lines (`ledger.csv`) and verified debit/credit balance proofs (`trial-balance.csv`). |
| **F6 Dashboard** | `GET /dashboard/summary` | Windowed inflows/outflows, OLTP-derived closing net worth, top expense accounts, and deterministic insights. |
| **Warehouse** | `GET /warehouse/status`<br>`POST /warehouse/rebuild` | OLTP-to-OLAP drift checking, integrity verification, and in-process warehouse truncation and reload. |
| **System** | `GET /system/database`<br>`GET /system/database/preview/{table_name}`<br>`POST /system/reset-baseline`<br>`POST /system/seed-demo`<br>`POST /system/delete-data` | Live SQLite/DuckDB table counts, whitelisted row previews, automatic SQLite backups, 36-account baseline reset, demo seeding, and granular data deletion. |
| **Meta & User** | `GET /meta`<br>`GET /user`<br>`PATCH /user` | Instance configuration, modelled jurisdiction metadata, and user preferences. |

### Section date ranges, balances, and ledger pagination

- **Independent section periods:** Dashboard, Accounts, and Analytics maintain independent period controls in Zustand (`this_month`, `last_3m`, `ytd`, `all`). Monthly analytics accept inclusive `start`/`end` dates, filter before grouping, and include empty calendar months. Explicit `start`/`end` bounds override the legacy `months` parameter (`1–36`); omitting both returns complete history. Daily running-balance responses fill empty calendar days and carry forward the prior balance.
- **Activity vs. closing balance:** `GET /accounts/balances?start=YYYY-MM-DD&end=YYYY-MM-DD` returns period debit/credit activity within `[start, end]` alongside all-history closing balances through `end`. Legacy unfiltered and `as_of` timestamp requests remain supported.
- **Pre-pagination running cash balance:** `GET /ledger/entries/page?page=1&page_size=10` (`page_size` accepts `1–100`) returns `items`, `total`, `posted_total`, `page`, and `page_size`. Each item carries `cash_balance` computed via window function before pagination across all non-voided asset postings, including archived accounts, ordered newest first by `(occurred_at, id)`.

---

## 4. Tax engine & payslip posting

The tax engine (`app/tax/`) implements a strategy interface (`TaxRule`) in `app/tax/engine.py`:

```python
def compute_annual(self, gross_annual: Decimal, year: int) -> Breakdown: ...
```

Inputs are normalized by `pay_period` using `PERIOD_FACTORS` (`weekly: 52`, `fortnightly: 26`,
`monthly: 12`, `annual: 1`) and converted back to periodic figures via `Breakdown.to_dict()`.

### Philippine 2025 statutory schedule (`app/tax/regions/ph.py`)

```text
compute(gross, pay_period) ─▶ annualize ─▶ PH monthly schedules (×12) & TRAIN brackets ─▶ Breakdown ─▶ post_payslip() ─▶ journal
```

Monthly employee contributions are evaluated on `gross_monthly = gross_annual / 12`, clamped to
statutory floors/ceilings, and annualized (`× 12`):
- **SSS:** 5% employee rate on Monthly Salary Credit clamped to `₱5,000–₱35,000/month` (`₱250–₱1,750/month`).
- **PhilHealth:** 2.5% employee share (half of 5% premium) on salary clamped to `₱10,000–₱100,000/month` (`₱250–₱2,500/month`).
- **Pag-IBIG:** 1% if `gross_monthly <= ₱1,500`, otherwise 2%, capped at `₱10,000/month` fund salary (`₱200/month` max).
- **Income tax (BIR TRAIN):** Progressive annual marginal brackets (`0%` up to `₱250k`, `15%` to `₱400k`, `20%` to `₱800k`, `25%` to `₱2M`, `30%` to `₱8M`, `35%` above `₱8M`) applied to `gross_annual - social`.

### Statutory payroll invariants

1. **Mandatory contributions precede income tax:** SSS, PhilHealth, and Pag-IBIG are computed first and subtracted from gross income before progressive TRAIN tax brackets apply.
2. **Floor effects:** Below statutory contribution floors, flat contribution minimums produce a **regressive effective deduction rate** — a real-world statutory property verified by unit tests.
3. **Period-rounded reconciliation & immutable snapshots:** Periodic line items (`amount_period`) round individually to cents, and `net_period = gross_period - sum(period deductions)` ensures displayed calculator net pay and posted ledger deposits match to the cent. Saved breakdowns are persisted as JSON/JSONB snapshots so historical profiles survive later rule updates.

### Balanced multi-line payslip posting

When posting a saved profile (`POST /api/v1/salary/profiles/{id}/post`), `services/payslip.py`
generates one balanced multi-line journal entry (shown below for a `₱42,000.00` monthly salary
under 2025 rules):

```text
DR 6020 SSS                    1,750.00   (Statutory expense)
DR 6030 PhilHealth             1,050.00   (Statutory expense)
DR 6040 Pag-IBIG                 200.00   (Statutory expense)
DR 6010 Income tax (BIR)       3,008.33   (Statutory expense)
DR 1020 Bank — payroll        35,991.67   (Asset account receiving net pay)
                CR 4010 Base salary               42,000.00   (Gross income account)
─────────────────────────────────────────────────────────────────────────────
Total Debits: ₱42,000.00  |  Total Credits: ₱42,000.00  (✓ Balanced)
```

Posting is strictly **idempotent per profile**, enforced structurally by the unique constraint
`uq_entry_source_ref` on `(user_id, source, source_ref)` rather than a race-prone lookup alone.

---

## 5. Frontend architecture & design system

- **Navigation & layout:** Collapsible navigation rail (`Overview`, `Bookkeeping`, `Planning`, `System`) adapting to a compact icon rail on desktop/tablet and a bottom bar on mobile, paired with a sticky glassmorphic top header, **Viewport Presets** (`Responsive`, `Desktop 1440×900`, `Tablet Landscape 1024×768`, `Mobile 390×844`), CSS `@container` queries, and a quick-access **SettingsDrawer**.
- **Blue Ink design system:** Blue structural accents on cool paper/card surfaces, light/dark/system themes, monospaced tabular financial numerals, and alternating ledger rows (with `ledger--selectable` hover/active row styling for interactive lists).
- **Modal creation workflows (`Modal.tsx`):** Reusable accessible modal dialogs (`Escape` and backdrop dismissal) house **Add an account** on Accounts and **Add a budget** (with optional 120-char description and live character counter) on Budgets.
- **Contextual `InfoNote` popovers:** Explanatory guidance and architectural context sit inside hover/click/keyboard-focusable popovers so primary figures remain above the fold.
- **CVD-validated 8-slot categorical palette (`frontend/src/lib/chartColors.ts`):** Chart series hues are assigned in fixed slot order and never cycled; a ninth category folds into `"Other"`. Validated against the application's actual `--card-bg` surfaces across light (`#ffffff`: CVD $\Delta E$ 9.1, normal vision 19.6) and dark (`#151d2a`: CVD $\Delta E$ 8.4, normal vision 19.3) modes. Semantic financial colors (`credit`, `debit`, `good`, `warn`) remain reserved.

---

## 6. Verification & test suite

The test suite validates financial correctness, OLTP/OLAP synchronization, migration safety,
and section behaviors using isolated temporary SQLite and DuckDB instances:

- **Unit tests (`backend/tests/unit/`):**
  - `test_journal.py`: Invariant validation (unbalanced, single-line, zero-amount, negative, archived-account, and two-sided lines rejected; `simple_entry` opposing lines; soft voiding; `integrity_check`).
  - `test_balances.py`: Normal-balance arithmetic per account type, trial balance equality, and verification that demo data never overdraws asset accounts.
  - `test_payslip.py`: Payslip posting balance, statutory account mapping, and idempotent re-posting prevention.
  - `test_tax_engine.py`: TRAIN progressive brackets, 2025 PH contribution schedules/caps, floor regressive effective-rate property, and weekly/fortnightly/monthly periodic alignment.
  - `test_budget_periods.py`: Calendar period math, date boundary clamping, and year-rollover transitions.
- **Integration tests (`backend/tests/integration/`):**
  - `test_warehouse_sync.py`: Synchronous write-through ETL for postings, edits, voids, and cross-month moves.
  - `test_warehouse_rebuild.py`: Proves full warehouse truncate-and-reload reproduces write-through data row-for-row.
  - `test_transfers.py`: Confirms internal transfers alter account balances without inflating expense totals or distorting savings rates.
  - `test_seed_cli.py`: Verifies clean DuckDB lock detection and remediation guidance when the API server holds the warehouse file.
  - `test_api.py`: End-to-end endpoint contracts, account `created_at` exposure, budget description roundtrip/length validation, and window-bounded savings rate calculation.
  - `test_section_behaviors.py`: Date-bound activity vs. closing balances, empty calendar periods, >36-month histories, weekly/fortnightly rounding/activation/posting, and pagination beyond 2,000 entries (including archived accounts and voided postings).
  - `test_salary_migration.py`: SQLite upgrade/downgrade across `0001` → `0003`, snapshot preservation, and downgrade guards for `weekly` and `fortnightly` profiles.
  - `test_system.py`: Live `/api/v1/system` OLTP/OLAP overview, whitelisted table row previews, 36-account baseline reset, demo seeding, and granular data deletion.

```bash
# Run the backend test suite (131 passed on 2026-12-03)
(cd backend && uv run pytest)        # or .venv/bin/pytest inside backend/

# Lint backend code
(cd backend && uv run ruff check .)  # or .venv/bin/ruff check . inside backend/

# Type-check and build the frontend production bundle
(cd frontend && npm run build)
```

SQLite migration execution is verified by automated tests against disposable databases;
PostgreSQL upgrade SQL is inspected but has not been executed against a live PostgreSQL server
(see [`backend/README.md`](backend/README.md#migrations)).

---

## 7. Limitations & roadmap

- **Single currency:** PHP (`₱`) is assumed throughout; amounts carry no currency columns. `models.base.CURRENCY` marks the extension seam.
- **Single jurisdiction:** Philippine statutory rules only (`PH`). The `TaxRule` registry enables additional regional rules in `app/tax/regions/`.
- **DuckDB single-writer lock:** DuckDB permits one writer process per file. While `uvicorn` holds the file lock, offline CLI seed/rebuild commands detect the lock, exit cleanly, and direct callers to `POST /api/v1/warehouse/rebuild`.
- **Line replacement on edit:** Amending a journal entry deletes and reinserts its line set rather than generating an immutable reversing entry. `journal_entries.reverses_id` reserves the seam for a future append-only mode.
- **Window-bounded savings rate:** Savings rate is defined strictly as `(income - expense) / income` over the active filter window.
- **Single-user deployment:** Authentication is omitted by design for local self-hosting; `APP_PASSWORD` reserves a configuration seam.

---

## 8. Project layout

```text
Loaf-and-Ledger/
├── backend/
│   ├── app/
│   │   ├── models/        account · base · budget · journal · payee · salary · user
│   │   ├── services/      balances · budgets · insights · journal · payslip · user
│   │   ├── warehouse/     ddl · engine · etl · queries · rebuild · status   (DuckDB OLAP)
│   │   ├── routers/       accounts · analytics · budgets · dashboard · export · ledger · meta · payees · salary · system · warehouse
│   │   ├── tax/           brackets · engine · models · regions/ph.py
│   │   ├── config.py · db.py · deps.py · main.py · schemas.py · seed.py
│   ├── migrations/
│   │   ├── env.py · script.py.mako
│   │   └── versions/      0001_initial_double_entry · 0002_fortnightly_pay_period · 0003_weekly_and_budget_desc
│   ├── tests/
│   │   ├── unit/          test_balances · test_budget_periods · test_journal · test_payslip · test_tax_engine
│   │   └── integration/   test_api · test_salary_migration · test_section_behaviors · test_seed_cli · test_system · test_transfers · test_warehouse_rebuild · test_warehouse_sync
│   ├── pyproject.toml · alembic.ini · .env.example · README.md
├── frontend/
│   ├── src/
│   │   ├── api/           queries
│   │   ├── components/    Brand · FilterBar · HighlightCard · Icons · InfoNote · Layout · Modal · Money · PeriodFilter · SettingsDrawer · WelcomeHub · Charts
│   │   ├── pages/         Accounts · Analytics · Budgets · Dashboard · Ledger · Salary · Settings
│   │   ├── store/         filters (Zustand section periods & UI preferences)
│   │   └── lib/           api · changelogData · chartColors · chartPlugins · chartSetup · format · types
│   ├── package.json · tsconfig.json · vite.config.ts
├── README.md · ARCHITECTURE.md · WALKTHROUGH.md · CHANGELOGS.md
```

---

*Loaf & Ledger is licensed for personal use. Tax computations are planning-grade estimates
and must not be relied upon as official tax-filing advice.*
