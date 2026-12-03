# Loaf & Ledger — Backend

FastAPI + SQLAlchemy for the double-entry journal, with DuckDB for analytics.
See the [project overview](../README.md), [technical architecture](../ARCHITECTURE.md),
and [walkthrough](../WALKTHROUGH.md).

## Local startup

Run backend commands **from `backend/`**: default relative paths (`loaf_ledger.db`,
`warehouse.duckdb`, and `.env`) resolve against the current working directory.

```bash
uv sync --extra dev            # install pinned dependencies (Python 3.12)
uv run alembic upgrade head    # apply OLTP schema migrations to head
uv run uvicorn app.main:app --reload
```

For a brand-new database, run [clean database setup](../WALKTHROUGH.md#clean-database-setup)
before starting the API to create the single user and 36 zero-balance accounts.
`uv run python -m app.seed` is an **optional demo loader** that populates sample balances
and financial activity when the journal is empty.

## Configuration

Settings load from environment variables or `.env` in `backend/`:

| Setting | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./loaf_ledger.db` | Source-of-truth journal database (`postgresql+psycopg://…` for PostgreSQL). |
| `WAREHOUSE_PATH` | `./warehouse.duckdb` | Derived DuckDB analytics store, separate from the journal. |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Allowed frontend origin for CORS. |
| `API_PREFIX` | `/api/v1` | URL prefix for application routers (`/health` remains unprefixed). |
| `DEFAULT_TAX_YEAR` | `2025` | Tax-rule year used when requests omit `tax_year`. |
| `APP_PASSWORD` | `""` | Reserved config seam for optional single-user auth (currently unused). |

## Migrations

Alembic updates the OLTP journal schema (`DATABASE_URL` selects SQLite or PostgreSQL);
DuckDB tables are initialized separately by `app/warehouse/`. Migrations alter schema only
and do not populate demo data or clear financial records.

```bash
uv run alembic current         # check the active revision
uv run alembic upgrade head    # upgrade schema to head (0003_weekly_and_budget_desc)
```

| Revision | Changes |
|---|---|
| `0001_initial_double_entry` | Users, accounts, payees, journal entries/lines, budgets, fund overrides, and salary profiles. |
| `0002_fortnightly` | Adds `FORTNIGHTLY` to PostgreSQL `payperiod` enum; widens SQLite `pay_period` column from 7 to 11 characters while preserving existing values and snapshots. |
| `0003_weekly_and_budget_desc` *(head)* | Adds `WEEKLY` to PostgreSQL `payperiod` enum and optional `budgets.description` (`String(120)`, nullable). |

**Downgrade rules & dialect notes:**
- Downgrading `0003_weekly_and_budget_desc` drops `budgets.description` and raises an error
  while any `salary_profiles` row has `pay_period = 'WEEKLY'`.
- Downgrading `0002_fortnightly` refuses to run while any `FORTNIGHTLY` profile remains.
- Activating another profile does **not** change existing profiles' saved `pay_period`; back
  up and remove or replace affected rows before downgrading.
- On PostgreSQL, downgrades recreate the earlier `payperiod` enum after checking for
  disallowed rows; on SQLite, `0002_fortnightly` downgrade restores the 7-character column
  length. Test downgrades against a database backup before running on live data.

## Warehouse operations

With the API running, use its open DuckDB connection:

```bash
curl -fsS http://localhost:8000/api/v1/warehouse/status
curl -fsS -X POST http://localhost:8000/api/v1/warehouse/rebuild
```

With the API stopped:

```bash
uv run python -m app.warehouse.rebuild
```

DuckDB permits one writer process per file, so offline seed/rebuild scripts exit cleanly
when the API server holds the lock. Rebuilding mirrors existing OLTP journal and salary
profile data; it does not reset the journal or load demo entries.

## Current API behavior

- **Accounts:** `/accounts` and `/accounts/balances` expose `created_at` timestamps.
  `/accounts/balances` returns selected-period debits/credits (`start`/`end`) alongside
  all-history closing balances through `end`, while continuing to support unfiltered and
  `as_of` requests.
- **Dashboard & Analytics:** Monthly and dashboard endpoints accept inclusive `start`/`end`
  date bounds (`start`/`end` override legacy `months` values `1–36`; omitting both returns
  complete history and includes empty calendar months). Daily running-balance responses fill
  empty days.
- **Ledger:** `/ledger/entries/page?page=1&page_size=10` (`page_size` `1–100`) returns
  `items`, `total`, `posted_total`, `page`, and `page_size`, with `cash_balance` computed
  before pagination across all non-voided asset history (including archived accounts).
  `/ledger/entries` supports optional filters including `include_voided=true`, `account_id`,
  `source`, and `limit` (default `500`, max `2000`).
- **Salary & 2025 PH schedules:** Accepts `weekly` (52/yr), `fortnightly` (26/yr),
  `monthly` (12/yr), and `annual` (1/yr) pay periods. `app/tax/regions/ph.py` evaluates
  2025 monthly schedules before annualizing (`× 12`) — SSS 5% on ₱5,000–₱35,000/mo,
  PhilHealth 2.5% on ₱10,000–₱100,000/mo, and Pag-IBIG 1% (`<= ₱1,500/mo`) or 2% capped at
  ₱10,000/mo — deducted prior to TRAIN progressive brackets. `POST /salary/profiles/{id}/activate`
  syncs active flags in OLTP and DuckDB; `POST /salary/profiles/{id}/post` is idempotent
  **per profile** via `(user_id, source, source_ref)`.
- **Budgets:** `/budgets` and `/budgets/status` accept and return an optional
  whitespace-trimmed `description` (up to `120` chars). APIs support `month`, `3m`, `ytd`,
  and `all` scopes (`anchor` optional), while the UI requests the current month.
- **System (`/api/v1/system`):** `GET /system/database` and
  `GET /system/database/preview/{table_name}` return OLTP/OLAP row counts, file sizes, backup
  metadata, and whitelisted table previews. `POST /system/reset-baseline`,
  `POST /system/seed-demo`, and `POST /system/delete-data` back up SQLite (for reset and
  deletes), update the journal, and synchronously rebuild DuckDB.
- **Soft deletes:** Normal UI and API deletions void journal entries or archive eligible
  accounts rather than erasing historical rows.

## Validation

```bash
uv run pytest
uv run ruff check .
```

Tests run against temporary SQLite and DuckDB databases isolated from working files. The
latest validation (2026-12-03) passed **131 backend tests** (including SQLite migration
upgrade/downgrade and guard coverage across `0001`–`0003` in
`tests/integration/test_salary_migration.py`) and `ruff check .`, alongside a clean frontend
`tsc -b && vite build`. PostgreSQL migration DDL has been inspected, while execution
against a live PostgreSQL server remains unverified.
