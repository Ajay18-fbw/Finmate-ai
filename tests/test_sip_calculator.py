import unittest

from sip_calculator import calculate_sip, calculate_goal_sip


class SipTest(unittest.TestCase):
    def test_known_value(self):
        # Rs.5,000/month, 12%, 10 years (invested at the start of each month)
        result = calculate_sip(5000, 12, 10)
        self.assertEqual(result["total_invested"], 600000)
        self.assertEqual(result["future_value"], 1161695)

    def test_zero_investment_does_not_crash(self):
        result = calculate_sip(0, 12, 10)
        self.assertEqual(result["future_value"], 0)
        self.assertEqual(result["wealth_gained"], 0.0)

    def test_zero_return_is_plain_saving(self):
        result = calculate_sip(5000, 0, 10)
        self.assertEqual(result["future_value"], 600000)
        self.assertEqual(result["total_returns"], 0)

    def test_zero_years(self):
        result = calculate_sip(5000, 12, 0)
        self.assertEqual(result["future_value"], 0)
        self.assertEqual(result["monthly_at_maturity"], 0)


class GoalSipTest(unittest.TestCase):
    def test_goal_round_trip(self):
        monthly = calculate_goal_sip(1000000, 12, 10)
        self.assertAlmostEqual(calculate_sip(monthly, 12, 10)["future_value"], 1000000, delta=150)

    def test_zero_return_goal(self):
        self.assertEqual(calculate_goal_sip(120000, 0, 1), 10000)

    def test_bad_inputs_return_zero(self):
        self.assertEqual(calculate_goal_sip(1000000, 12, 0), 0)
        self.assertEqual(calculate_goal_sip(0, 12, 10), 0)


if __name__ == "__main__":
    unittest.main()
