"""Indian income tax: old vs new regime, for resident individuals below 60.

Rules are kept as data, one entry per financial year, so a new Budget means
adding a new entry instead of editing the maths.

Sources checked (Dec 2026): Budget 2025 set the current new-regime slabs,
the Rs.75,000 standard deduction and the Rs.12 lakh rebate (section 87A,
now section 156 of the Income-tax Act, 2025). Budget 2026 left personal
income tax unchanged for FY 2026-27. Re-check incometax.gov.in after each
Budget.

Not modelled: senior-citizen slabs, capital-gains special rates, deductions
other than 80C / 80D / HRA, and rounding of income to the nearest Rs.10.
"""

INF = float("inf")

_NEW_REGIME_FY25 = {
    "slabs": [
        (400000, 0.0), (800000, 0.05), (1200000, 0.10), (1600000, 0.15),
        (2000000, 0.20), (2400000, 0.25), (INF, 0.30),
    ],
    "standard_deduction": 75000,
    "rebate_limit": 1200000,           # taxable income up to this pays no tax
    "rebate_max": 60000,
    "rebate_marginal_relief": True,    # just above the limit, tax <= income above the limit
    "surcharge": [(5000000, 0.10), (10000000, 0.15), (20000000, 0.25)],
}

_OLD_REGIME = {
    "slabs": [(250000, 0.0), (500000, 0.05), (1000000, 0.20), (INF, 0.30)],
    "standard_deduction": 50000,
    "rebate_limit": 500000,
    "rebate_max": 12500,
    "rebate_marginal_relief": False,
    "surcharge": [(5000000, 0.10), (10000000, 0.15), (20000000, 0.25), (50000000, 0.37)],
    "limit_80c": 150000,
    "limit_80d": 25000,                # self / family, below 60
}

TAX_RULES = {
    "2025-26": {"label": "FY 2025-26 (AY 2026-27)", "cess": 0.04,
                "new": _NEW_REGIME_FY25, "old": _OLD_REGIME},
    # Budget 2026 kept every rate and limit from FY 2025-26.
    "2026-27": {"label": "Tax year 2026-27", "cess": 0.04,
                "new": _NEW_REGIME_FY25, "old": _OLD_REGIME},
}
DEFAULT_FY = "2026-27"


def _slab_tax(taxable, slabs):
    tax, prev = 0.0, 0.0
    for limit, rate in slabs:
        if taxable <= prev:
            break
        tax += (min(taxable, limit) - prev) * rate
        prev = limit
    return tax


def _apply_rebate(taxable, tax, regime):
    if taxable <= regime["rebate_limit"]:
        return max(0.0, tax - regime["rebate_max"])
    if regime["rebate_marginal_relief"]:
        return min(tax, taxable - regime["rebate_limit"])
    return tax


def _surcharge(taxable, tax, regime):
    """Surcharge with marginal relief at each threshold."""
    brackets = regime["surcharge"]
    rate, threshold, prev_rate = 0.0, 0, 0.0
    for i, (limit, r) in enumerate(brackets):
        if taxable > limit:
            rate, threshold = r, limit
            prev_rate = brackets[i - 1][1] if i > 0 else 0.0
    if rate == 0.0:
        return 0.0
    tax_at_threshold = _slab_tax(threshold, regime["slabs"])
    cap = tax_at_threshold * (1 + prev_rate) + (taxable - threshold)
    return max(0.0, min(tax * (1 + rate), cap) - tax)


def _regime_tax(taxable, regime, cess):
    taxable = max(0.0, taxable)
    tax = _apply_rebate(taxable, _slab_tax(taxable, regime["slabs"]), regime)
    tax += _surcharge(taxable, tax, regime)
    return round(tax * (1 + cess))


def get_rules(financial_year=None):
    fy = financial_year or DEFAULT_FY
    if fy not in TAX_RULES:
        raise ValueError(f"Unsupported financial year: {fy}")
    return fy, TAX_RULES[fy]


def calculate_old_regime(income, deductions, financial_year=None):
    """Old-regime tax on gross income minus all deductions (incl. standard deduction)."""
    _, rules = get_rules(financial_year)
    return _regime_tax(income - deductions, rules["old"], rules["cess"])


def calculate_new_regime(income, financial_year=None):
    """New-regime tax on gross salary; applies the standard deduction itself."""
    _, rules = get_rules(financial_year)
    new = rules["new"]
    return _regime_tax(income - new["standard_deduction"], new, rules["cess"])


def get_tax_suggestions(income, investments_80c, insurance_80d, hra, better_regime, old_rules):
    suggestions = []
    if better_regime == "New Regime":
        suggestions.append("New regime aapke liye better hai — 80C, 80D aur HRA isme tax kam nahi karte, "
                           "isliye sirf tax bachane ke liye lock-in investment mat karo.")
        suggestions.append("Employer NPS contribution (80CCD(2)) dono regimes mein deduction deta hai — HR se poochho.")
        return suggestions

    remaining_80c = old_rules["limit_80c"] - investments_80c
    if remaining_80c > 0:
        suggestions.append(f"80C mein abhi Rs.{remaining_80c:,.0f} aur invest kar sakte ho (PPF, ELSS, EPF, LIC)")
    remaining_80d = old_rules["limit_80d"] - insurance_80d
    if remaining_80d > 0:
        suggestions.append(f"80D mein Rs.{remaining_80d:,.0f} aur bachao — health insurance lo")
    if income > 500000:
        suggestions.append("NPS mein Rs.50,000 tak invest karo — extra 80CCD(1B) deduction (sirf old regime)")
    if hra == 0:
        suggestions.append("Agar rent pe rehte ho toh HRA exemption claim karo")
    return suggestions


def calculate_tax(annual_salary, investments_80c=0, insurance_80d=0, hra=0, financial_year=None):
    fy, rules = get_rules(financial_year)
    old = rules["old"]

    annual_salary   = max(0, annual_salary or 0)
    investments_80c = max(0, investments_80c or 0)
    insurance_80d   = max(0, insurance_80d or 0)
    hra             = max(0, hra or 0)

    old_deductions = (old["standard_deduction"]
                      + min(investments_80c, old["limit_80c"])
                      + min(insurance_80d, old["limit_80d"])
                      + hra)

    old_tax = calculate_old_regime(annual_salary, old_deductions, fy)
    new_tax = calculate_new_regime(annual_salary, fy)

    # On a tie, prefer the new regime: it is the default and needs no proofs.
    better = "New Regime" if new_tax <= old_tax else "Old Regime"

    return {
        "financial_year"      : fy,
        "financial_year_label": rules["label"],
        "annual_salary"       : annual_salary,
        "old_regime_tax"      : old_tax,
        "new_regime_tax"      : new_tax,
        "better_regime"       : better,
        "you_save"            : abs(old_tax - new_tax),
        "monthly_old"         : round(old_tax / 12),
        "monthly_new"         : round(new_tax / 12),
        "effective_rate"      : round(min(old_tax, new_tax) / annual_salary * 100, 2) if annual_salary else 0.0,
        "deductions_used"     : round(min(old_deductions, annual_salary)),
        "taxable_income_old"  : round(max(0, annual_salary - old_deductions)),
        "taxable_income_new"  : round(max(0, annual_salary - rules["new"]["standard_deduction"])),
        "suggestions"         : get_tax_suggestions(annual_salary, investments_80c, insurance_80d,
                                                    hra, better, old),
    }


if __name__ == "__main__":
    result = calculate_tax(annual_salary=800000, investments_80c=100000, insurance_80d=15000)
    print("\n" + "=" * 45)
    print(f"   TAX CALCULATION RESULT — {result['financial_year_label']}")
    print("=" * 45)
    for k, v in result.items():
        if k != "suggestions":
            print(f"  {k:22} : {v}")
    print("\n  Suggestions:")
    for s in result["suggestions"]:
        print(f"  → {s}")
