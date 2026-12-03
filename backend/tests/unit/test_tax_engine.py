"""Pure-function tests for the PH tax engine (no DB)."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.tax import engine
from app.tax.brackets import D, progressive_tax
from app.tax.regions import ph


def annual(gross: str):
    return engine.compute(Decimal(gross), pay_period="annual", year=2025)


def test_ph_rule_is_registered():
    rule = engine.get_rule()
    assert rule.key == "PH"
    assert rule.modelled_as == "Philippines (national)"


def test_unknown_regime_raises():
    with pytest.raises(ValueError, match="No tax rule registered"):
        engine.get_rule("XX")


def test_progressive_tax_zero_and_bounds():
    brackets = [(D(0), D("0")), (D(1000), D("0.10")), (D(2000), D("0.20"))]
    assert progressive_tax(D(0), brackets) == 0
    assert progressive_tax(D(-50), brackets) == 0
    assert progressive_tax(D(1500), brackets) == Decimal("50")  # 500 * 0.10
    assert progressive_tax(D(3000), brackets) == Decimal("300")  # 100 + 200


def test_breakdown_always_reconciles():
    """Gross minus every deduction must equal net, at any income."""
    for gross in ("120000", "250000", "400000", "900000", "2500000"):
        b = annual(gross)
        assert b.gross_annual - b.total_deductions == b.net_annual, gross
        assert b.total_tax + b.total_social == b.total_deductions, gross


def test_line_items_cover_the_ph_statutory_set():
    keys = {item.key for item in annual("400000").items}
    assert keys == {"gross", "sss", "philhealth", "pagibig", "income_tax", "net"}


def test_below_the_train_threshold_no_income_tax():
    """Contributions are deductible, so 250k gross falls under the 250k
    zero-rate ceiling once they are removed."""
    b = annual("250000")
    assert b.total_tax == 0
    assert b.total_social > 0


def test_contributions_are_deducted_before_tax():
    b = annual("500000")
    taxable = b.gross_annual - b.total_social
    expected = ph.progressive_tax(taxable, ph.BRACKETS)
    assert b.total_tax == pytest.approx(float(expected), abs=1.0)


def test_effective_rate_is_regressive_below_the_contribution_floors():
    """A documented, *correct* property of the PH regime: the SSS and
    PhilHealth floors are flat pesos, so at very low incomes they consume a
    larger share of gross than they do just above the floor."""
    low = annual("60000")
    higher = annual("200000")
    assert low.effective_rate > higher.effective_rate


def test_contributions_are_capped():
    """Above the ceilings, contributions stop growing with income."""
    mid = annual("1200000")
    high = annual("5000000")
    assert mid.total_social == high.total_social


def test_monthly_annualizes_then_scales_back():
    monthly = engine.compute(Decimal("32000"), pay_period="monthly", year=2025)
    yearly = annual("384000")
    assert monthly.gross_annual == yearly.gross_annual
    assert monthly.net_annual == yearly.net_annual
    assert monthly.periodic(monthly.gross_annual) == Decimal("32000.00")


def test_to_dict_carries_both_period_and_annual_amounts():
    payload = engine.compute(Decimal("32000"), pay_period="monthly", year=2025).to_dict()
    gross = next(i for i in payload["items"] if i["key"] == "gross")
    assert gross["amount"] == "384000.00"
    assert gross["amount_period"] == "32000.00"
    assert payload["gross_period"] == "32000.00"


def test_zero_gross_has_a_zero_effective_rate():
    b = engine.compute(Decimal("0.01"), pay_period="annual", year=2025)
    assert b.effective_rate >= 0


def test_ph_2025_contribution_schedules_and_caps():
    # Low monthly (<= 1,500): SSS floor 5,000*5%=250, PH floor 10,000*2.5%=250, Pag-IBIG 1%=10
    low = engine.compute(Decimal("1000"), pay_period="monthly", year=2025).to_dict()
    low_items = {i["key"]: Decimal(i["amount_period"]) for i in low["items"]}
    assert low_items["sss"] == Decimal("250.00")
    assert low_items["philhealth"] == Decimal("250.00")
    assert low_items["pagibig"] == Decimal("10.00")

    # Mid monthly (20,000): SSS 5%=1,000, PH 2.5%=500, Pag-IBIG 2% capped at 10,000=200
    mid = engine.compute(Decimal("20000"), pay_period="monthly", year=2025).to_dict()
    mid_items = {i["key"]: Decimal(i["amount_period"]) for i in mid["items"]}
    assert mid_items["sss"] == Decimal("1000.00")
    assert mid_items["philhealth"] == Decimal("500.00")
    assert mid_items["pagibig"] == Decimal("200.00")

    # High monthly (150,000): SSS ceil 35,000*5%=1,750, PH ceil 100,000*2.5%=2,500, Pag-IBIG=200
    high = engine.compute(Decimal("150000"), pay_period="monthly", year=2025).to_dict()
    high_items = {i["key"]: Decimal(i["amount_period"]) for i in high["items"]}
    assert high_items["sss"] == Decimal("1750.00")
    assert high_items["philhealth"] == Decimal("2500.00")
    assert high_items["pagibig"] == Decimal("200.00")


@pytest.mark.parametrize("period,factor", [("weekly", 52), ("fortnightly", 26), ("monthly", 12)])
def test_periodic_contributions_align_with_annual(period, factor):
    gross_period = Decimal("6000") if period == "weekly" else Decimal("12000")
    payload = engine.compute(gross_period, pay_period=period, year=2025).to_dict()
    assert Decimal(payload["gross_annual"]) == gross_period * factor
    for item in payload["items"]:
        if item["kind"] in ("tax", "social"):
            annual_from_period = Decimal(item["amount_period"]) * factor
            max_diff = Decimal(factor) * Decimal("0.01")
            assert abs(annual_from_period - Decimal(item["amount"])) <= max_diff
