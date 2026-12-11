"""End-to-end tests of the FastAPI app, fully offline.

yfinance and stock_data are replaced with small fakes (no Yahoo calls, and no
pandas needed), the Groq calls are patched, and the SQLite database lives in a
temporary folder. Skipped when the backend packages are not installed.
"""
import logging
import os
import subprocess
import sys
import tempfile
import types
import unittest
from datetime import date
from unittest import mock

try:
    from fastapi.testclient import TestClient  # needs fastapi + httpx
except ImportError:  # pragma: no cover
    TestClient = None

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FAKE_PRICES = {
    "INR=X": {"name": "USD/INR", "asset_type": "forex", "current_price": 86.1},
    "TCS.NS": {"name": "Tata Consultancy Services", "asset_type": "stock", "current_price": 3400.0},
    "HDFCLIFE.NS": {"name": "HDFC Life Insurance", "asset_type": "stock", "current_price": 720.5},
}


class FakeSearch:
    """Stands in for yfinance.Search: knows one company, like Yahoo would."""
    def __init__(self, query, max_results=8, timeout=30, **_):
        self.quotes = ([{"symbol": "HDFCLIFE.BO", "shortname": "HDFC Life (BSE)"},
                        {"symbol": "HDFCLIFE.NS", "shortname": "HDFC Life Insurance"}]
                       if "hdfc life" in query.lower() else [])


def fake_get_stock_data(symbol):
    base = FAKE_PRICES.get(symbol)
    if base is None:
        return None
    return dict(base, symbol=symbol, currency="INR", rsi=55.0, pe_ratio=float("nan"))


main = None
_saved = {}


def setUpModule():
    global main
    if TestClient is None:
        raise unittest.SkipTest("fastapi/httpx not installed")
    _saved["cwd"] = os.getcwd()
    _saved["tmp"] = tempfile.TemporaryDirectory()
    os.chdir(_saved["tmp"].name)                       # finmate.db is created here
    _saved["env"] = mock.patch.dict(os.environ, {
        "JWT_SECRET": "test-secret-" + "x" * 40,
        "DATABASE_URL": "",                            # force SQLite
        "GROQ_API_KEY": "test-key",
    })
    _saved["env"].start()
    fake_yf = types.ModuleType("yfinance"); fake_yf.Search = FakeSearch
    fake_sd = types.ModuleType("stock_data"); fake_sd.get_stock_data = fake_get_stock_data
    _saved["mods"] = mock.patch.dict(sys.modules, {"yfinance": fake_yf, "stock_data": fake_sd})
    _saved["mods"].start()
    for name in ("main", "auth", "ai_report", "ai_client"):  # import fresh under the fakes
        sys.modules.pop(name, None)
    import main as m
    main = m
    logging.disable(logging.CRITICAL)                  # the error-path tests log on purpose


def tearDownModule():
    logging.disable(logging.NOTSET)
    if "mods" in _saved:
        _saved["mods"].stop()                          # also drops main/auth imported above
        _saved["env"].stop()
        os.chdir(_saved["cwd"])
        _saved["tmp"].cleanup()


class ApiTestCase(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.client.__enter__()                        # runs startup -> init_db
        self.addCleanup(self.client.__exit__, None, None, None)

    def register(self, email, password="secret123"):
        r = self.client.post("/auth/register", json={"name": "Test User", "email": email, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()


class AuthTest(ApiTestCase):
    def test_register_login_me(self):
        reg = self.register("a@example.com")
        me = self.client.get("/auth/me", headers={"Authorization": f"Bearer {reg['token']}"})
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["user"]["user_id"], reg["user"]["id"])
        ok = self.client.post("/auth/login", json={"email": "A@example.com ", "password": "secret123"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["user"]["id"], reg["user"]["id"])

    def test_wrong_password_is_401_and_duplicate_email_400(self):
        self.register("b@example.com")
        bad = self.client.post("/auth/login", json={"email": "b@example.com", "password": "nope-nope"})
        self.assertEqual(bad.status_code, 401)
        dup = self.client.post("/auth/register", json={"name": "Other", "email": "b@example.com", "password": "secret123"})
        self.assertEqual(dup.status_code, 400)

    def test_me_without_or_with_bad_token_is_401(self):
        self.assertEqual(self.client.get("/auth/me").status_code, 401)
        self.assertEqual(self.client.get("/auth/me", headers={"Authorization": "Bearer junk"}).status_code, 401)

    def test_change_password_wrong_current_is_400_not_401(self):
        reg = self.register("c@example.com")
        h = {"Authorization": f"Bearer {reg['token']}"}
        wrong = self.client.post("/auth/change-password", headers=h,
                                 json={"old_password": "WRONG-pw", "new_password": "newpass99"})
        self.assertEqual(wrong.status_code, 400)
        right = self.client.post("/auth/change-password", headers=h,
                                 json={"old_password": "secret123", "new_password": "newpass99"})
        self.assertEqual(right.status_code, 200)
        self.assertEqual(self.client.post("/auth/login", json={"email": "c@example.com", "password": "newpass99"}).status_code, 200)


class CalculatorApiTest(ApiTestCase):
    def test_tax_12_lakh_is_zero_in_new_regime(self):
        r = self.client.post("/tax", json={"annual_salary": 1_275_000})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["result"]["new_regime_tax"], 0)

    def test_tax_bad_input(self):
        self.assertEqual(self.client.post("/tax", json={"annual_salary": 1e6, "financial_year": "1999-00"}).status_code, 400)
        self.assertEqual(self.client.post("/tax", json={"annual_salary": -5}).status_code, 422)

    def test_zero_inputs_no_longer_crash(self):
        self.assertEqual(self.client.post("/tax", json={"annual_salary": 0}).status_code, 200)
        for body in ({"monthly_investment": 0, "years": 10}, {"monthly_investment": 5000, "annual_return": 0, "years": 10},
                     {"mode": "goal", "target_amount": 1e6, "years": 0}):
            self.assertEqual(self.client.post("/sip", json=body).status_code, 200, body)


class MarketApiTest(ApiTestCase):
    REPORT = "Analysis text.\nFINAL_VERDICT: SELL"

    def test_analyze_slash_symbol_reads_verdict(self):
        with mock.patch.object(main, "generate_report", return_value=self.REPORT):
            r = self.client.get("/analyze/USD%2FINR", params={"trading_style": "swing"})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["resolved"], {"symbol": "INR=X", "name": "USD/INR", "how": "alias"})
        self.assertEqual(body["verdict"], "SELL")
        self.assertNotIn("FINAL_VERDICT", body["report"])
        self.assertIsNone(body["data"]["pe_ratio"])    # NaN cleaned for JSON

    def test_analyze_unknown_name_uses_search_and_prefers_nse(self):
        with mock.patch.object(main, "generate_report", return_value="No verdict line"):
            body = self.client.get("/analyze/hdfc life").json()
        self.assertEqual(body["resolved"]["symbol"], "HDFCLIFE.NS")
        self.assertEqual(body["resolved"]["how"], "search")
        self.assertIsNone(body["verdict"])

    def test_analyze_not_found_and_errors_stay_generic(self):
        self.assertEqual(self.client.get("/analyze/NOSUCH.NS").status_code, 404)
        with mock.patch.object(main, "generate_report", side_effect=RuntimeError("groq key leaked?")):
            r = self.client.get("/analyze/TCS.NS")
        self.assertEqual(r.status_code, 500)
        self.assertNotIn("leaked", r.text)

    def test_search_accepts_slash(self):
        r = self.client.get("/search/USD%2FINR")
        self.assertEqual(r.status_code, 200)
        self.assertIn("INR=X", [x["symbol"] for x in r.json()["results"]])

    def test_compare_query_form(self):
        reply = types.SimpleNamespace(choices=[types.SimpleNamespace(
            message=types.SimpleNamespace(content="TCS looks stronger.\nWINNER: Tata Consultancy Services"))])
        with mock.patch.object(main.client.chat.completions, "create", return_value=reply):
            r = self.client.get("/compare", params={"sym1": "USD/INR", "sym2": "tcs"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["winner"], "Tata Consultancy Services")
        self.assertEqual(r.json()["sym1"]["symbol"], "INR=X")


def ai_reply(text):
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=text))])


class ProfileApiTest(ApiTestCase):
    def setUp(self):
        super().setUp()
        reg = self.register(f"p{id(self)}@example.com")
        self.uid = reg["user"]["id"]
        self.h = {"Authorization": f"Bearer {reg['token']}"}

    def update(self, **patch):
        return self.client.post("/auth/update-profile", headers=self.h, json=patch)

    def test_partial_update_keeps_other_fields(self):
        self.assertEqual(self.update(salary=60000, expenses=35000, risk_profile="aggressive").status_code, 200)
        r = self.update(trading_style="longterm")          # only the style changes
        p = r.json()["profile"]
        self.assertEqual((p["salary"], p["expenses"], p["risk_profile"], p["trading_style"]),
                         (60000, 35000, "aggressive", "longterm"))

    def test_update_rejects_bad_values(self):
        self.assertEqual(self.update(risk_profile="yolo").status_code, 422)
        self.assertEqual(self.update(salary=-1).status_code, 422)

    def test_chat_uses_saved_profile_and_keeps_history(self):
        self.update(salary=50000, expenses=20000, risk_profile="conservative")
        self.client.post("/goals", headers=self.h, json={"name": "Car", "target_amount": 500000, "target_year": date.today().year + 3})
        with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("PPF lo.")) as create:
            # a risk_profile sent by an old client is ignored: the profile is the one source
            r = self.client.post("/chat", headers=self.h, json={"message": "Kya karun?", "risk_profile": "aggressive"})
        self.assertEqual(r.status_code, 200, r.text)
        system = create.call_args.kwargs["messages"][0]["content"]
        self.assertIn("CONSERVATIVE", system)
        self.assertIn("₹50,000/month", system)
        self.assertIn("Car — ₹500,000", system)
        history = self.client.get("/chat/history", headers=self.h).json()["messages"]
        self.assertEqual(history, [{"role": "user", "content": "Kya karun?"}, {"role": "assistant", "content": "PPF lo."}])
        self.assertEqual(self.client.delete("/chat/history", headers=self.h).status_code, 200)
        self.assertEqual(self.client.get("/chat/history", headers=self.h).json()["messages"], [])

    def test_chat_requires_login_and_a_message(self):
        self.assertEqual(self.client.post("/chat", json={"message": "hi"}).status_code, 401)
        self.assertEqual(self.client.post("/chat", headers=self.h, json={"message": ""}).status_code, 422)

    def test_goal_crud_and_monthly_plan(self):
        year = date.today().year + 5
        r = self.client.post("/goals", headers=self.h, json={"name": "House", "target_amount": 1_000_000, "target_year": year})
        self.assertEqual(r.status_code, 200, r.text)
        g = r.json()["goals"][0]
        self.assertEqual((g["name"], g["years_left"], g["assumed_return"], g["progress_pct"]), ("House", 5, 10.0, 0.0))
        self.assertGreater(g["monthly_needed"], 10_000)
        self.assertLess(g["monthly_needed"], 1_000_000 / 60)   # returns make it cheaper than saving flat

        r = self.client.put(f"/goals/{g['id']}", headers=self.h,
                            json={"name": "House", "target_amount": 1_000_000, "saved_amount": 250_000, "target_year": year})
        g2 = r.json()["goals"][0]
        self.assertEqual(g2["progress_pct"], 25.0)
        self.assertLess(g2["monthly_needed"], g["monthly_needed"])
        self.assertEqual(self.client.get("/auth/me", headers=self.h).json()["profile"]["goals"][0]["id"], g["id"])

        self.assertEqual(self.client.delete(f"/goals/{g['id']}", headers=self.h).json()["goals"], [])
        self.assertEqual(self.client.delete(f"/goals/{g['id']}", headers=self.h).status_code, 404)

    def test_goal_validation(self):
        self.assertEqual(self.client.post("/goals", headers=self.h, json={"name": "", "target_amount": 5}).status_code, 422)
        self.assertEqual(self.client.post("/goals", headers=self.h, json={"name": "X", "target_amount": -5}).status_code, 422)
        self.assertEqual(self.client.post("/goals", json={"name": "X", "target_amount": 5}).status_code, 401)

    def test_old_text_goals_are_upgraded(self):
        main.save_user_profile(self.uid, {**main.load_user_profile(self.uid), "goals": ["Buy a bike"]})
        goals = self.client.get("/goals", headers=self.h).json()["goals"]
        self.assertEqual((goals[0]["name"], goals[0]["id"], goals[0]["monthly_needed"]), ("Buy a bike", "g1", None))

    def test_watchlist_is_saved_on_the_account(self):
        body = {"watchlist": [{"symbol": "tcs.ns", "name": "TCS"}, {"symbol": "TCS.NS"}, {"symbol": "AAPL", "name": ""}]}
        r = self.client.put("/watchlist", headers=self.h, json=body)
        expected = [{"symbol": "TCS.NS", "name": "TCS"}, {"symbol": "AAPL", "name": "AAPL"}]
        self.assertEqual(r.json()["watchlist"], expected)
        self.assertEqual(self.client.get("/watchlist", headers=self.h).json()["watchlist"], expected)
        self.assertEqual(self.client.post("/watchlist/save", headers=self.h, json={"watchlist": []}).status_code, 200)
        self.assertEqual(self.client.get("/watchlist", headers=self.h).json()["watchlist"], [])
        too_many = {"watchlist": [{"symbol": f"S{i}"} for i in range(51)]}
        self.assertEqual(self.client.put("/watchlist", headers=self.h, json=too_many).status_code, 422)


class NoAiKeyTest(ApiTestCase):
    """Without GROQ_API_KEY the app works; AI features say they are off."""
    def setUp(self):
        super().setUp()
        import ai_client
        for target in (mock.patch.object(ai_client, "client", None), mock.patch.object(main, "client", None)):
            target.start(); self.addCleanup(target.stop)

    def test_chat_says_ai_is_off(self):
        reg = self.register(f"n{id(self)}@example.com")
        r = self.client.post("/chat", headers={"Authorization": f"Bearer {reg['token']}"}, json={"message": "hi"})
        self.assertEqual(r.status_code, 503)
        self.assertIn("GROQ_API_KEY", r.json()["detail"])

    def test_market_data_still_works(self):
        a = self.client.get("/analyze/TCS.NS").json()
        self.assertEqual((a["data"]["current_price"], a["verdict"]), (3400.0, None))
        self.assertIn("GROQ_API_KEY", a["report"])
        c = self.client.get("/compare", params={"sym1": "TCS.NS", "sym2": "USD/INR"}).json()
        self.assertIsNone(c["winner"])
        self.assertEqual(self.client.post("/tax", json={"annual_salary": 1e6}).status_code, 200)


class StartupSafetyTest(unittest.TestCase):
    def run_auth_import(self, secret):
        env = dict(os.environ, JWT_SECRET=secret, DATABASE_URL="", PYTHONDONTWRITEBYTECODE="1")
        with tempfile.TemporaryDirectory() as tmp:
            return subprocess.run([sys.executable, "-c", f"import sys; sys.path.insert(0, {REPO!r}); import auth"],
                                  cwd=tmp, env=env, capture_output=True, text=True, timeout=60)

    def test_refuses_missing_or_old_public_secret(self):
        if TestClient is None:
            self.skipTest("fastapi not installed")
        for secret in ("", "finmate-super-secret-key-2024"):
            p = self.run_auth_import(secret)
            self.assertNotEqual(p.returncode, 0, secret)
            self.assertIn("JWT_SECRET", p.stderr)
        self.assertEqual(self.run_auth_import("s" * 48).returncode, 0)


if __name__ == "__main__":
    unittest.main()
