import unittest

from symbols import resolve_known, pick_search_result, search_local, normalize
from verdict import extract_verdict


class ResolveKnownTest(unittest.TestCase):
    def test_exact_aliases(self):
        self.assertEqual(resolve_known("Reliance")[0], "RELIANCE.NS")
        self.assertEqual(resolve_known("  NIFTY 50 ")[0], "^NSEI")

    def test_slash_pairs(self):
        self.assertEqual(resolve_known("USD/INR")[0], "INR=X")

    def test_full_tickers_pass_through(self):
        self.assertEqual(resolve_known("zomato.ns")[:2], ("ZOMATO.NS", "ZOMATO.NS"))
        self.assertEqual(resolve_known("BTC-USD")[0], "BTC-USD")
        self.assertEqual(resolve_known("^nsei")[0], "^NSEI")

    def test_unambiguous_prefix(self):
        self.assertEqual(resolve_known("relian"), ("RELIANCE.NS", "Reliance Industries", "prefix"))

    def test_old_wrong_matches_now_defer_to_search(self):
        # these used to resolve to HDFC Bank, SBI, crude oil and Meta
        for q in ["hdfc life", "sbi life", "oil india", "metal"]:
            self.assertIsNone(resolve_known(q), q)

    def test_ambiguous_prefix_defers_to_search(self):
        self.assertIsNone(resolve_known("tata"))   # TCS or Tata Motors?

    def test_short_or_empty(self):
        self.assertIsNone(resolve_known(""))
        self.assertIsNone(resolve_known("ad"))


class SearchHelpersTest(unittest.TestCase):
    def test_prefers_nse_listing(self):
        quotes = [{"symbol": "HDFCLIFE.BO", "shortname": "HDFC Life BSE"},
                  {"symbol": "HDFCLIFE.NS", "shortname": "HDFC Life"}]
        self.assertEqual(pick_search_result(quotes), ("HDFCLIFE.NS", "HDFC Life"))

    def test_falls_back_to_first(self):
        self.assertEqual(pick_search_result([{"symbol": "KO", "longname": "Coca-Cola"}]), ("KO", "Coca-Cola"))
        self.assertIsNone(pick_search_result([]))

    def test_local_search_dedupes(self):
        symbols = [r["symbol"] for r in search_local("hdfc")]
        self.assertEqual(symbols, ["HDFCBANK.NS"])

    def test_normalize(self):
        self.assertEqual(normalize("  Dollar   Rupee "), "dollar rupee")


class VerdictTest(unittest.TestCase):
    def test_reads_final_line_and_strips_it(self):
        report = "5. VERDICT\n▶ BUY / HOLD / SELL / AVOID\nDon't BUY now.\nFINAL_VERDICT: SELL"
        verdict, cleaned = extract_verdict(report)
        self.assertEqual(verdict, "SELL")
        self.assertNotIn("FINAL_VERDICT", cleaned)
        self.assertTrue(cleaned.endswith("Don't BUY now."))

    def test_markdown_decorated_line(self):
        self.assertEqual(extract_verdict("text\n**FINAL_VERDICT: avoid**")[0], "AVOID")
        self.assertEqual(extract_verdict("text\n> Final verdict - Bullish")[0], "BULLISH")

    def test_last_line_wins(self):
        self.assertEqual(extract_verdict("FINAL_VERDICT: BUY\nmore\nFINAL_VERDICT: HOLD")[0], "HOLD")

    def test_missing_or_unknown_gives_none(self):
        self.assertEqual(extract_verdict("BUY BUY BUY"), (None, "BUY BUY BUY"))
        self.assertIsNone(extract_verdict("FINAL_VERDICT: MAYBE")[0])
        self.assertEqual(extract_verdict(""), (None, ""))
        self.assertEqual(extract_verdict(None), (None, ""))


if __name__ == "__main__":
    unittest.main()
