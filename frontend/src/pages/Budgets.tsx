import { useMemo, useState } from "react";
import {
  toBudgetScope,
  useAccounts,
  useBudgetFund,
  useBudgets,
  useBudgetStatus,
  useDeleteBudget,
  useResetBudgetFund,
  useRunningBalance,
  useSetBudgetFund,
  useUpsertBudget,
} from "@/api/queries";
import { LineChart } from "@/components/LineChart";
import { Modal } from "@/components/Modal";
import { Money } from "@/components/Money";
import { useChartPalette } from "@/lib/chartColors";
import { money, moneyShort, percent, shortDate } from "@/lib/format";
import { rangeBounds, timeRangeLabel } from "@/store/filters";
import type { BudgetStatus } from "@/lib/types";
import { InfoNote } from "@/components/InfoNote";

function UtilizationBar({ row }: { row: BudgetStatus }) {
  const pct = Math.min(Number(row.utilization), 1.5);
  const over = row.over_budget;
  return (
    <div className="util">
      <div
        className="util__track"
        title={percent(row.utilization, 1)}
        aria-label={`${percent(row.utilization, 1)} used`}
      >
        <div
          className={`util__fill ${over ? "util__fill--over" : ""}`}
          style={{ width: `${Math.min(pct, 1) * 100}%` }}
        />
        {over && <div className="util__over" style={{ width: `${Math.min(pct - 1, 0.5) * 100}%` }} />}
      </div>
    </div>
  );
}

function FundCard({ scope }: { scope: ReturnType<typeof toBudgetScope> }) {
  const { data: fund } = useBudgetFund(scope);
  const setFund = useSetBudgetFund();
  const resetFund = useResetBudgetFund();
  const [draft, setDraft] = useState("");

  return (
    <section className="card">
      <div className="card__head">
        <h3>
          Starting balance
          <InfoNote label="About the starting balance">
            <p>
              What you had going into this period. By default it's the cumulative net cash flow
              the day before it started — override it if your books began mid-stream.
            </p>
          </InfoNote>
        </h3>
        <span className="eyebrow">{fund?.is_override ? "You set this" : "Carried over"}</span>
      </div>
      <div className="card__body">
        <div className="stat__value">
          {fund ? <Money value={fund.amount} sign="credit" /> : <span className="muted">—</span>}
        </div>
        <form
          className="form-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft) setFund.mutate({ scope, amount: draft });
            setDraft("");
          }}
        >
          <label className="field">
            <span className="eyebrow">Override</span>
            <input
              type="number"
              step="0.01"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <button className="btn">Set</button>
          {fund?.is_override && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => resetFund.mutate({ scope })}
            >
              Reset
            </button>
          )}
        </form>
      </div>
    </section>
  );
}

export function Budgets() {
  const timeRange = "this_month" as const;
  const scope = toBudgetScope(timeRange);
  const { data: rows, isLoading } = useBudgetStatus(scope);
  const { data: budgets } = useBudgets();
  const { data: accounts } = useAccounts({ type: "expense" });
  const { data: balance } = useRunningBalance(rangeBounds(timeRange));
  const upsert = useUpsertBudget();
  const remove = useDeleteBudget();
  const palette = useChartPalette();

  const now = new Date();
  const [addOpen, setAddOpen] = useState(false);
  const [accountId, setAccountId] = useState<number | "">("");
  const [limit, setLimit] = useState("");
  const [description, setDescription] = useState("");

  const accountName = useMemo(() => {
    const map = new Map<number, string>();
    accounts?.forEach((a) => map.set(a.id, `${a.code} · ${a.name}`));
    return map;
  }, [accounts]);

  const totals = useMemo(() => {
    const limitSum = (rows ?? []).reduce((s, r) => s + Number(r.limit_amount), 0);
    const spentSum = (rows ?? []).reduce((s, r) => s + Number(r.spent), 0);
    return { limitSum, spentSum, over: (rows ?? []).filter((r) => r.over_budget).length };
  }, [rows]);

  const points = balance?.points ?? [];

  return (
    <div>
      <div className="page-head">
        <h1>
          Budgets
          <InfoNote label="About budgets" lead="Limits, and how close you are.">
            <p>
              A limit per expense account, per month. Spend is read from the warehouse over the
              selected period — the same figures the Ledger and Analytics show, never a second
              calculation that can disagree.
            </p>
          </InfoNote>
        </h1>
      </div>

      <section className="stat-grid" style={{ marginBottom: 20 }}>
        <div className="card stat">
          <span className="eyebrow">Budgeted for {timeRangeLabel(timeRange).toLowerCase()}</span>
          <div className="stat__value">
            <Money value={totals.limitSum.toFixed(2)} />
          </div>
        </div>
        <div className="card stat">
          <span className="eyebrow">Spent against it</span>
          <div className="stat__value">
            <Money value={totals.spentSum.toFixed(2)} sign="debit" />
          </div>
          <span className="stat__sub muted">
            {totals.limitSum > 0 ? percent(totals.spentSum / totals.limitSum, 0) : "—"} of the total
          </span>
        </div>
        <div className="card stat">
          <span className="eyebrow">Over budget</span>
          <div className={`stat__value fig ${totals.over ? "fig--debit" : ""}`}>{totals.over}</div>
          <span className="stat__sub muted">
            of {rows?.length ?? 0} tracked {rows?.length === 1 ? "account" : "accounts"}
          </span>
        </div>
      </section>

      <div className="grid" style={{ gap: 20 }}>
        <section className="card">
          <div className="card__head">
            <h3>How each budget is tracking</h3>
            <div className="card__head-actions">
              <span className="pill">{timeRangeLabel(timeRange)}</span>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setAddOpen(true)}
              >
                + Add a budget
              </button>
            </div>
          </div>
          <div className="card__body">
            {isLoading && <div className="empty">Adding up…</div>}
            {!isLoading && !rows?.length && (
              <div className="empty">No budgets set for this period yet.</div>
            )}
            {!!rows?.length && (
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Limit</th>
                    <th className="num">Spent</th>
                    <th className="num">% Spent</th>
                    <th className="num">Left</th>
                    <th className="col-util">Used</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.account_id}>
                      <td>
                        <div>
                          <span className="fig col-code">{r.account_code}</span> {r.account_name}
                        </div>
                        {r.description && <div className="entry-sub muted">{r.description}</div>}
                      </td>
                      <td className="num muted fig">{money(r.limit_amount)}</td>
                      <td className="num">
                        <Money value={r.spent} sign="debit" />
                      </td>
                      <td className="num">
                        <span className={`fig ${r.over_budget ? "fig--debit" : ""}`}>
                          {percent(r.utilization, 1)}
                        </span>
                      </td>
                      <td className="num">
                        <Money
                          value={r.remaining}
                          sign={Number(r.remaining) >= 0 ? "credit" : "debit"}
                        />
                      </td>
                      <td className="col-util">
                        <UtilizationBar row={r} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <div className="grid analytics-cols">
          <FundCard scope={scope} />

          <section className="card">
            <div className="card__head">
              <h3>Saved budgets</h3>
              <span className="eyebrow">All months</span>
            </div>
            <div className="card__body">
              {!budgets?.length ? (
                <div className="empty">No budgets saved yet.</div>
              ) : (
                <table className="ledger">
                  <tbody>
                    {budgets.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <div>{accountName.get(b.account_id) ?? `Account ${b.account_id}`}</div>
                          {b.description && <div className="entry-sub muted">{b.description}</div>}
                        </td>
                        <td className="muted fig">
                          {b.year}-{String(b.month).padStart(2, "0")}
                        </td>
                        <td className="num">
                          <Money value={b.limit_amount} />
                        </td>
                        <td className="num">
                          <button
                            className="btn btn--ghost btn--sm"
                            aria-label={`Delete budget for ${accountName.get(b.account_id) ?? b.account_id}`}
                            onClick={() => remove.mutate(b.id)}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </div>

        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Add a budget"
          subtitle="Expense accounts only"
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (accountId === "" || !limit) return;
              try {
                await upsert.mutateAsync({
                  account_id: Number(accountId),
                  year: now.getFullYear(),
                  month: now.getMonth() + 1,
                  limit_amount: limit,
                  description: description.trim() || null,
                });
                setAccountId("");
                setLimit("");
                setDescription("");
                setAddOpen(false);
              } catch {
                /* surfaced below */
              }
            }}
          >
            <label className="field">
              <span className="eyebrow">Account</span>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : "")}
                required
              >
                <option value="">Select…</option>
                {accounts?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="eyebrow">Monthly limit</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="0.00"
                required
              />
            </label>
            <label className="field">
              <div className="field__head">
                <span className="eyebrow">Short description</span>
                <span className="eyebrow fig">{description.length}/120</span>
              </div>
              <input
                type="text"
                maxLength={120}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note, e.g. Weekly wet market & pantry"
              />
            </label>
            {upsert.isError && <div className="empty empty--error">{String(upsert.error)}</div>}
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </button>
              <button className="btn btn--primary" disabled={upsert.isPending}>
                {upsert.isPending ? "Saving…" : "Set budget"}
              </button>
            </div>
          </form>
        </Modal>

        <section className="card">
          <div className="card__head">
            <h3>Running balance</h3>
            <span className="eyebrow">{timeRangeLabel(timeRange)}</span>
          </div>
          <div className="card__body">
            {points.length === 0 ? (
              <div className="empty">No entries in this range.</div>
            ) : (
              <LineChart
                labels={points.map((p) => shortDate(p.date))}
                series={[
                  {
                    label: "Balance",
                    color: palette.credit,
                    fill: true,
                    data: points.map((p) => Number(p.balance)),
                  },
                ]}
                valueFormatter={moneyShort}
                height={200}
                tooltipLabel={({ value, index }) => {
                  const p = points[index];
                  const lines = [`Balance: ${money(value)}`];
                  if (p) lines.push(`In ${money(p.income)} · Out ${money(p.expense)}`);
                  return lines;
                }}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
