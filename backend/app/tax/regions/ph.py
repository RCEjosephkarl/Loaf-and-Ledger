"""Philippines — TRAIN-law income tax + SSS / PhilHealth / Pag-IBIG (2025 est.)."""

from __future__ import annotations

from decimal import Decimal

from app.tax.brackets import D, capped_contribution, progressive_tax
from app.tax.engine import TaxRule, register
from app.tax.models import Breakdown, LineItem, money

# TRAIN annual income-tax brackets (lower_bound, marginal rate).
BRACKETS = [
    (D(0), D("0")),
    (D(250_000), D("0.15")),
    (D(400_000), D("0.20")),
    (D(800_000), D("0.25")),
    (D(2_000_000), D("0.30")),
    (D(8_000_000), D("0.35")),
]

# Mandatory employee contributions (2025 monthly schedules, annualized × 12).
SSS_RATE = D("0.05")
SSS_MONTHLY_FLOOR, SSS_MONTHLY_CEIL = D(5_000), D(35_000)  # MSC ₱5,000–₱35,000 / month
PHILHEALTH_RATE = D("0.025")  # employee half of 5% premium
PH_MONTHLY_FLOOR, PH_MONTHLY_CEIL = D(10_000), D(100_000)  # ₱10,000–₱100,000 / month
PAGIBIG_LOW_RATE = D("0.01")
PAGIBIG_RATE = D("0.02")
PAGIBIG_LOW_THRESHOLD = D(1_500)
PAGIBIG_MONTHLY_CEIL = D(10_000)  # 2% of max fund salary ₱10,000/month -> ₱200/month


class PhilippinesRule(TaxRule):
    key = "PH"
    modelled_as = "Philippines (national)"

    def compute_annual(self, gross_annual: Decimal, year: int) -> Breakdown:
        gross_monthly = gross_annual / D(12)

        sss_monthly = capped_contribution(
            gross_monthly,
            SSS_RATE,
            annual_floor=SSS_MONTHLY_FLOOR,
            annual_ceiling=SSS_MONTHLY_CEIL,
        )
        sss = money(sss_monthly * D(12))

        philhealth_monthly = capped_contribution(
            gross_monthly,
            PHILHEALTH_RATE,
            annual_floor=PH_MONTHLY_FLOOR,
            annual_ceiling=PH_MONTHLY_CEIL,
        )
        philhealth = money(philhealth_monthly * D(12))

        pagibig_rate = PAGIBIG_LOW_RATE if gross_monthly <= PAGIBIG_LOW_THRESHOLD else PAGIBIG_RATE
        pagibig_monthly = capped_contribution(
            gross_monthly,
            pagibig_rate,
            annual_ceiling=PAGIBIG_MONTHLY_CEIL,
        )
        pagibig = money(pagibig_monthly * D(12))

        social = sss + philhealth + pagibig

        # Contributions are deductible before income tax.
        taxable = max(gross_annual - social, Decimal("0"))
        income_tax = money(progressive_tax(taxable, BRACKETS))

        total_deductions = social + income_tax
        net = money(gross_annual) - total_deductions

        items = [
            LineItem("gross", "Gross salary", gross_annual, "gross"),
            LineItem("sss", "SSS", sss, "social"),
            LineItem("philhealth", "PhilHealth", philhealth, "social"),
            LineItem("pagibig", "Pag-IBIG", pagibig, "social"),
            LineItem("income_tax", "Income tax", income_tax, "tax"),
            LineItem("net", "Net take-home", net, "net"),
        ]
        return Breakdown(
            tax_year=year,
            pay_period="annual",
            gross_annual=money(gross_annual),
            net_annual=money(net),
            total_tax=money(income_tax),
            total_social=money(social),
            total_deductions=money(total_deductions),
            items=items,
        )


register(PhilippinesRule())
