# Loaf & Ledger

*A personal finance app that turns your Philippine paycheck, daily spending, savings transfers,
and monthly budgets into clear numbers — stored privately on your own device.*

**Release:** `v0.3.1` (2026-12-03) · **Currency:** Philippine Peso (`₱` / PHP) · **Mode:** Local & private (single-user, self-hosted)

[Setup & User Guide](WALKTHROUGH.md) · [Technical Architecture](ARCHITECTURE.md) · [Backend Docs](backend/README.md) · [Changelog](CHANGELOGS.md)

---

## Why Loaf & Ledger?

Most budgeting apps treat every peso leaving your wallet the same way — whether you bought
groceries or moved money into savings. That makes it hard to tell what you actually spent,
how much you kept, and whether your totals add up.

Loaf & Ledger is built around four simple promises:

- **Built for Philippine paychecks:** See your take-home pay after 2025 SSS, PhilHealth,
  Pag-IBIG, and TRAIN income tax — whether you get paid weekly, every two weeks, monthly, or
  annually — and record a full payslip in one click.
- **Moving money isn't treated as spending:** Transferring ₱5,000 from payroll to your
  savings bank or GCash wallet moves your balances without inflating your expenses or skewing
  your savings rate.
- **Books that always add up:** Every transaction balances automatically behind the scenes,
  and nothing is silently erased — keeping your history trustworthy and exportable anytime.
- **Plain-language answers, zero cloud lock-in:** Your data stays on your machine with clear
  summaries, cash runway estimates, and straightforward insights instead of opaque guesses.

---

## Features at a glance

### Dashboard — *See where you stand*
Get an instant overview of money coming in, money going out, net cashflow, your overall net
worth, and how much you set aside through transfers. Paired trend charts, top expense categories,
and plain-language notes highlight what changed in the selected period.

### Salary & Payslips — *Know what survives to net*
Enter your gross pay for **weekly**, **fortnightly** (every two weeks), **monthly**, or
**annual** schedules to preview SSS, PhilHealth, Pag-IBIG, and BIR withholding deductions plus
each item's share of gross pay. Save salary profiles and post a payslip straight into your
ledger with one click.

### Accounts — *Every pocket, named*
Start immediately with 36 pre-configured Philippine accounts covering cash on hand, payroll and
savings banks, GCash, credit cards, income streams, spending categories, and statutory payroll
deductions. Add custom accounts via a clean pop-up form, track listing dates alongside period
activity and closing balances, archive old accounts safely, or download a **Trial Balance CSV**.

### Ledger — *Record cashflow simply or in detail*
Log everyday **Money in**, **Money out**, and **Transfer** entries with a quick two-account
form, or expand the multi-line entry grid when splitting bills or recording complex items.
Includes a continuous running cash balance across your full history, paginated browsing,
safe voiding, and CSV export.

### Budgets — *Monthly limits at a glance*
Set monthly spending caps on any expense category with optional short notes (`120` chars max),
track live **`% Spent`** and progress bars that shift from amber to red when limits are crossed,
and monitor your period starting fund with automatic carryover or manual overrides.

### Analytics — *The story your money tells*
Explore your finances through a four-part visual narrative:
1. **What came in:** A gross-to-net paycheck waterfall showing every deduction and ranked income sources.
2. **Where it went:** Ranked expenses compared with the previous period and a monthly category mix chart.
3. **What's left:** Cumulative cashflow, daily/weekly/monthly burn rate, and estimated cash runway in days.
4. **What it means:** Clear takeaways paired with the exact summary figures behind them.

### Welcome Hub & Personalization — *Tailored to how you work*
Reopen the **Welcome Hub** anytime to jump straight to any section, browse filterable release
changelogs, or review how the app works. Customize **Light**, **Dark**, or **System** themes,
**Comfortable** or **Compact** density, **Desktop / Tablet / Mobile** preview sizes,
accessibility options (font scale, high contrast, reduced motion), and safe backup, reset,
or data-cleanup tools in **Settings**.

---

## Getting started

> **Need full setup, first-time database initialization, or a guided tour?**
> Head straight to **[`WALKTHROUGH.md`](WALKTHROUGH.md)** — it covers clean setup, optional demo
> data loading, and a complete hands-on walkthrough of every screen.

### Quick summary

You only need **Python 3.12** (with [`uv`](https://github.com/astral-sh/uv) recommended) and
**Node.js 20+**.

1. **Start the backend API** (from `backend/`):
   ```bash
   cd backend
   uv sync --extra dev
   uv run alembic upgrade head
   uv run uvicorn app.main:app --reload
   ```
   *(If initializing a brand-new database for the first time, run the one-time clean chart
   setup in [`WALKTHROUGH.md`](WALKTHROUGH.md#clean-database-setup) before starting the server,
   or load sample activity with the [demo data guide](WALKTHROUGH.md#optional-demo-data).)*

2. **Start the web interface** (in a second terminal, from `frontend/`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

3. Open **http://localhost:5173** in your browser.

---

## Documentation

| Document | Purpose |
|---|---|
| [`WALKTHROUGH.md`](WALKTHROUGH.md) | Complete installation, clean database initialization, optional demo seed, and hands-on app tour. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Deep-dive technical documentation: design decisions, dual OLTP/OLAP architecture, API map, tax engine internals, tests, and repo layout. |
| [`backend/README.md`](backend/README.md) | Backend configuration, Alembic schema migrations, DuckDB warehouse operations, API behavior, and validation. |
| [`CHANGELOGS.md`](CHANGELOGS.md) | Versioned release notes and feature history. |

---

*Loaf & Ledger is licensed for personal use. Tax computations are planning-grade estimates
and must not be relied upon as official tax-filing advice.*
