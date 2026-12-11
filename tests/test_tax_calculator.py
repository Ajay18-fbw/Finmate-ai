"""Tax engine tests. Expected values are worked by hand from the FY 2025-26 /
2026-27 rules (Budget 2025, unchanged by Budget 2026), including 4% cess."""
import unittest

from tax_calculator import calculate_tax, calculate_new_regime, calculate_old_regime


class NewRegimeTest(unittest.TestCase):
    def test_salary_up_to_12_75_lakh_pays_nothing(self):
        # 12,75,000 - 75,000 standard deduction = 12,00,000 taxable -> full rebate
        self.assertEqual(calculate_new_regime(1200000), 0)
        self.assertEqual(calculate_new_regime(1275000), 0)

    def test_marginal_relief_just_above_rebate_limit(self):
        # taxable 12,25,000: slab tax 63,750, capped at the 25,000 above 12L, + cess
        self.assertEqual(calculate_new_regime(1300000), 26000)

    def test_16_lakh_taxable(self):
        # 20k + 40k + 60k = 1,20,000 + 4% cess
        self.assertEqual(calculate_new_regime(1675000), 124800)

    def test_25_lakh_taxable_hits_30_percent_slab(self):
        # 20k+40k+60k+80k+1L+30k = 3,30,000 + cess
        self.assertEqual(calculate_new_regime(2575000), 343200)

    def test_surcharge_marginal_relief_at_50_lakh(self):
        # taxable 50,10,000: tax 10,83,000 + 10% surcharge would be 11,91,300,
        # but relief caps it at 10,80,000 + 10,000 = 10,90,000; + cess
        self.assertEqual(calculate_new_regime(5085000), 1133600)

    def test_surcharge_without_relief(self):
        # taxable 59,25,000: 13,57,500 + 10% = 14,93,250 + cess
        self.assertEqual(calculate_new_regime(6000000), 1552980)


class OldRegimeTest(unittest.TestCase):
    def test_rebate_uses_taxable_not_gross_income(self):
        # gross 5,40,000, 80C 1,50,000 -> taxable 3,40,000 -> rebate -> 0
        result = calculate_tax(540000, investments_80c=150000)
        self.assertEqual(result["old_regime_tax"], 0)

    def test_10_lakh_no_deductions(self):
        # taxable 9,50,000: 12,500 + 90,000 = 1,02,500 + cess
        self.assertEqual(calculate_old_regime(1000000, 50000), 106600)

    def test_deduction_caps(self):
        result = calculate_tax(1500000, investments_80c=500000, insurance_80d=90000)
        self.assertEqual(result["deductions_used"], 50000 + 150000 + 25000)


class CalculateTaxTest(unittest.TestCase):
    def test_12_lakh_salary_new_regime_is_zero(self):
        result = calculate_tax(1200000)
        self.assertEqual(result["new_regime_tax"], 0)
        self.assertEqual(result["better_regime"], "New Regime")
        self.assertEqual(result["financial_year"], "2026-27")

    def test_zero_salary_does_not_crash(self):
        result = calculate_tax(0)
        self.assertEqual(result["effective_rate"], 0.0)
        self.assertEqual(result["old_regime_tax"], 0)
        self.assertEqual(result["new_regime_tax"], 0)

    def test_negative_inputs_are_treated_as_zero(self):
        result = calculate_tax(-100, investments_80c=-5)
        self.assertEqual(result["annual_salary"], 0)

    def test_moderate_deductions_new_regime_still_wins(self):
        # 15L gross with 5.25L deductions: old 1,11,800 vs new 97,500
        result = calculate_tax(1500000, investments_80c=150000, insurance_80d=25000, hra=300000)
        self.assertEqual(result["old_regime_tax"], 111800)
        self.assertEqual(result["new_regime_tax"], 97500)
        self.assertEqual(result["better_regime"], "New Regime")

    def test_old_regime_can_win_with_big_deductions(self):
        # 20L gross with 8.25L deductions (6L HRA): old taxable 11.75L -> 1,71,600;
        # new taxable 19.25L -> 1,92,400
        result = calculate_tax(2000000, investments_80c=150000, insurance_80d=25000, hra=600000)
        self.assertEqual(result["old_regime_tax"], 171600)
        self.assertEqual(result["new_regime_tax"], 192400)
        self.assertEqual(result["better_regime"], "Old Regime")
        self.assertEqual(result["you_save"], 20800)

    def test_unknown_year_rejected(self):
        with self.assertRaises(ValueError):
            calculate_tax(1000000, financial_year="1999-00")


if __name__ == "__main__":
    unittest.main()
