"""Company figures (company_details.py), without Yahoo: its answers are fakes."""
import time
import types
import unittest
from datetime import date
from unittest import mock

import company_details as cd

TODAY = date(2026, 12, 27)
Q, YEAR_AGO = "2026-09-30", "2025-09-30"


def accounts(profit=200.0, currency="INR", **more):
    """A company with 200 profit on 1,000 revenue, 1,000 equity (800 a year ago) and 440 debt."""
    base = {"trailingNetIncomeCommonStockholders": [(Q, profit, currency)], "trailingOperatingRevenue": [(Q, 1000.0, currency)],
            "quarterlyStockholdersEquity": [(YEAR_AGO, 800.0, currency), (Q, 1000.0, currency)],
            "quarterlyTotalEquityGrossMinorityInterest": [(Q, 1100.0, currency)], "quarterlyTotalDebt": [(Q, 440.0, currency)]}
    return {**base, **more}


def figures(acc, symbol="X.NS", shares=10, price=400.0, currency="INR"):
    return cd.from_accounts(symbol, acc, shares, price, currency, today=TODAY)


class Base(unittest.TestCase):
    def setUp(self):
        cd._cache.clear(); cd.info_refusals.reset()
        self.addCleanup(cd._cache.clear); self.addCleanup(cd.info_refusals.reset)

    def patch(self, name, **kw):
        p = mock.patch.object(cd, name, **kw); self.addCleanup(p.stop)
        return p.start()


class FromAccountsTest(Base):
    BLANK = dict.fromkeys(("pe_ratio", "eps", "revenue", "profit_margin", "debt_to_equity", "roe"))

    def test_every_figure(self):
        self.assertEqual(figures(accounts()), {"eps": 20.0, "pe_ratio": 20.0, "revenue": 1000.0, "profit_margin": 0.2,
                                               "roe": 0.2222, "debt_to_equity": 0.4})   # 200 / average of 1000 and 800

    def test_profit_from_a_business_sold_is_left_out(self):
        f = figures(accounts(trailingNetIncomeDiscontinuousOperations=[(Q, 50.0, "INR")]))
        self.assertEqual((f["eps"], f["profit_margin"]), (15.0, 0.15))
        old = figures(accounts(trailingNetIncomeDiscontinuousOperations=[(YEAR_AGO, 50.0, "INR")]))
        self.assertEqual(old["eps"], 20.0)                     # another period's: not subtracted

    def test_a_loss_has_no_pe(self):
        f = figures(accounts(profit=-50.0))
        self.assertEqual((f["eps"], f["pe_ratio"], f["profit_margin"]), (-5.0, None, -0.05))

    def test_banks_show_only_pe_and_eps(self):
        for kind in ("annualNetLoan", "annualTotalDeposits"):
            f = figures(accounts(**{kind: [("2026-03-31", 9e9, "INR")]}))
            self.assertEqual(f, {**self.BLANK, "eps": 20.0, "pe_ratio": 20.0})

    def test_accounts_in_dollars_for_a_share_in_rupees(self):
        rate = self.patch("fetch_rate", return_value=90.0)
        f = figures(accounts(currency="USD"), price=36000.0)
        self.assertEqual((f["eps"], f["pe_ratio"], f["revenue"], f["profit_margin"]), (1800.0, 20.0, 90000.0, 0.2))
        figures(accounts(currency="USD"))
        rate.assert_called_once_with("USD", "INR")             # kept for the next company

    def test_no_exchange_rate_leaves_money_figures_blank(self):
        self.patch("fetch_rate", side_effect=OSError("down"))
        f = figures(accounts(currency="USD"))
        self.assertEqual((f["eps"], f["pe_ratio"], f["revenue"], f["profit_margin"]), (None, None, None, 0.2))

    def test_foreign_company_in_the_us_has_no_pe(self):
        self.patch("fetch_rate", return_value=0.03)
        f = figures(accounts(currency="TWD"), symbol="TSM", currency="USD")
        self.assertEqual((f["eps"], f["pe_ratio"], f["revenue"]), (None, None, 30.0))

    def test_nothing_from_missing_or_old_accounts(self):
        self.assertEqual(figures({}), self.BLANK)
        self.assertEqual(figures(accounts(trailingNetIncomeCommonStockholders=[("2025-06-30", 200.0, "INR")])), self.BLANK)
        self.assertEqual(figures(accounts(), shares=None)["pe_ratio"], None)

    def test_reading_yahoos_answer(self):
        def row(day, raw):
            return {"asOfDate": day, "currencyCode": "INR", "reportedValue": {"raw": raw}}
        body = {"timeseries": {"result": [
            {"meta": {"type": ["annualTotalDebt"]}, "annualTotalDebt": [row(Q, 5), None, row(YEAR_AGO, 4), {"asOfDate": "2024-01-01"}]},
            {"meta": {"type": ["trailingTotalRevenue"]}}]}}
        self.assertEqual(cd.read_accounts(body), {"annualTotalDebt": [(YEAR_AGO, 4.0, "INR"), (Q, 5.0, "INR")]})
        self.assertEqual(cd.read_accounts({}), {})


class GetDetailsTest(Base):
    INFO = {"quoteType": "EQUITY", "longName": "Example Ltd", "sector": "Energy", "trailingPE": 20.25, "trailingEps": 60.7,
            "totalRevenue": 1000, "financialCurrency": "INR", "profitMargins": 0.07, "debtToEquity": 44.3, "returnOnEquity": 0.09, "dividendYield": 0.49}

    def ticker(self, info):
        t = mock.Mock(); t.fast_info = types.SimpleNamespace(shares=10)
        type(t).info = self.info = mock.PropertyMock(**({"side_effect": info} if isinstance(info, Exception) else {"return_value": info}))
        return t

    def setUp(self):
        super().setUp()
        self.fetch = self.patch("fetch_accounts", return_value={k: [(d.replace("2026", str(date.today().year)), v, c) for d, v, c in rows][-1:]
                                                                for k, rows in accounts().items()})
        if date.today() < date(date.today().year, 10, 1):      # keep the fake accounts under a year old, whenever this runs
            self.fetch.return_value = {k: [(date.today().isoformat(), v, c) for _, v, c in rows] for k, rows in self.fetch.return_value.items()}
        self.profile = self.patch("fetch_profile", return_value={"sector": "Energy", "industry": "Oil"})

    def test_yahoos_own_figures_when_it_gives_them(self):
        d = cd.get_details(self.ticker(self.INFO), "X.NS", 400.0, "INR")
        self.assertEqual((d["name"], d["pe_ratio"], d["industry"]), ("Example Ltd", 20.25, "N/A"))
        self.assertEqual(d["debt_to_equity"], 0.443)           # a ratio, not Yahoo's percentage
        self.fetch.assert_not_called()

    def test_worked_out_when_yahoo_refuses(self):
        for refusal in ({"trailingPegRatio": None}, {}, OSError("401 Invalid Crumb")):
            cd._cache.clear()
            d = cd.get_details(self.ticker(refusal), "x.ns", 400.0, "INR", dividends=8.0, name="Example")
            self.assertEqual((d["name"], d["sector"], d["pe_ratio"], d["dividend_yield"]), ("Example", "Energy", 20.0, 2.0))
        self.assertEqual(cd.get_pe(self.ticker({}), "X.NS", 800.0, "INR"), 40.0)

    def test_stops_asking_after_three_refusals_then_tries_again(self):
        t = self.ticker({})
        for _ in range(5):
            cd.get_details(t, "X.NS", 400.0, "INR")
        self.assertEqual(self.info.call_count, 3)
        self.assertEqual(self.fetch.call_count, 1)             # accounts are kept too
        with mock.patch.object(cd.time, "time", return_value=time.time() + 3700):
            cd.get_pe(t, "X.NS", 400.0, "INR")
        self.assertEqual(self.info.call_count, 4)

    def test_a_slow_answer_is_not_a_refusal(self):
        t = self.ticker(OSError("timed out"))
        for _ in range(5):
            self.assertEqual(cd.get_pe(t, "X.NS", 400.0, "INR"), 20.0)
        self.assertEqual(self.info.call_count, 5)

    def test_all_blank_when_everything_fails(self):
        self.fetch.side_effect = self.profile.side_effect = OSError("down")
        d = cd.get_details(self.ticker({}), "X.NS", 400.0, "INR", dividends=0.0)
        self.assertEqual(d, {**dict.fromkeys(cd.FIELDS, "N/A"), "name": "X.NS"})
        self.assertIsNone(cd.get_pe(self.ticker({}), "X.NS", 400.0, "INR"))
        self.assertEqual(self.fetch.call_count, 1)             # not asked again straight away


class RefusalsTest(unittest.TestCase):
    def test_a_success_starts_the_count_again(self):
        r = cd.Refusals(limit=2, pause=60)
        r.record(False); r.record(True); r.record(False)
        self.assertFalse(r.paused())
        r.record(False)
        self.assertTrue(r.paused())


if __name__ == "__main__":
    unittest.main()
