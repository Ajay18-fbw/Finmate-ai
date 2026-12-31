"""End-to-end tests of the FastAPI app, fully offline.

yfinance and stock_data are replaced with small fakes (no Yahoo calls, and no
pandas needed), the Groq calls are patched, and the SQLite database lives in a
temporary folder. Skipped when the backend packages are not installed.

To run them on Postgres instead, set TEST_DATABASE_URL to any Postgres address. The tests
work in a new schema of their own and drop it at the end; other data there is not touched.
"""
import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
import types
import unittest
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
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


def make_test_schema():
    """A new, empty schema on TEST_DATABASE_URL. Returns the address that uses it, or "" for SQLite."""
    url = os.environ.get("TEST_DATABASE_URL", "").strip()
    if not url:
        return ""
    import uuid
    import postgres
    schema = f"finmate_test_{uuid.uuid4().hex[:12]}"

    def run(statement):
        conn = postgres.open_connection(url)
        conn.autocommit = True
        conn.cursor().execute(statement)
        conn.close()
    run(f"CREATE SCHEMA {schema}")
    _saved["drop_schema"] = lambda: run(f"DROP SCHEMA {schema} CASCADE")
    return url + ("&" if "?" in url else "?") + f"options=-csearch_path%3D{schema}"


def sql(statement, params=()):
    """Run one statement on the test database, SQLite or Postgres. Returns the first value, if any."""
    conn = main.get_db()
    try:
        c = conn.cursor()
        c.execute(statement.replace("?", "%s") if main.conversations.USE_POSTGRES else statement, params)
        row = c.fetchone() if c.description else None
        conn.commit()
        return list(dict(row).values())[0] if row else None
    finally:
        conn.close()


def setUpModule():
    global main
    if TestClient is None:
        raise unittest.SkipTest("fastapi/httpx not installed")
    _saved["cwd"] = os.getcwd()
    _saved["tmp"] = tempfile.TemporaryDirectory()
    os.chdir(_saved["tmp"].name)                       # finmate.db is created here
    _saved["env"] = mock.patch.dict(os.environ, {
        "JWT_SECRET": "test-secret-" + "x" * 40,
        "DATABASE_URL": make_test_schema(),            # SQLite, unless TEST_DATABASE_URL is set
        "AI_DAILY_LIMIT": "",
        "GROQ_API_KEY": "test-key",
        "GROQ_MODEL": "",                              # the default model, whatever .env says
    })
    _saved["env"].start()
    fake_yf = types.ModuleType("yfinance"); fake_yf.Search = FakeSearch
    fake_sd = types.ModuleType("stock_data"); fake_sd.get_stock_data = fake_get_stock_data
    _saved["mods"] = mock.patch.dict(sys.modules, {"yfinance": fake_yf, "stock_data": fake_sd})
    _saved["mods"].start()
    for name in ("main", "auth", "ai_report", "ai_client", "market_summary", "conversations", "learn", "events_calendar", "paper_trading", "rate_limit"):  # import fresh under the fakes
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
    if "drop_schema" in _saved:
        _saved["drop_schema"]()


class ApiTestCase(unittest.TestCase):
    def setUp(self):
        sys.modules["rate_limit"].limiter.reset()      # every test starts with full limits
        self.real_warm_up = main.market_summary.warm_up
        p = mock.patch.object(main.market_summary, "warm_up")   # startup must not call Yahoo
        self.warm_up = p.start(); self.addCleanup(p.stop)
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

    def setUp(self):
        super().setUp()
        self.client.headers["Authorization"] = f"Bearer {self.register(f'k{id(self)}@example.com')['token']}"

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
        with mock.patch.object(main.client.chat.completions, "create", return_value=reply) as create:
            r = self.client.get("/compare", params={"sym1": "USD/INR", "sym2": "tcs"})
        sent = create.call_args.kwargs["messages"][-1]["content"]
        self.assertIn("RULES ABOUT FIGURES", sent)
        self.assertNotRegex(sent, r"\bNone\b|\bnan\b")          # the fake P/E is NaN
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["winner"], "Tata Consultancy Services")
        self.assertEqual(r.json()["sym1"]["symbol"], "INR=X")


class TickerApiTest(ApiTestCase):
    """GET /ticker: the price strip. Public, and always in step with Home."""
    def setUp(self):
        super().setUp()
        self.ms = main.market_summary
        self.reset(); self.addCleanup(self.reset)
        closes = {**fake_closes(), "WIPRO.NS": series(187.06, 182.13)}
        p = mock.patch.object(self.ms, "fetch_closes", return_value=closes)
        self.fetch = p.start(); self.addCleanup(p.stop)

    def reset(self):
        self.ms._ticker.update(at=0.0, rows=[], failed_at=0.0)

    def rows(self):
        r = self.client.get("/ticker")
        self.assertEqual(r.status_code, 200, r.text)
        return {x["name"]: (x["price"], x["val"]) for x in r.json()["data"]}

    def test_changes_count_from_the_previous_close_as_on_home(self):
        rows = self.rows()
        home = {i["name"]: (i["price"], i["change_pct"]) for i in self.ms.build_summary(self.fetch.return_value)["indices"]}
        self.assertEqual((rows["NIFTY 50"], rows["SENSEX"]), (home["Nifty 50"], home["Sensex"]))
        self.assertEqual((rows["TCS"], rows["WIPRO"]), ((106.0, 6.0), (182.13, -2.64)))
        self.assertEqual(rows["RELIANCE"], (0, 0.0))           # Yahoo left it out
        self.assertEqual(len(rows), 7)

    def test_one_download_a_minute_and_the_last_prices_when_yahoo_fails(self):
        first = self.rows()
        self.assertEqual((self.rows(), self.fetch.call_count), (first, 1))
        self.ms._ticker["at"] -= 60
        self.fetch.side_effect = OSError("yahoo down")
        self.assertEqual((self.rows(), self.fetch.call_count), (first, 2))
        self.assertEqual((self.rows(), self.fetch.call_count), (first, 2))   # not asked again straight away
        self.ms._ticker["failed_at"] -= 60
        self.fetch.side_effect = None
        self.fetch.return_value = {"TCS.NS": series(100, 90)}
        self.assertEqual(self.rows(), {**first, "TCS": (90.0, -10.0)})       # the others keep their last price

    def test_a_plain_message_when_there_is_nothing_to_show(self):
        self.fetch.side_effect = OSError("secret detail")
        r = self.client.get("/ticker")
        self.assertEqual(r.status_code, 503)
        self.assertIn("aren't available right now", r.json()["detail"])


class ScreenerFilterTest(ApiTestCase):
    def names(self, **params):
        rows = [{"symbol": s, "name": s, "price": 1, "currency": "INR", "rsi": 50, "pe": pe, "change_1d": 0, "change_1y": 20,
                 "macd": "Bullish", "trend": "Uptrend", "asset_type": "stock"} for s, pe in (("CHEAP", 11.2), ("DEAR", 60.0), ("LOSS", None))]
        with mock.patch.object(main, "_screen_all", return_value=rows):
            return [r["symbol"] for r in self.client.get("/screener", params=params).json()["results"]]

    def test_a_pe_limit_leaves_out_shares_without_a_pe(self):
        self.assertEqual(self.names(), ["CHEAP", "DEAR", "LOSS"])
        self.assertEqual(self.names(min_pe=1, max_pe=20), ["CHEAP"])
        self.assertEqual(self.names(max_pe=20), ["CHEAP"])
        self.assertEqual(self.names(max_pe=200), ["CHEAP", "DEAR", "LOSS"])   # the slider's end: no limit


def ai_reply(text):
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=text))])


class ProfileApiTest(ApiTestCase):
    def setUp(self):
        super().setUp()
        reg = self.register(f"p{id(self)}@example.com")
        self.uid = reg["user"]["id"]
        self.h = {"Authorization": f"Bearer {reg['token']}"}
        # A new chat also asks the AI for a title; stub that so `create` sees only chat calls.
        titles = mock.patch.object(main, "ai_title", return_value="Test chat")
        titles.start(); self.addCleanup(titles.stop)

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
        kwargs = create.call_args.kwargs
        self.assertEqual((kwargs["model"], kwargs["reasoning_effort"]), ("openai/gpt-oss-120b", "low"))
        system = kwargs["messages"][1]["content"]       # [0] is the plain-text rule
        self.assertIn(f"Today is {date.today():%d %B %Y}", system)
        self.assertIn("CONSERVATIVE", system)
        self.assertIn("₹50,000/month", system)
        self.assertIn("Car — ₹500,000", system)
        history = self.client.get("/chat/history", headers=self.h).json()["messages"]
        self.assertEqual(history, [{"role": "user", "content": "Kya karun?"}, {"role": "assistant", "content": "PPF lo."}])
        self.assertEqual(self.client.delete("/chat/history", headers=self.h).status_code, 200)
        self.assertEqual(self.client.get("/chat/history", headers=self.h).json()["messages"], [])

    def test_chat_reports_ai_failures_clearly_and_keeps_no_history(self):
        import httpx, groq
        down = groq.APIConnectionError(request=httpx.Request("POST", "https://api.groq.com"))
        for effect in (dict(side_effect=down), dict(return_value=ai_reply(None))):
            with mock.patch.object(main.client.chat.completions, "create", **effect):
                r = self.client.post("/chat", headers=self.h, json={"message": "hi"})
            self.assertEqual(r.status_code, 503, effect)
            self.assertEqual(r.json()["detail"], main.AI_ERROR_MESSAGE)
        self.assertEqual(self.client.get("/chat/history", headers=self.h).json()["messages"], [])

    def test_ai_markdown_is_turned_into_plain_text(self):
        md = ("## 1️⃣ Goal check\n\n| Item | Amount |\n|------|-------:|\n| Salary | 60,000 |\n\n---\n"
              "- **Time left:** 34 months\n* Save \\[₹8,824\\] a month\nVERDICT: **BUY**")
        self.assertEqual(main.complete.__module__, "ai_client")
        import ai_client
        self.assertEqual(ai_client.to_plain_text(md),
                         "1️⃣ Goal check\n\nItem · Amount\nSalary · 60,000\n\n"
                         "• Time left: 34 months\n• Save ₹8,824 a month\nVERDICT: BUY")
        self.assertEqual(ai_client.to_plain_text("snake__case stays, 5 - 3 = 2"), "snake__case stays, 5 - 3 = 2")
        with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("**Haan.**")) as create:
            r = self.client.post("/chat", headers=self.h, json={"message": "hi"})
        self.assertEqual(r.json()["reply"], "Haan.")
        self.assertIn("plain text only", create.call_args.kwargs["messages"][0]["content"])

    def test_reply_language_follows_the_users_message(self):
        import ai_client as ac
        cases = {
            "hi": ac.ENGLISH, "Hello": ac.ENGLISH, "Am I saving enough for my goals?": ac.ENGLISH,
            "Should I buy TCS at 3400 with a stop loss?": ac.ENGLISH, "Tell me about 80C and ELSS": ac.ENGLISH,
            "Is it a good time to invest in a SIP for me?": ac.ENGLISH,
            "Kya karun?": ac.HINGLISH, "Tata khareedun?": ac.HINGLISH,
            "mujhe 80C mein kitna invest karna chahiye": ac.HINGLISH,
            "Stop loss kahan rakhu?": ac.HINGLISH,
            "मुझे SIP कैसे शुरू करना चाहिए?": ac.HINDI, "TCS खरीदूं?": ac.HINDI,
        }
        for message, language in cases.items():
            self.assertEqual(ac.reply_language(message), language, message)

    def test_chat_prompt_asks_for_the_users_language(self):
        conversation = {}                                        # the first message starts a chat
        for message, expected in (("How do I start a SIP?", "Reply in English."),
                                  ("SIP kaise shuru karun?", "Reply in Hinglish"),
                                  ("SIP कैसे शुरू करूं?", "Reply in Hindi, written in Devanagari")):
            with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("ok")) as create:
                r = self.client.post("/chat", headers=self.h, json={"message": message, **conversation})
            conversation = {"conversation_id": r.json()["conversation_id"]}
            msgs = create.call_args.kwargs["messages"]
            self.assertIn(expected, msgs[1]["content"], message)
            self.assertNotIn("Hinglish —", msgs[1]["content"])   # no fixed Hinglish rule any more
            self.assertEqual(msgs[-1]["role"], "system")         # the language reminder comes last
            self.assertIn(expected, msgs[-1]["content"])
        self.assertIn("Do not greet", msgs[-1]["content"])       # not the first message any more

    def test_chat_gets_tax_figures_from_the_tax_engine(self):
        self.update(salary=60000)
        with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("ok")) as create:
            self.client.post("/chat", headers=self.h, json={"message": "Old or new regime?"})
        system = create.call_args.kwargs["messages"][1]["content"]
        expected = main.calculate_tax(720000)
        self.assertIn(f"New regime tax: ₹{expected['new_regime_tax']:,}", system)
        self.assertIn(f"Old regime tax: ₹{expected['old_regime_tax']:,} with no deductions", system)
        self.assertEqual(main.tax_facts(0), "")

    def test_ongoing_chat_drops_repeated_greeting(self):
        self.assertEqual(main.drop_greeting("Namaste Test User! 🙏\n\nNew regime is better."), "New regime is better.")
        self.assertEqual(main.drop_greeting("नमस्ते!\nनई व्यवस्था बेहतर है।"), "नई व्यवस्था बेहतर है।")
        self.assertEqual(main.drop_greeting("Hike your SIP by 10%.\nThen review."), "Hike your SIP by 10%.\nThen review.")
        self.assertEqual(main.drop_greeting("Hi there!"), "Hi there!")      # never return an empty reply
        replies = [ai_reply("Namaste User! 🙏\n\nStart with ₹5,000."), ai_reply("Namaste User! 🙏\n\nAdd PPF.")]
        with mock.patch.object(main.client.chat.completions, "create", side_effect=replies):
            first  = self.client.post("/chat", headers=self.h, json={"message": "How do I start?"}).json()
            second = self.client.post("/chat", headers=self.h, json={"message": "What next?",
                                      "conversation_id": first["conversation_id"]}).json()["reply"]
        self.assertTrue(first["reply"].startswith("Namaste"))         # the first reply may greet
        self.assertEqual(second, "Add PPF.")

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

    def test_watchlist_prices_keep_the_decimals_they_need(self):
        import pandas as pd
        closes = {"DOGE-USD": [0.05, 0.047912], "EURUSD=X": [1.05, 1.06014], "ITC.NS": [300.0, 295.456]}

        def ticker(symbol):
            t = mock.Mock(fast_info=mock.Mock(currency="USD"))
            t.history.return_value = pd.DataFrame({"Close": closes[symbol]})
            return t
        with mock.patch.object(sys.modules["yfinance"], "Ticker", side_effect=ticker, create=True), \
                mock.patch.object(main, "yf", sys.modules["yfinance"]):
            r = self.client.post("/watchlist/prices", json={"symbols": list(closes)})
        self.assertEqual([p["price"] for p in r.json()["data"]], [0.047912, 1.0601, 295.46])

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


class ConversationApiTest(ApiTestCase):
    """Multiple chats: create, rename, delete, separate context, the move of old chats,
    and nobody can read, change or post into someone else's conversation."""
    def setUp(self):
        super().setUp()
        self.h = self.login(f"c{id(self)}@example.com")
        self.other = self.login(f"o{id(self)}@example.com")
        titles = mock.patch.object(main, "ai_title", side_effect=lambda m: f"About {m[:12]}")
        ai = mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("Answer."))
        self.titles, self.create = titles.start(), ai.start()
        self.addCleanup(titles.stop); self.addCleanup(ai.stop)

    def login(self, email):
        return {"Authorization": f"Bearer {self.register(email)['token']}"}

    def chat(self, message, conversation_id=None, h=None):
        body = {"message": message, **({"conversation_id": conversation_id} if conversation_id else {})}
        return self.client.post("/chat", headers=h or self.h, json=body)

    def sent_texts(self):
        return [m["content"] for m in self.create.call_args.kwargs["messages"]]

    def listed(self, h=None):
        return self.client.get("/conversations", headers=h or self.h).json()["conversations"]

    def test_new_chat_gets_a_title_and_follow_ups_keep_context(self):
        first = self.chat("How do I start a SIP?").json()
        self.assertEqual((first["created"], first["title"]), (True, "About How do I sta"))
        cid = first["conversation_id"]
        second = self.chat("And how much a month?", cid).json()
        self.assertEqual((second["conversation_id"], second["created"], second["title"]), (cid, False, first["title"]))
        self.assertIn("How do I start a SIP?", self.sent_texts())
        self.assertIn("Answer.", self.sent_texts())
        self.titles.assert_called_once_with("How do I start a SIP?")       # only the first message names a chat
        got = self.client.get(f"/conversations/{cid}/messages", headers=self.h).json()
        self.assertEqual(got["conversation"]["title"], first["title"])
        self.assertEqual([(m["role"], m["content"]) for m in got["messages"]],
                         [("user", "How do I start a SIP?"), ("assistant", "Answer."),
                          ("user", "And how much a month?"), ("assistant", "Answer.")])
        self.assertTrue(all(m["created_at"].endswith("Z") for m in got["messages"]))

    def test_two_conversations_do_not_mix_context(self):
        a = self.chat("Tell me about TCS").json()["conversation_id"]
        b = self.chat("Old or new tax regime?").json()["conversation_id"]
        self.assertNotEqual(a, b)
        self.chat("What about its P/E?", a)
        self.assertIn("Tell me about TCS", self.sent_texts())
        self.assertNotIn("Old or new tax regime?", self.sent_texts())
        self.chat("Which saves more?", b)
        self.assertIn("Old or new tax regime?", self.sent_texts())
        self.assertNotIn("Tell me about TCS", self.sent_texts())
        self.assertNotIn("What about its P/E?", self.sent_texts())
        self.assertEqual([c["id"] for c in self.listed()], [b, a])        # most recent activity first

    def test_create_rename_and_delete(self):
        blank = self.client.post("/conversations", headers=self.h)
        self.assertEqual(blank.status_code, 200, blank.text)
        c = blank.json()["conversation"]
        self.assertEqual(c["title"], "New chat")
        named = self.client.post("/conversations", headers=self.h, json={"title": "  Tax   plan "}).json()["conversation"]
        self.assertEqual(named["title"], "Tax plan")
        r = self.client.patch(f"/conversations/{c['id']}", headers=self.h, json={"title": "  My   SIP questions "})
        self.assertEqual((r.status_code, r.json()["conversation"]["title"]), (200, "My SIP questions"))
        self.assertIn("My SIP questions", [x["title"] for x in self.listed()])
        self.assertEqual(self.client.delete(f"/conversations/{c['id']}", headers=self.h).status_code, 200)
        gone = self.client.get(f"/conversations/{c['id']}/messages", headers=self.h)
        self.assertEqual((gone.status_code, gone.json()["detail"]), (404, main.CHAT_NOT_FOUND))
        self.assertEqual(self.client.delete(f"/conversations/{c['id']}", headers=self.h).status_code, 404)
        self.assertEqual([x["id"] for x in self.listed()], [named["id"]])

    def test_deleting_a_chat_deletes_its_messages(self):
        cid = self.chat("Something private").json()["conversation_id"]
        self.client.delete(f"/conversations/{cid}", headers=self.h)
        self.assertEqual(sql("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", (cid,)), 0)

    def test_bad_input_is_rejected(self):
        cid = self.client.post("/conversations", headers=self.h).json()["conversation"]["id"]
        for body in ({"title": ""}, {"title": "   "}, {"title": "x" * 81}, {}):
            self.assertEqual(self.client.patch(f"/conversations/{cid}", headers=self.h, json=body).status_code, 422, body)
        self.assertEqual(self.client.post("/conversations", headers=self.h, json={"title": "x" * 81}).status_code, 422)
        self.assertEqual(self.client.get("/conversations/abc/messages", headers=self.h).status_code, 422)
        for bad in (0, -3, "abc"):
            self.assertEqual(self.client.post("/chat", headers=self.h, json={"message": "hi", "conversation_id": bad}).status_code, 422, bad)
        missing = self.chat("hi", 999999)
        self.assertEqual((missing.status_code, missing.json()["detail"]), (404, main.CHAT_NOT_FOUND))
        self.create.assert_not_called()
        self.titles.assert_not_called()

    def test_someone_elses_conversation_is_invisible(self):
        mine = self.chat("My private question").json()["conversation_id"]
        self.create.reset_mock()
        o = self.other
        self.assertEqual(self.client.get(f"/conversations/{mine}/messages", headers=o).status_code, 404)
        self.assertEqual(self.client.patch(f"/conversations/{mine}", headers=o, json={"title": "hacked"}).status_code, 404)
        self.assertEqual(self.client.delete(f"/conversations/{mine}", headers=o).status_code, 404)
        self.assertEqual(self.chat("Show me their chat", mine, h=o).status_code, 404)
        self.create.assert_not_called()                                   # nothing of theirs reached the AI
        self.assertEqual(self.listed(o), [])
        self.assertEqual(self.client.get("/chat/history", headers=o).json()["messages"], [])
        self.assertEqual(self.client.delete("/chat/history", headers=o).status_code, 200)
        got = self.client.get(f"/conversations/{mine}/messages", headers=self.h).json()
        self.assertEqual(got["conversation"]["title"], "About My private q")
        self.assertEqual([m["content"] for m in got["messages"]], ["My private question", "Answer."])

    def test_every_endpoint_needs_login(self):
        for method, url, body in (("get", "/conversations", None), ("post", "/conversations", {"title": "x"}),
                                  ("get", "/conversations/1/messages", None), ("patch", "/conversations/1", {"title": "x"}),
                                  ("delete", "/conversations/1", None), ("get", "/chat/history", None),
                                  ("delete", "/chat/history", None)):
            kwargs = {"json": body} if body else {}
            self.assertEqual(getattr(self.client, method)(url, **kwargs).status_code, 401, url)
            self.assertEqual(getattr(self.client, method)(url, headers={"Authorization": "Bearer junk"}, **kwargs).status_code, 401, url)

    def test_failed_reply_starts_no_conversation(self):
        self.create.side_effect = RuntimeError("groq down")
        self.assertEqual(self.chat("hi").status_code, 500)
        self.create.side_effect = None
        self.create.return_value = ai_reply(None)
        self.assertEqual(self.chat("hi").status_code, 503)
        self.assertEqual(self.listed(), [])

    def test_old_clients_history_endpoints_use_the_latest_chat(self):
        a = self.chat("First chat").json()["conversation_id"]
        b = self.chat("Second chat").json()["conversation_id"]
        history = self.client.get("/chat/history", headers=self.h).json()["messages"]
        self.assertEqual(history, [{"role": "user", "content": "Second chat"}, {"role": "assistant", "content": "Answer."}])
        self.assertEqual(self.client.get("/auth/me", headers=self.h).json()["profile"]["conversation"], history)
        self.assertEqual(self.client.delete("/chat/history", headers=self.h).status_code, 200)
        self.assertEqual([c["id"] for c in self.listed()], [a])           # only the latest one went
        self.assertNotEqual(b, a)
        self.assertEqual(self.client.get("/chat/history", headers=self.h).json()["messages"][0]["content"], "First chat")

    def old_chat_of(self, user_id):
        return sql("SELECT conversation FROM user_profiles WHERE user_id = ?", (user_id,))

    def write_old_chat(self, user_id, value):
        sql("UPDATE user_profiles SET conversation = ? WHERE user_id = ?", (value, user_id))

    def test_old_chat_moves_into_earlier_chat_once(self):
        import json
        reg = self.register(f"m{id(self)}@example.com")
        uid, h = reg["user"]["id"], {"Authorization": f"Bearer {reg['token']}"}
        old = [{"role": "user", "content": "Pehla sawaal"}, {"role": "assistant", "content": "Pehla jawab"},
               {"role": "system", "content": "not a chat message"}, "junk",
               {"role": "user", "content": "Doosra sawaal"}, {"role": "assistant", "content": "Theek hai"}]
        self.write_old_chat(uid, json.dumps(old))
        broken = self.register(f"b{id(self)}@example.com")
        self.write_old_chat(broken["user"]["id"], "not json")

        self.assertGreaterEqual(main.conversations.migrate_profile_history(), 1)
        convs = self.listed(h)
        self.assertEqual([c["title"] for c in convs], ["Earlier chat"])
        self.assertTrue(convs[0]["updated_at"].endswith("Z"))
        kept = [("user", "Pehla sawaal"), ("assistant", "Pehla jawab"), ("user", "Doosra sawaal"), ("assistant", "Theek hai")]
        got = self.client.get(f"/conversations/{convs[0]['id']}/messages", headers=h).json()["messages"]
        self.assertEqual([(m["role"], m["content"]) for m in got], kept)
        self.assertEqual(self.old_chat_of(uid), "[]")
        as_before = [{"role": r, "content": c} for r, c in kept]          # what old clients read
        self.assertEqual(self.client.get("/auth/me", headers=h).json()["profile"]["conversation"], as_before)
        self.assertEqual(self.client.get("/chat/history", headers=h).json()["messages"], as_before)

        main.conversations.migrate_profile_history()                      # every start runs it: no copies
        self.assertEqual(len(self.listed(h)), 1)
        self.assertEqual(self.old_chat_of(broken["user"]["id"]), "not json")   # left alone, not lost
        self.assertEqual(self.listed({"Authorization": f"Bearer {broken['token']}"}), [])

        self.chat("Aur?", convs[0]["id"], h=h)                           # the moved chat carries on
        self.assertIn("Pehla sawaal", self.sent_texts())

    def test_titles_are_short_and_fall_back_to_the_first_words(self):
        c = main.conversations
        self.assertEqual(c.clean_title('"Starting a SIP."'), "Starting a SIP")
        self.assertEqual(c.clean_title("**Title: Tax regime choice**\nmore text"), "Tax regime choice")
        self.assertEqual(c.clean_title("SIP कैसे शुरू करें।"), "SIP कैसे शुरू करें")
        long = c.clean_title("word " * 30)
        self.assertTrue(long.endswith("…") and len(long) <= 61, long)
        self.assertEqual(c.fallback_title("  How   do I start a SIP with 5000 rupees  "), "How do I start a SIP…")
        self.assertEqual(c.fallback_title("hi"), "hi")
        with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply('"Starting a SIP."')) as create:
            self.assertEqual(c.ai_title("How do I start a SIP?"), "Starting a SIP")
        self.assertIn("How do I start a SIP?", create.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(create.call_args.kwargs["timeout"], 8)
        for effect in ({"side_effect": RuntimeError("down")}, {"return_value": ai_reply("")}):
            with mock.patch.object(main.client.chat.completions, "create", **effect):
                self.assertEqual(c.ai_title("Mujhe tax bachana hai is saal"), "Mujhe tax bachana hai is saal")


VALID_LESSON = """---
title: Test lesson
summary: A lesson for tests.
minutes: 3
---
Some reading.

## Example
Spend ₹100.

## Quiz

### First?
- [x] Yes
- [ ] No
> Because.

### Second?
- [ ] A
- [x] B
- [ ] C
> B it is.

### Third?
- [ ] Up
- [x] Down
> Down.
"""


class LessonContentTest(unittest.TestCase):
    """The lesson files in lessons/ and the parser that reads them."""
    def test_every_lesson_file_is_valid(self):
        learn = main.learn
        cat = learn.load_catalog(learn.LESSONS_DIR)
        self.assertEqual(cat["problems"], [])
        self.assertEqual([t["id"] for t in cat["tracks"]],
                         ["money-basics", "investing", "stock-market", "technical-analysis", "tax"])
        self.assertTrue(all(t["lessons"] for t in cat["tracks"]))
        on_disk = {f[:-3] for f in os.listdir(learn.LESSONS_DIR) if f.endswith(".md")}
        self.assertEqual(on_disk, set(cat["lessons"]))                # no file left out of tracks.json
        for lesson in cat["lessons"].values():
            self.assertIn("₹", lesson["example"], lesson["id"])
            self.assertTrue(3 <= len(lesson["quiz"]) <= 5, lesson["id"])

    def test_parser_reads_a_lesson(self):
        lesson = main.learn.parse_lesson(VALID_LESSON.replace("\n", "\r\n"))
        self.assertEqual((lesson["title"], lesson["minutes"], lesson["reading"], lesson["example"]),
                         ("Test lesson", 3, "Some reading.", "Spend ₹100."))
        self.assertEqual([q["answer"] for q in lesson["quiz"]], [0, 1, 1])
        self.assertEqual(lesson["quiz"][1], {"question": "Second?", "options": ["A", "B", "C"], "answer": 1, "explanation": "B it is."})

    def test_parser_rejects_broken_lessons(self):
        LessonError = main.learn.LessonError
        broken = {
            "no header": VALID_LESSON.split("---\n", 2)[2],
            "missing summary": VALID_LESSON.replace("summary: A lesson for tests.\n", ""),
            "bad minutes": VALID_LESSON.replace("minutes: 3", "minutes: soon"),
            "no example": VALID_LESSON.replace("## Example\nSpend ₹100.\n", ""),
            "two answers": VALID_LESSON.replace("- [ ] No", "- [x] No"),
            "no answer": VALID_LESSON.replace("- [x] Yes", "- [ ] Yes"),
            "no explanation": VALID_LESSON.replace("> Because.\n", ""),
            "one option": VALID_LESSON.replace("- [x] Yes\n- [ ] No\n", "- [x] Yes\n"),
            "too few questions": VALID_LESSON.split("### Third?")[0],
            "stray text": VALID_LESSON.replace("- [ ] Up", "Up"),
        }
        for name, text in broken.items():
            with self.subTest(name), self.assertRaises(LessonError):
                main.learn.parse_lesson(text)

    def test_a_broken_file_is_skipped_and_edits_apply_without_restart(self):
        learn = main.learn
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(learn, "LESSONS_DIR", __import__("pathlib").Path(tmp)), \
                mock.patch.dict(learn._cache, {"signature": None, "catalog": None}):
            with open(os.path.join(tmp, "tracks.json"), "w", encoding="utf-8") as f:
                f.write('[{"id": "t", "title": "T", "lessons": ["good", "bad", "missing", "Bad Id"]}]')
            with open(os.path.join(tmp, "good.md"), "w", encoding="utf-8") as f:
                f.write(VALID_LESSON)
            with open(os.path.join(tmp, "bad.md"), "w", encoding="utf-8") as f:
                f.write(VALID_LESSON.replace("## Quiz", "## Questions"))
            cat = learn.catalog()
            self.assertEqual(list(cat["lessons"]), ["good"])
            self.assertEqual(len(cat["problems"]), 3)
            with open(os.path.join(tmp, "good.md"), "w", encoding="utf-8") as f:
                f.write(VALID_LESSON.replace("title: Test lesson", "title: Edited lesson") + "\n")
            self.assertEqual(learn.catalog()["lessons"]["good"]["title"], "Edited lesson")


class LearnApiTest(ApiTestCase):
    """Lessons are public; quizzes score for everyone but save progress only when logged in."""
    def setUp(self):
        super().setUp()
        self.h = self.login(f"l{id(self)}@example.com")
        self.other = self.login(f"m{id(self)}@example.com")
        self.rows_before = self.saved_rows()             # the test database is shared by every test

    def login(self, email):
        return {"Authorization": f"Bearer {self.register(email)['token']}"}

    def answers(self, lesson_id, wrong=0):
        """The right answers, with the first `wrong` of them changed to a wrong option."""
        quiz = main.learn.get_lesson(lesson_id)["quiz"]
        return [(q["answer"] + 1) % len(q["options"]) if i < wrong else q["answer"] for i, q in enumerate(quiz)]

    def quiz(self, lesson_id, answers, h=None):
        return self.client.post(f"/learn/lessons/{lesson_id}/quiz", headers=h or {}, json={"answers": answers})

    def progress(self, h=None):
        r = self.client.get("/learn/progress", headers=h or self.h)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def saved_rows(self):
        return sql("SELECT COUNT(*) FROM lesson_progress")

    def new_rows(self):
        return self.saved_rows() - self.rows_before

    def test_tracks_and_lessons_are_public_and_hide_answers(self):
        tracks = self.client.get("/learn/tracks").json()["tracks"]
        self.assertEqual([t["title"] for t in tracks], ["Money basics", "Investing", "Stock market", "Technical analysis", "Tax"])
        self.assertEqual(set(tracks[0]["lessons"][0]), {"id", "title", "summary", "minutes"})
        r = self.client.get("/learn/lessons/budget")
        self.assertEqual(r.status_code, 200, r.text)
        lesson = r.json()["lesson"]
        self.assertEqual((lesson["track"]["id"], lesson["position"], lesson["count"]), ("money-basics", 1, 3))
        self.assertIsNone(lesson["prev"])
        self.assertEqual(lesson["next"]["id"], "emergency-fund")
        self.assertIn("₹", lesson["example"])
        self.assertTrue(all(set(q) == {"question", "options"} for q in lesson["quiz"]))
        last = self.client.get("/learn/lessons/compounding").json()["lesson"]
        self.assertEqual(last["next"]["id"], "sip")                          # next runs across tracks

    def test_unknown_lesson_is_404(self):
        for path in ("/learn/lessons/nope", "/learn/lessons/Budget", "/learn/lessons/budget.md"):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 404, path)
            self.assertEqual(r.json()["detail"], main.LESSON_NOT_FOUND)
        self.assertEqual(self.client.get("/learn/lessons/..%2Fmain").status_code, 404)
        self.assertEqual(self.quiz("nope", [0, 0, 0], self.h).status_code, 404)

    def test_quiz_scores_correctly_when_logged_out_and_saves_nothing(self):
        right = self.quiz("rsi", self.answers("rsi")).json()
        total = len(main.learn.get_lesson("rsi")["quiz"])
        self.assertEqual((right["score"], right["total"], right["percent"], right["saved"]), (total, total, 100, False))
        self.assertIsNone(right["progress"])
        self.assertTrue(all(r["correct"] and r["explanation"] for r in right["results"]))
        one_wrong = self.quiz("rsi", self.answers("rsi", wrong=1)).json()
        self.assertEqual(one_wrong["score"], total - 1)
        self.assertFalse(one_wrong["results"][0]["correct"])
        self.assertEqual(one_wrong["results"][0]["answer"], main.learn.get_lesson("rsi")["quiz"][0]["answer"])
        self.assertEqual(self.new_rows(), 0)

    def test_progress_saves_the_best_score(self):
        first = self.quiz("budget", self.answers("budget", wrong=2), self.h).json()
        self.assertEqual((first["saved"], first["percent"], first["progress"]["quiz_score"]), (True, 50, 50))
        got = self.progress()
        self.assertEqual([(p["lesson_id"], p["quiz_score"]) for p in got["progress"]], [("budget", 50)])
        self.assertTrue(got["progress"][0]["completed_at"].endswith("Z"))
        self.assertEqual(got["next"]["id"], "emergency-fund")
        self.quiz("budget", self.answers("budget"), self.h)
        worse = self.quiz("budget", self.answers("budget", wrong=4), self.h).json()
        self.assertEqual((worse["percent"], worse["progress"]["quiz_score"]), (0, 100))   # best score kept
        self.assertGreater(worse["progress"]["completed_at"], got["progress"][0]["completed_at"])
        self.assertEqual(self.new_rows(), 1)

    def test_progress_is_private_and_needs_login(self):
        self.quiz("sip", self.answers("sip"), self.h)
        theirs = self.progress(self.other)
        self.assertEqual(theirs["progress"], [])
        self.assertEqual(theirs["next"]["id"], "budget")                   # nothing done: start at the start
        self.assertEqual(self.client.get("/learn/progress").status_code, 401)
        bad = {"Authorization": "Bearer not-a-real-token"}
        self.assertEqual(self.client.get("/learn/progress", headers=bad).status_code, 401)
        self.assertEqual(self.quiz("sip", self.answers("sip"), bad).status_code, 401)   # a bad token is not "logged out"

    def test_continue_where_you_left_off(self):
        self.quiz("compounding", self.answers("compounding"), self.h)
        self.assertEqual(self.progress()["next"]["id"], "sip")               # after the latest, across tracks
        self.quiz("capital-gains", self.answers("capital-gains"), self.h)
        self.assertEqual(self.progress()["next"]["id"], "budget")            # the very last: first one not done
        for lesson_id in main.learn.catalog()["order"]:
            self.quiz(lesson_id, self.answers(lesson_id), self.h)
        done = self.progress()
        self.assertIsNone(done["next"])
        self.assertEqual(len(done["progress"]), len(main.learn.catalog()["order"]))

    def test_quiz_rejects_bad_answers(self):
        n = len(main.learn.get_lesson("macd")["quiz"])
        cases = {
            "too few": [0] * (n - 1),
            "too many": [0] * (n + 1),
            "out of range": [9] + [0] * (n - 1),
            "negative": [-1] + [0] * (n - 1),
        }
        for name, answers in cases.items():
            with self.subTest(name):
                r = self.quiz("macd", answers, self.h)
                self.assertEqual(r.status_code, 422)
                self.assertIsInstance(r.json()["detail"], str)
        self.assertEqual(self.quiz("macd", ["a"] * n, self.h).status_code, 422)
        self.assertEqual(self.client.post("/learn/lessons/macd/quiz", json={}).status_code, 422)
        self.assertEqual(self.new_rows(), 0)

    def test_chat_can_use_a_lesson_as_context(self):
        titles = mock.patch.object(main, "ai_title", return_value="RSI chat")
        ai = mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("Answer."))
        titles.start(); create = ai.start()
        self.addCleanup(titles.stop); self.addCleanup(ai.stop)
        r = self.client.post("/chat", headers=self.h, json={"message": "Explain this simply", "lesson_id": "rsi"})
        self.assertEqual(r.status_code, 200, r.text)
        prompt = lambda: next(m["content"] for m in create.call_args.kwargs["messages"] if "You are FinMate AI" in m["content"])
        system = prompt()
        self.assertIn("LESSON THE USER IS STUDYING", system)
        self.assertIn("Lesson: What is RSI?", system)
        self.assertIn("RS = ₹6 ÷ ₹3", system)
        create.reset_mock()
        plain = self.client.post("/chat", headers=self.h, json={"message": "Hi"})
        self.assertNotIn("LESSON THE USER IS STUDYING", prompt())
        self.assertEqual(plain.status_code, 200)
        create.reset_mock()
        missing = self.client.post("/chat", headers=self.h, json={"message": "Hi", "lesson_id": "nope"})
        self.assertEqual((missing.status_code, missing.json()["detail"]), (404, main.LESSON_NOT_FOUND))
        create.assert_not_called()
        self.assertEqual(self.client.post("/chat", headers=self.h, json={"message": "Hi", "lesson_id": "x" * 65}).status_code, 422)
        self.assertEqual(self.client.post("/chat", json={"message": "Hi", "lesson_id": "rsi"}).status_code, 401)


NO_EVENTS = {"calendar": {}, "dividends": [], "splits": []}
CAL_RAW = {      # fetch_symbol() results, as Yahoo would give them
    "RELIANCE.NS": {"calendar": {"earnings": ["2027-01-15"], "ex_dividend": "2026-06-05", "dividend_paid": None,
                                 "eps_avg": 18.0, "eps_low": 17.2, "eps_high": 19.1},
                    "dividends": [("2025-08-14", 5.5), ("2026-06-05", 6.0)], "splits": []},
    "TCS.NS": {"calendar": {"earnings": ["2027-01-09", "2027-01-13"], "ex_dividend": "2027-01-20",
                            "dividend_paid": "2027-02-05", "eps_avg": None},
               "dividends": [("2026-10-14", 12.0)], "splits": []},
    "TECHM.NS": {"calendar": {}, "dividends": [], "splits": [("2026-12-10", 2.0)]},
    "IRCTC.NS": {"calendar": {"earnings": ["2027-01-05"]}, "dividends": [("2026-12-15", 4.0)], "splits": [("2026-12-15", 1.5)]},
}
IPO_FILE = {"updated": "2026-12-19", "ipos": [
    {"name": "Alpha Pumps", "open": "2026-12-22", "close": "2026-12-24", "listing": "2026-12-29",
     "price_band": [134, 142], "lot_size": 105, "exchanges": ["NSE", "BSE"], "source": "https://example.com/alpha"},
    {"name": "Broken Dates", "open": "2026-12-24", "close": "2026-12-22"},
    {"name": "Typo Field", "open": "2027-01-04", "close": "2027-01-06", "lotsize": 50},
    {"name": "Gamma Steel", "board": "SME", "open": "2026-12-28", "close": "2026-12-30"},
]}


class CalendarParsingTest(unittest.TestCase):
    """The pieces that turn Yahoo's data and ipos.json into events."""
    def setUp(self):
        self.ec = main.events_calendar

    def test_results_date_from_yahoos_calendar_page(self):
        def page(*dates):
            return "<p>May 1, 2027 at 5 AM EST</p><table>" + "".join(f"<td>  {d} </td>" for d in dates) + "</table><p>June 1, 2027 at 5 AM EDT</p>"
        read, today = self.ec.read_results_page, date(2026, 12, 27)
        rows = page("January 28, 2027 at 5 AM EST", "November 2, 2026 at 7 AM EST", "July 31, 2026 at 7 AM EDT")
        self.assertEqual(read(rows, "ITC.NS", today), ["2027-01-28"])
        self.assertEqual(read(page("April 12, 2027 at 7:30 PM EDT"), "TCS.NS", today), ["2027-04-13"])   # already the 13th in India
        self.assertEqual(read(page("April 12, 2027 at 7:30 PM EDT"), "AAPL", today), ["2027-04-12"])
        self.assertEqual(read(page("November 2, 2026 at 7 AM EST"), "ITC.NS", today), [])
        self.assertEqual(read(page("Smarch 2, 2027 at 7 AM EST"), "ITC.NS", today), [])
        with self.assertRaises(self.ec.NoData):
            read("<p>Something went wrong</p>", "ITC.NS", today)

    def test_the_page_is_used_only_when_yahoo_refuses_its_calendar(self):
        ec, hist = self.ec, mock.Mock(empty=False, columns=[])
        for r in (ec.calendar_refusals, ec.page_refusals):
            r.reset(); self.addCleanup(r.reset)

        def fetch(calendar, page):
            ticker = mock.Mock(calendar=calendar); ticker.history.return_value = hist
            with mock.patch.object(sys.modules["yfinance"], "Ticker", return_value=ticker, create=True), \
                 mock.patch.object(ec, "fetch_results_page", side_effect=page) as asked, \
                 mock.patch.object(ec, "today_ist", return_value=date(2026, 12, 27)):
                raw = ec.fetch_symbol("ITC.NS")
            return raw["calendar"]["earnings"], raw["results_known"], asked.call_count
        table = "<table>January 28, 2027 at 5 AM EST</table>"
        self.assertEqual(fetch({"Earnings Date": [date(2027, 1, 29)]}, [table]), (["2027-01-29"], True, 0))
        self.assertEqual(fetch({}, [table]), (["2027-01-28"], True, 1))
        self.assertEqual(fetch({}, ["<table></table>"]), ([], True, 1))           # none announced yet
        self.assertEqual(fetch({}, OSError("blocked")), ([], False, 1))
        self.assertTrue(ec.calendar_refusals.paused())                            # three refusals in a row
        for _ in range(4):                                                        # a slow page is not a refusal: keep asking
            self.assertEqual(fetch({}, OSError("timed out")), ([], False, 1))
        self.assertFalse(ec.page_refusals.paused())
        no = OSError("403"); no.response = mock.Mock(status_code=403)
        self.assertEqual([fetch({}, no)[2] for _ in range(4)], [1, 1, 1, 0])
        ec.page_refusals.reset()
        self.assertEqual(fetch({"Earnings Date": [date(2027, 1, 29)]}, [table]), (["2027-01-28"], True, 1))

    def test_the_slow_page_is_skipped_when_there_are_no_prices(self):
        ec = self.ec
        for r in (ec.calendar_refusals, ec.page_refusals):
            r.reset(); self.addCleanup(r.reset)
        ticker = mock.Mock(calendar={}); ticker.history.return_value = mock.Mock(empty=True)
        with mock.patch.object(sys.modules["yfinance"], "Ticker", return_value=ticker, create=True), \
             mock.patch.object(ec, "fetch_results_page") as page, self.assertRaises(ec.NoData):
            ec.fetch_symbol("ITC.NS")
        page.assert_not_called()

    def test_words_and_amounts(self):
        ec = self.ec
        self.assertEqual([ec.ratio_text(x) for x in (2.0, 1.5, 0.5, 0.2, 10.0)], ["2-for-1", "3-for-2", "1-for-2", "1-for-5", "10-for-1"])
        self.assertEqual([ec.money(6.0, "INR"), ec.money(5.5, "INR"), ec.money(12.25, "USD"), ec.money(1234.5, "INR"), ec.money(3, None)],
                         ["₹6", "₹5.5", "$12.25", "₹1,234.5", "3"])
        for s in ("RELIANCE.NS", "BAJAJ-AUTO.NS", "M&M.NS", "TCS.BO", "AAPL"):
            self.assertTrue(ec.has_events(s), s)
        for s in ("^NSEI", "INR=X", "GC=F", "BTC-USD", "ETH-INR", "", "reliance.ns"):
            self.assertFalse(ec.has_events(s), s)

    def test_plain_calendar_reads_yahoos_shapes(self):
        from datetime import datetime
        cal = self.ec.plain_calendar({"Earnings Date": [date(2027, 1, 13), datetime(2027, 1, 9, 10, 30)],
                                      "Ex-Dividend Date": date(2026, 6, 5), "Earnings Average": 18.5,
                                      "Earnings Low": float("nan"), "Earnings High": True, "Revenue Average": 5})
        self.assertEqual(cal, {"earnings": ["2027-01-09", "2027-01-13"], "ex_dividend": "2026-06-05", "dividend_paid": None,
                               "eps_avg": 18.5, "eps_low": None, "eps_high": None})
        self.assertEqual(self.ec.plain_calendar({"Earnings Date": date(2027, 2, 1)})["earnings"], ["2027-02-01"])
        self.assertEqual(self.ec.plain_calendar({})["earnings"], [])

    def test_broken_ipo_entries_are_rejected(self):
        good = {"name": "Alpha", "open": "2026-12-22", "close": "2026-12-24"}
        self.assertEqual(self.ec.parse_ipo(good)["id"], "alpha")
        cases = [
            ("should be an object", ["Alpha"]),
            ('"name" is missing', {**good, "name": " "}),
            ('"open" should be a date', {**good, "open": "22-12-2026"}),
            ('"close" is not a real date', {**good, "close": "2026-02-30"}),
            ('"close" is before "open"', {**good, "close": "2026-12-21"}),
            ('"listing" is before "close"', {**good, "listing": "2026-12-23"}),
            ('"allotment" should fall between', {**good, "allotment": "2026-12-30", "listing": "2026-12-29"}),
            ('"price_band" should be [low, high]', {**good, "price_band": [100]}),
            ('"price_band" low is above high', {**good, "price_band": [150, 140]}),
            ('"price_band" should be a positive number', {**good, "price_band": ["100", 140]}),
            ('"lot_size" should be a positive whole number', {**good, "lot_size": 10.5}),
            ('"board" should be', {**good, "board": "Main"}),
            ('"exchanges" should list', {**good, "exchanges": ["NYSE"]}),
            ('"symbol" should look like', {**good, "symbol": "ALPHA"}),
            ('"source" should be an https:// link', {**good, "source": "http://example.com"}),
            ('unknown field "lotsize"', {**good, "lotsize": 50}),
        ]
        for message, raw in cases:
            with self.subTest(message):
                with self.assertRaises(ValueError) as cm:
                    self.ec.parse_ipo(raw)
                self.assertIn(message, str(cm.exception))


class CalendarApiTest(ApiTestCase):
    """GET /calendar: needs a login, checks its dates, shows only the caller's watchlist,
    caches Yahoo per day, and still answers when Yahoo or the IPO file fails."""
    TODAY = date(2026, 12, 20)
    RANGE = "/calendar?from=2026-12-01&to=2027-01-31"

    def setUp(self):
        super().setUp()
        self.ec = main.events_calendar
        self.reset()
        self.addCleanup(self.reset)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ipo_path = Path(tmp.name) / "ipos.json"
        self.write_ipos(IPO_FILE)
        self.today = self.patch("today_ist", return_value=self.TODAY)
        self.fetch = self.patch("fetch_symbol", side_effect=lambda s: CAL_RAW.get(s, NO_EVENTS))
        self.patch("IPOS_FILE", self.ipo_path)
        self.h = self.login(f"c{id(self)}@example.com")
        self.other = self.login(f"d{id(self)}@example.com")
        r = self.client.put("/watchlist", headers=self.h, json={"watchlist": [
            {"symbol": "IRCTC.NS", "name": "IRCTC"}, {"symbol": "BTC-USD", "name": "Bitcoin"},
            {"symbol": "RELIANCE.NS", "name": "Reliance"}]})
        self.assertEqual(r.status_code, 200, r.text)

    def patch(self, name, new=mock.DEFAULT, **kw):
        """Patch events_calendar.<name> for this test only (patch.stopall would also undo setUpModule's fakes)."""
        p = mock.patch.object(self.ec, name, new, **kw)
        self.addCleanup(p.stop)
        return p.start()

    def reset(self):
        with self.ec._lock:
            self.ec._cache.clear(); self.ec._inflight.clear()
            self.ec._ipo_cache.update(sig=None, data=None)

    def login(self, email):
        return {"Authorization": f"Bearer {self.register(email)['token']}"}

    def write_ipos(self, data):
        self.ipo_path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")

    def get(self, url=None, h=None):
        r = self.client.get(url or self.RANGE, headers=h or self.h)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    @staticmethod
    def brief(events):
        return [(e["date"], e["type"], e["symbol"] or e["name"]) for e in events]

    def test_says_when_results_dates_are_missing_and_tries_again_later(self):
        self.assertEqual(self.get()["sources"]["stocks"]["results_missing"], 0)
        self.reset()
        self.fetch.side_effect = lambda s: dict(CAL_RAW.get(s, NO_EVENTS), results_known=s not in ("TCS.NS", "TECHM.NS"))
        src = self.get()["sources"]["stocks"]
        self.assertEqual((src["status"], src["results_missing"]), ("ok", 2))
        asked = self.fetch.call_count
        self.get()
        self.assertEqual(self.fetch.call_count, asked)
        for entry in self.ec._cache.values():
            if entry["failed_at"]:
                entry["failed_at"] -= self.ec.RETRY_SECONDS + 1
        self.fetch.side_effect = lambda s: CAL_RAW.get(s, NO_EVENTS)
        self.assertEqual(self.get()["sources"]["stocks"]["results_missing"], 0)
        self.assertEqual(self.fetch.call_count, asked + 2)                        # only the two that were missing

    def test_watchlist_nifty_and_ipo_events_in_date_order(self):
        j = self.get()
        self.assertEqual(self.brief(j["events"]), [
            ("2026-12-10", "split", "TECHM.NS"),
            ("2026-12-15", "dividend", "IRCTC.NS"), ("2026-12-15", "split", "IRCTC.NS"),
            ("2026-12-22", "ipo", "Alpha Pumps"), ("2026-12-24", "ipo", "Alpha Pumps"),
            ("2026-12-28", "ipo", "Gamma Steel"), ("2026-12-29", "ipo", "Alpha Pumps"), ("2026-12-30", "ipo", "Gamma Steel"),
            ("2027-01-05", "results", "IRCTC.NS"), ("2027-01-09", "results", "TCS.NS"),
            ("2027-01-15", "results", "RELIANCE.NS"), ("2027-01-20", "dividend", "TCS.NS"),
        ])
        ev = {e["id"]: e for e in j["events"]}
        self.assertEqual([e["symbol"] for e in j["events"] if e["watchlist"]], ["IRCTC.NS", "IRCTC.NS", "IRCTC.NS", "RELIANCE.NS"])
        self.assertEqual(j["watchlist"], ["IRCTC.NS", "RELIANCE.NS"])              # crypto has no events: skipped
        self.assertNotIn(mock.call("BTC-USD"), self.fetch.call_args_list)
        self.assertIn(mock.call("IRCTC.NS"), self.fetch.call_args_list)
        irctc = ev["IRCTC.NS:dividend:2026-12-15"]
        self.assertEqual((irctc["name"], irctc["title"], irctc["details"]), ("IRCTC", "Dividend ₹4 a share", {"amount": 4.0, "currency": "INR"}))
        self.assertEqual(ev["IRCTC.NS:split:2026-12-15"]["title"], "Split or bonus, 3-for-2")
        rel = ev["RELIANCE.NS:results:2027-01-15"]
        self.assertEqual((rel["name"], rel["title"]), ("Reliance Industries", "Quarterly results"))
        self.assertEqual(rel["details"]["eps_estimate"], {"avg": 18.0, "low": 17.2, "high": 19.1, "currency": "INR"})
        tcs = ev["TCS.NS:results:2027-01-09"]
        self.assertEqual((tcs["title"], tcs["details"]), ("Quarterly results (expected)", {"estimated": True, "between": ["2027-01-09", "2027-01-13"]}))
        self.assertEqual(ev["TCS.NS:dividend:2027-01-20"]["details"], {"amount": None, "currency": "INR", "pay_date": "2027-02-05"})
        alpha = ev["ipo:alpha-pumps:listing"]
        self.assertEqual((alpha["title"], alpha["symbol"], alpha["watchlist"]), ("Lists on NSE and BSE", None, False))
        self.assertEqual((alpha["details"]["min_investment"], alpha["details"]["stage"], alpha["details"]["close"]), (14910, "listing", "2026-12-24"))
        self.assertEqual(ev["ipo:alpha-pumps:close"]["title"], "IPO closes (last day to apply)")
        self.assertEqual(j["sources"], {"stocks": {"status": "ok", "loaded": 51, "pending": 0, "failed": 0, "results_missing": 0},
                                        "ipos": {"status": "ok", "updated": "2026-12-19", "count": 2}})   # 2 broken entries skipped
        self.assertEqual((j["from"], j["to"]), ("2026-12-01", "2027-01-31"))

    def test_another_users_watchlist_stays_private(self):
        j = self.get(h=self.other)
        self.assertEqual(j["watchlist"], [])
        self.assertFalse(any(e["watchlist"] for e in j["events"]))
        self.assertNotIn("IRCTC.NS", {e["symbol"] for e in j["events"]})
        self.assertIn("RELIANCE.NS", {e["symbol"] for e in j["events"]})          # still a Nifty 50 stock

    def test_needs_a_login(self):
        self.assertEqual(self.client.get(self.RANGE).status_code, 401)
        self.assertEqual(self.client.get(self.RANGE, headers={"Authorization": "Bearer junk"}).status_code, 401)
        self.fetch.assert_not_called()

    def test_dates_are_checked(self):
        cases = [
            ("from=20-12-2026", "The start date should look like 2026-12-20."),
            ("from=2026-12-01&to=2026-13-01", "2026-13-01 is not a real date."),
            ("from=2027-01-10&to=2027-01-01", "The end date is before the start date."),
            ("from=2026-12-01&to=2027-04-01", "Pick a range of 100 days or less."),
            ("from=2028-01-01&to=2028-01-10", "Pick dates within a year of today."),
            ("to=" + "9" * 5000, "The end date should look like 2026-12-20."),
        ]
        for query, message in cases:
            with self.subTest(query[:40]):
                r = self.client.get(f"/calendar?{query}", headers=self.h)
                self.assertEqual((r.status_code, r.json()["detail"]), (422, message))
        self.fetch.assert_not_called()
        j = self.get("/calendar")                                                   # default: the next 30 days
        self.assertEqual((j["from"], j["to"]), ("2026-12-20", "2027-01-19"))

    def test_yahoo_is_asked_once_a_day(self):
        self.get(); self.get(h=self.other)
        self.assertEqual(self.fetch.call_count, 51)                                 # 50 Nifty stocks + IRCTC
        self.today.return_value = date(2026, 12, 21)
        self.get()
        self.assertEqual(self.fetch.call_count, 102)

    def test_yahoo_failing_still_answers_and_retries_later(self):
        self.fetch.side_effect = OSError("Yahoo is down")
        j = self.get()
        self.assertEqual({e["type"] for e in j["events"]}, {"ipo"})
        self.assertEqual(j["sources"]["stocks"], {"status": "unavailable", "loaded": 0, "pending": 0, "failed": 51, "results_missing": 0})
        self.get()
        self.assertEqual(self.fetch.call_count, 51)                                 # not again straight away
        for entry in self.ec._cache.values():
            entry["failed_at"] -= self.ec.RETRY_SECONDS + 1
        self.fetch.side_effect = lambda s: CAL_RAW.get(s, NO_EVENTS)
        self.assertEqual(self.get()["sources"]["stocks"]["status"], "ok")
        self.assertEqual(self.fetch.call_count, 102)

    def test_yesterdays_copy_is_kept_when_today_fails(self):
        self.get()
        self.today.return_value = date(2026, 12, 21)
        self.fetch.side_effect = OSError("Yahoo is down")
        j = self.get()
        self.assertEqual(j["sources"]["stocks"]["status"], "ok")
        self.assertIn("RELIANCE.NS:results:2027-01-15", {e["id"] for e in j["events"]})

    def test_slow_stocks_are_reported_pending_then_appear(self):
        release = threading.Event()
        self.addCleanup(release.set)
        def slow(symbol):
            if symbol == "RELIANCE.NS":
                release.wait(10)
            return CAL_RAW.get(symbol, NO_EVENTS)
        self.fetch.side_effect = slow
        with mock.patch.object(self.ec, "WAIT_SECONDS", 0.3):
            j = self.get()
        self.assertEqual(j["sources"]["stocks"], {"status": "loading", "loaded": 50, "pending": 1, "failed": 0, "results_missing": 0})
        self.assertNotIn("RELIANCE.NS", {e["symbol"] for e in j["events"]})
        release.set()
        self.ec._inflight["RELIANCE.NS"].result(5)
        j = self.get()
        self.assertEqual(j["sources"]["stocks"]["status"], "ok")
        self.assertIn("RELIANCE.NS:results:2027-01-15", {e["id"] for e in j["events"]})
        self.assertEqual(self.fetch.call_count, 51)

    def test_missing_or_broken_ipo_file_shows_no_ipos(self):
        self.ipo_path.unlink()
        j = self.get()
        self.assertEqual(j["sources"]["ipos"], {"status": "missing", "updated": None, "count": 0})
        self.assertNotIn("ipo", {e["type"] for e in j["events"]})
        self.assertTrue(j["events"])                                                # stock events still show
        self.write_ipos("{not json")
        self.assertEqual(self.get()["sources"]["ipos"]["status"], "error")
        self.write_ipos({"ipos": "none"})
        self.assertEqual(self.get()["sources"]["ipos"]["status"], "error")
        self.write_ipos({"updated": "2026-12-21", "ipos": [IPO_FILE["ipos"][0], IPO_FILE["ipos"][0]]})   # edits apply without a restart
        self.assertEqual(self.get()["sources"]["ipos"], {"status": "ok", "updated": "2026-12-21", "count": 1})   # duplicate skipped


# ─── Paper trading ────────────────────────────────────────────────
def _ist(y, mo, d, h=10, mi=0):
    import pytz
    return pytz.timezone("Asia/Kolkata").localize(datetime(y, mo, d, h, mi))


FRI = _ist(2026, 12, 18, 11)          # a Friday, NSE open
SUN = _ist(2026, 12, 20, 12)          # a Sunday
MON = _ist(2026, 12, 21, 10)          # a Monday, NSE open
UNITS = 10 ** 8                       # quantities are stored in hundred-millionths


def paper_quote(price, prev=None, at=MON, name="ITC Limited", currency="INR", kind="EQUITY", exchange=None, period=None):
    return {"price": price, "prev_close": prev, "at": at, "name": name, "currency": currency, "type": kind,
            "exchange": exchange, "period": period}


def paper_row(side, qty, price, charges=0, symbol="X.NS", at="2026-12-18T05:00:00Z", kind="india", currency="INR", fx=1.0):
    """A stored order, as paper_trading.replay reads it."""
    units = int(Decimal(str(qty)) * UNITS)
    return {"symbol": symbol, "name": "X", "kind": kind, "currency": currency, "side": side, "qty_units": units,
            "price": price, "fx_rate": fx, "value_paise": round(qty * price * fx * 100), "charges_paise": charges,
            "after_hours": 0, "created_at": at}


class PaperParsingTest(unittest.TestCase):
    """The pure rules: charges, market hours, input checks, kinds of asset, currencies, money
    formatting, average cost."""

    @classmethod
    def setUpClass(cls):
        cls.pt = main.paper_trading

    def amounts(self, kind, side, value):
        return {i["key"]: i["amount"] for i in self.pt.charges(kind, side, value)["items"]}

    def test_charges_for_indian_shares(self):
        buy = self.pt.charges("india", "BUY", 1_000_000)               # ₹10,000
        # brokerage ₹10 (0.1% < ₹20), STT ₹10, exchange ₹0.31, SEBI ₹0.01, stamp ₹1.50, GST 18% of ₹10.32
        self.assertEqual(self.amounts("india", "BUY", 1_000_000), {"brokerage": 1000, "stt": 1000, "exchange": 31, "sebi": 1, "stamp": 150, "gst": 186})
        self.assertEqual(buy["total"], 2368)
        sell = self.amounts("india", "SELL", 1_000_000)
        self.assertEqual(sell["dp"], 2000)
        self.assertNotIn("stamp", sell)
        self.assertEqual(sell["gst"], 546)                              # 18% of ₹30.32: DP charge included
        self.assertEqual(self.pt.charges("india", "SELL", 1_000_000)["total"], 4578)
        self.assertEqual(self.amounts("india", "BUY", 10_000_000)["brokerage"], 2000)

    def test_charges_for_other_markets(self):
        # ₹10,000 orders. World shares: 0.25% brokerage, 1% currency conversion, GST on brokerage.
        self.assertEqual(self.amounts("world", "BUY", 1_000_000), {"brokerage": 2500, "conversion": 10_000, "gst": 450})
        self.assertEqual(self.pt.charges("world", "SELL", 1_000_000)["total"], 12_950)
        self.assertEqual(self.amounts("crypto", "BUY", 1_000_000), {"fee": 2000, "gst": 360})
        self.assertEqual(self.amounts("forex", "SELL", 1_000_000), {"spread": 500})
        self.assertEqual(self.amounts("commodity", "BUY", 1_000_000), {"brokerage": 300, "gst": 54})
        self.assertEqual(self.amounts("commodity", "SELL", 1_000_000), {"brokerage": 300, "ctt": 100, "gst": 54})
        self.assertEqual(self.amounts("commodity", "BUY", 10_000_000)["brokerage"], 2000)   # capped at ₹20
        self.assertEqual(self.amounts("fund", "BUY", 1_000_000), {"stamp": 50})
        self.assertEqual(self.pt.charges("fund", "SELL", 1_000_000)["total"], 0)

    def test_market_hours(self):
        state = self.pt.market_state
        self.assertTrue(state(MON)["open"])
        self.assertTrue(state(_ist(2026, 12, 21, 9, 15))["open"])
        self.assertFalse(state(_ist(2026, 12, 21, 15, 30))["open"])
        self.assertIn("opens today", state(_ist(2026, 12, 21, 8, 0))["message"])
        self.assertIn("opens tomorrow", state(_ist(2026, 12, 21, 16, 0))["message"])
        self.assertIn("closed for the weekend. It opens tomorrow at 9:15 AM IST.", state(SUN)["message"])
        self.assertIn("closed for the weekend. It opens on Monday", state(_ist(2026, 12, 19, 12))["message"])
        self.assertIn("on Monday", state(_ist(2026, 12, 18, 15, 45))["message"])
        holiday = state(MON, last_session=date(2026, 12, 18))
        self.assertFalse(holiday["open"])
        self.assertIn("holiday", holiday["message"])
        self.assertTrue(state(_ist(2026, 12, 21, 9, 20), last_session=date(2026, 12, 18))["open"])  # prices may lag

    def test_each_market_says_whether_it_is_open(self):
        from datetime import timedelta
        status = self.pt.market_status
        fri_close = _ist(2026, 12, 18, 15, 30)
        closed = status("ITC.NS", "india", paper_quote(300.0, at=fri_close), SUN)
        self.assertFalse(closed["open"])
        self.assertIn("NSE is closed for the weekend. It opens tomorrow", closed["message"])
        self.assertIn("Orders fill at the last price, from Fri 18 Dec, 3:30 PM IST.", closed["message"])
        self.assertIn("no price for ITC.NS from today yet", status("ITC.NS", "india", paper_quote(300.0, at=fri_close), MON)["message"])
        self.assertEqual(status("ITC.NS", "india", paper_quote(300.0, at=MON), MON), {"open": True, "message": "NSE is open until 3:30 PM IST."})
        coin = paper_quote(50_000.0, at=SUN - timedelta(minutes=5), currency="USD", kind="CRYPTOCURRENCY")
        self.assertTrue(status("BTC-USD", "crypto", coin, SUN)["open"])                   # crypto never closes
        self.assertIn("no fresh price", status("BTC-USD", "crypto", coin, SUN + timedelta(hours=2))["message"])
        us_close = _ist(2026, 12, 19, 2, 30)                                             # 4:00 PM in New York
        self.assertIn("This market is closed now. Orders fill at the last price, from Sat 19 Dec, 2:30 AM IST.",
                      status("AAPL", "world", paper_quote(200.0, at=us_close, currency="USD"), SUN)["message"])
        live = paper_quote(200.0, at=SUN - timedelta(minutes=1), currency="USD", period=(SUN - timedelta(hours=1), SUN + timedelta(hours=5)))
        self.assertTrue(status("AAPL", "world", live, SUN)["open"])
        self.assertFalse(status("AAPL", "world", live, SUN + timedelta(hours=6))["open"])  # after the session's end
        self.assertIn("priced once a day", status("0P0000XVKP.BO", "fund", paper_quote(50.0, at=fri_close), SUN)["message"])

    def test_bad_input_is_refused_in_plain_english(self):
        for raw in (0, -1, "-1", "ten", "1e3", True, None, [], 10 ** 9 + 1, "٣", "0.123456789", float("nan"), ""):
            with self.subTest(qty=raw), self.assertRaises(self.pt.PaperError) as cm:
                self.pt.clean_qty(raw)
            self.assertEqual(cm.exception.status, 422)
        self.assertEqual([self.pt.clean_qty(v) for v in (5, 5.0, " 5 ", "5.", "0.5", 0.25, "0.00000001")],
                         [Decimal(5), Decimal(5), Decimal(5), Decimal(5), Decimal("0.5"), Decimal("0.25"), Decimal("0.00000001")])
        with self.assertRaises(self.pt.PaperError) as cm:
            self.pt.units_for(Decimal("1.5"), "india")
        self.assertIn("whole shares", cm.exception.message)
        with self.assertRaises(self.pt.PaperError) as cm:
            self.pt.units_for(Decimal("0.12345"), "world")
        self.assertIn("at most 4 decimal places for world shares", cm.exception.message)
        self.assertEqual(self.pt.units_for(Decimal("0.00000001"), "crypto"), 1)
        self.assertEqual(self.pt.units_for(Decimal("10"), "india"), 10 * UNITS)
        for raw in ("", "^NSEI", "A" * 30, "BAD SYMBOL", "ITC/NS"):
            with self.subTest(symbol=raw), self.assertRaises(self.pt.PaperError):
                self.pt.clean_symbol(raw)
        with self.assertRaises(self.pt.PaperError) as cm:
            self.pt.clean_symbol("^nsei")
        self.assertIn("index", cm.exception.message)
        self.assertEqual([self.pt.clean_symbol(s) for s in (" itc.ns ", "M&M.BO", "btc-usd", "EURINR=X", "GC=F", "AAPL", "VOD.L")],
                         ["ITC.NS", "M&M.BO", "BTC-USD", "EURINR=X", "GC=F", "AAPL", "VOD.L"])
        self.assertEqual(self.pt.clean_side(" sell "), "SELL")
        with self.assertRaises(self.pt.PaperError):
            self.pt.clean_side("HOLD")

    def test_kinds_units_and_currencies(self):
        kinds = [("ITC.NS", "EQUITY", "INR", "india"), ("NIFTYBEES.NS", "ETF", "INR", "india"), ("AAPL", "EQUITY", "USD", "world"),
                 ("SPY", "ETF", "USD", "world"), ("VFIAX", "MUTUALFUND", "USD", "world"), ("0P0000XVKP.BO", "MUTUALFUND", "INR", "fund"),
                 ("BTC-USD", "CRYPTOCURRENCY", "USD", "crypto"), ("EURINR=X", "CURRENCY", "INR", "forex"), ("GC=F", "FUTURE", "USD", "commodity"),
                 ("AAPL260116C00100000", "OPTION", "USD", None), ("BTC-USD", None, None, "crypto"), ("GC=F", None, None, "commodity"),
                 ("INR=X", None, None, "forex"), ("^NSEI", None, None, None)]
        for symbol, typ, currency, kind in kinds:
            with self.subTest(symbol=symbol, typ=typ):
                self.assertEqual(self.pt.kind_of(symbol, typ, currency), kind)
        self.assertEqual([self.pt.unit_of(s, k) for s, k in (("BTC-USD", "crypto"), ("EURINR=X", "forex"), ("INR=X", "forex"), ("AAPL", "world"), ("GC=F", "commodity"))],
                         ["BTC", "EUR", "USD", "share", "unit"])
        self.assertEqual(self.pt.currency_of("GBp"), ("GBP", 100))
        self.assertEqual([self.pt.fx_symbol(c) for c in ("INR", None, "USD", "GBp")], [None, None, "USDINR=X", "GBPINR=X"])
        price, prev = self.pt.convert(paper_quote(124.45, 120.0, currency="GBp"), paper_quote(120.0, 118.0, kind="CURRENCY"))
        self.assertAlmostEqual(price, 1.2445 * 120 * 100)                 # pence to pounds to paise
        self.assertAlmostEqual(prev, 1.20 * 118 * 100)                    # yesterday's close at yesterday's rate
        self.assertEqual(self.pt.convert(paper_quote(200.0, currency="USD"), None), (None, None))   # no rate: no price
        self.assertEqual([self.pt.amount(u, unit) for u, unit in ((UNITS, "share"), (10 * UNITS, "share"), (150_000, "BTC"), (1000 * UNITS, "share"), (UNITS // 2, "unit"))],
                         ["1 share", "10 shares", "0.0015 BTC", "1,000 shares", "0.5 units"])

    def test_money_and_affordable_quantity(self):
        self.assertEqual(self.pt.inr(100_000_000), "₹10,00,000.00")
        self.assertEqual(self.pt.inr(123_456), "₹1,234.56")
        self.assertEqual(self.pt.inr(-5), "-₹0.05")
        for kind, unit_paise, step in (("india", 30_000.0, UNITS), ("crypto", 400_000_000.0, 1), ("world", 1_800_000.0, 10_000)):
            with self.subTest(kind=kind):
                cost = lambda u: (lambda v: v + self.pt.charges(kind, "BUY", v)["total"])(self.pt.value_of(u, unit_paise))
                most = self.pt.max_affordable(unit_paise, 100_000_000, kind)
                self.assertEqual(most % step, 0)
                self.assertLessEqual(cost(most), 100_000_000)
                self.assertGreater(cost(most + step), 100_000_000)
        self.assertEqual(self.pt.max_affordable(30_000.0, 29_999, "india"), 0)

    def test_average_cost(self):
        orders = [paper_row("BUY", 10, 100.0, 50), paper_row("BUY", 10, 120.0, 50, at="2026-12-18T06:00:00Z"),
                  paper_row("SELL", 5, 130.0, 70, at="2026-12-18T07:00:00Z")]
        positions, flow, realised, paid = self.pt.replay(orders)
        self.assertEqual(positions["X.NS"]["units"], 15 * UNITS)
        self.assertEqual(positions["X.NS"]["basis"], 165_000)           # average ₹110 kept after the sale
        self.assertEqual(realised, 65_000 - 55_000)
        self.assertEqual(paid, 170)
        self.assertEqual(flow, -100_000 - 120_000 + 65_000 - 170)
        # Dollars: the average is kept in dollars and in rupees, so exchange-rate moves show.
        usd = [paper_row("BUY", 2, 100.0, symbol="AAPL", kind="world", currency="USD", fx=90.0),
               paper_row("BUY", 2, 110.0, symbol="AAPL", kind="world", currency="USD", fx=92.0),
               paper_row("SELL", 1, 120.0, symbol="AAPL", kind="world", currency="USD", fx=91.0)]
        positions, _, realised, _ = self.pt.replay(usd)
        p = positions["AAPL"]
        self.assertEqual((p["units"], p["basis"]), (3 * UNITS, 1_800_000 + 2_024_000 - 956_000))
        self.assertEqual(realised, 1_092_000 - 956_000)
        self.assertAlmostEqual(p["native"] / 3, 105.0)                   # $105 average, in dollars


class PaperApiTest(ApiTestCase):
    """The /paper endpoints: login, input checks, server-side prices, any-time orders, every
    market and currency, exact P&L, privacy between users, and orders racing for the same cash."""

    def setUp(self):
        super().setUp()
        self.pt = main.paper_trading
        self.pt.clear_caches()
        self.addCleanup(self.pt.clear_caches)
        self.clock = [MON]
        self.prices = {"ITC.NS": paper_quote(300.0, 295.0), "^NSEI": paper_quote(24_000.0, 23_900.0, name="NIFTY 50", kind="INDEX"),
                       "USDINR=X": paper_quote(90.0, 89.0, name="USD/INR", kind="CURRENCY")}
        self.closes = {}
        self.patch("now_ist", side_effect=lambda: self.clock[0])
        self.fetch = self.patch("fetch_quote", side_effect=lambda s: self.prices.get(s))
        self.patch("fetch_closes", side_effect=lambda s, first: self.closes.get(s, {}))
        self.reg = self.register(f"p{id(self)}@example.com")
        self.h = {"Authorization": f"Bearer {self.reg['token']}"}

    def patch(self, name, new=mock.DEFAULT, **kw):
        p = mock.patch.object(self.pt, name, new, **kw)
        self.addCleanup(p.stop)
        return p.start()

    def at(self, moment):
        self.clock[0] = moment
        self.pt.clear_caches()

    def price(self, symbol, price, prev=None, at=None, **kw):
        self.prices[symbol] = paper_quote(price, prev, at or self.clock[0], **kw)
        self.pt.clear_caches()

    def order(self, side, qty, symbol="ITC.NS", h=None, **extra):
        return self.client.post("/paper/order", headers=h or self.h, json={"symbol": symbol, "side": side, "qty": qty, **extra})

    def placed(self, side, qty, symbol="ITC.NS"):
        r = self.order(side, qty, symbol)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["order"]

    def quote(self, h=None, **params):
        r = self.client.get("/paper/quote", headers=h or self.h, params=params)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def account(self, h=None):
        r = self.client.get("/paper/account", headers=h or self.h)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def refused(self, r, status, *phrases):
        self.assertEqual(r.status_code, status, r.text)
        detail = r.json()["detail"]
        self.assertIsInstance(detail, str)
        for phrase in phrases:
            self.assertIn(phrase, detail)

    def test_every_endpoint_needs_a_login(self):
        for method, path in [("get", "/paper/account"), ("get", "/paper/quote?symbol=ITC.NS"), ("post", "/paper/order"),
                             ("get", "/paper/orders"), ("post", "/paper/reset"), ("get", "/paper/performance"), ("post", "/paper/coach")]:
            for headers in ({}, {"Authorization": "Bearer junk"}):
                with self.subTest(path=path, headers=headers):
                    self.assertEqual(getattr(self.client, method)(path, headers=headers).status_code, 401)
        self.fetch.assert_not_called()

    def test_new_account_starts_with_ten_lakh(self):
        a = self.account()
        self.assertEqual((a["cash"], a["starting_cash"], a["total_value"], a["total_pnl"], a["return_pct"]), (1_000_000.0, 1_000_000.0, 1_000_000.0, 0.0, 0.0))
        self.assertEqual(a["holdings"], [])
        self.assertEqual(a["note"], "Virtual money for practice. No real trades.")
        self.assertTrue(a["market"]["open"])

    def test_buy_then_partial_sell_then_reset_keeps_pnl_exact(self):
        buy = self.placed("BUY", 10)
        c1 = self.pt.charges("india", "BUY", 10 * 30_000)["total"]
        self.assertEqual((buy["side"], buy["qty"], buy["price"], buy["charges"], buy["total"], buy["after_hours"]),
                         ("BUY", 10, 300.0, c1 / 100, (300_000 + c1) / 100, False))
        a = self.account()
        self.assertEqual(a["cash"], (100_000_000 - 300_000 - c1) / 100)
        self.assertEqual([(h["symbol"], h["qty"], h["avg_price"], h["value"], h["pnl"]) for h in a["holdings"]], [("ITC.NS", 10, 300.0, 3000.0, 0.0)])

        self.price("ITC.NS", 310.0, 295.0)
        self.placed("SELL", 4)
        c2 = self.pt.charges("india", "SELL", 4 * 31_000)["total"]
        a = self.account()
        cash = 100_000_000 - 300_000 - c1 + 124_000 - c2
        self.assertEqual(a["cash"], cash / 100)
        h = a["holdings"][0]
        self.assertEqual((h["qty"], h["avg_price"], h["price"], h["value"], h["invested"], h["pnl"]), (6, 300.0, 310.0, 1860.0, 1800.0, 60.0))
        self.assertEqual((h["tag"], h["unit"], h["currency"], h["kind"]), ("NSE", "share", "INR", "india"))
        self.assertEqual((a["realised_pnl"], a["unrealised_pnl"], a["charges_paid"]), (40.0, 60.0, (c1 + c2) / 100))
        self.assertEqual(a["total_value"], (cash + 186_000) / 100)
        self.assertEqual(a["total_pnl"], (10_000 - c1 - c2) / 100)            # ₹40 + ₹60, less charges
        self.assertEqual(a["return_pct"], round((10_000 - c1 - c2) / 100_000_000 * 100, 2))
        self.assertEqual(a["day_change"], a["total_pnl"])                      # everything happened today
        orders = self.client.get("/paper/orders", headers=self.h).json()["orders"]
        self.assertEqual([(o["side"], o["qty"], o["price"]) for o in orders], [("SELL", 4, 310.0), ("BUY", 10, 300.0)])
        self.assertEqual(orders[0]["total"], (124_000 - c2) / 100)

        self.at(_ist(2026, 12, 21, 11))
        r = self.client.post("/paper/reset", headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        a = r.json()
        self.assertEqual((a["cash"], a["total_value"], a["total_pnl"], a["realised_pnl"], a["charges_paid"], a["holdings"]), (1_000_000.0, 1_000_000.0, 0.0, 0.0, 0.0, []))
        self.assertEqual(a["started_at"], "2026-12-21T05:30:00Z")
        self.assertEqual(self.client.get("/paper/orders", headers=self.h).json()["orders"], [])

    def test_every_validation_rule(self):
        for qty in (0, -1, "ten", True, None, "0.123456789"):
            with self.subTest(qty=qty):
                self.refused(self.order("BUY", qty), 422, "Quantity")
        self.refused(self.order("HOLD", 1), 422, "buy or sell")
        for symbol in ("^NSEI", "", "BAD SYMBOL"):
            with self.subTest(symbol=symbol):
                self.refused(self.order("BUY", 1, symbol=symbol), 422)
        self.refused(self.order("BUY", 1, symbol="^NSEI"), 422, "can't buy an index itself", "NIFTYBEES.NS")
        self.fetch.assert_not_called()                                          # refused before asking Yahoo
        self.refused(self.order("BUY", 1.5), 422, "Indian shares trade in whole shares")
        self.refused(self.order("BUY", 1, symbol="NOPE.NS"), 422, "couldn't find a price for NOPE.NS")
        self.prices["AAPL260116C00100000"] = paper_quote(5.0, currency="USD", kind="OPTION")
        self.refused(self.order("BUY", 1, symbol="AAPL260116C00100000"), 422, "can't be traded here")
        self.prices["ODD.X"] = paper_quote(10.0, currency="XYZ")
        self.refused(self.order("BUY", 1, symbol="ODD.X"), 422, "priced in XYZ", "can't convert XYZ to rupees")
        self.prices["SHIB-USD"] = paper_quote(0.00001, currency="USD", kind="CRYPTOCURRENCY", name="Shiba Inu")
        self.refused(self.order("BUY", 1, symbol="SHIB-USD"), 422, "worth less than ₹1")
        self.refused(self.order("BUY", 4000), 422, "Not enough virtual cash", "You can afford up to 3,3")
        self.refused(self.order("SELL", 1), 422, "You don't own any ITC.NS shares")
        self.placed("BUY", 5)
        self.refused(self.order("SELL", 6), 422, "You own 5 ITC.NS shares, so you can sell at most 5.")
        self.assertEqual(self.account()["holdings"][0]["qty"], 5)                # nothing changed by the refusals
        self.assertEqual(self.account()["order_count"], 1)

    def test_the_price_comes_from_the_server(self):
        r = self.order("BUY", 2, price=1, price_paise=100, value_paise=1, fx_rate=0.01)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((r.json()["order"]["price"], r.json()["order"]["value"]), (300.0, 600.0))

    def test_orders_fill_any_time_at_the_last_price(self):
        self.at(SUN)
        self.price("ITC.NS", 300.0, 295.0, at=_ist(2026, 12, 18, 15, 30))        # Friday's close
        q = self.quote(symbol="ITC.NS", qty=1)
        self.assertFalse(q["status"]["open"])
        self.assertIn("closed for the weekend", q["status"]["message"])
        self.assertIn("Orders fill at the last price, from Fri 18 Dec, 3:30 PM IST.", q["status"]["message"])
        self.assertIsNone(q["problem"])
        o = self.placed("BUY", 1)
        self.assertEqual((o["price"], o["after_hours"]), (300.0, True))
        self.assertIn("last price", o["status"]["message"])
        self.price("BTC-USD", 50_000.0, 49_000.0, currency="USD", kind="CRYPTOCURRENCY", name="Bitcoin USD")
        self.assertFalse(self.placed("BUY", "0.001", "BTC-USD")["after_hours"])  # crypto is open on Sunday
        self.at(MON)
        self.price("ITC.NS", 301.0, 300.0)
        self.assertFalse(self.placed("BUY", 1)["after_hours"])
        orders = self.client.get("/paper/orders", headers=self.h).json()["orders"]
        self.assertEqual([o["after_hours"] for o in orders], [False, False, True])
        self.assertEqual({h["symbol"]: h["qty"] for h in self.account()["holdings"]}["ITC.NS"], 2)

    def test_world_shares_are_converted_at_the_live_exchange_rate(self):
        self.price("AAPL", 200.0, 198.0, currency="USD", name="Apple Inc.", exchange="NasdaqGS")
        q = self.quote(symbol="AAPL", qty="0.5")
        self.assertEqual((q["kind"], q["tag"], q["unit"], q["currency"], q["native_price"], q["fx_rate"], q["price"]),
                         ("world", "NasdaqGS", "share", "USD", 200.0, 90.0, 18_000.0))
        self.assertIn("Liberalised Remittance Scheme", q["about"])
        self.assertIn("Currency conversion", [i["label"] for i in q["charges"]["items"]])
        o = self.placed("BUY", 0.5, "AAPL")                                     # ½ share × $200 × ₹90
        fee = self.pt.charges("world", "BUY", 900_000)["total"]
        self.assertEqual((o["qty"], o["currency"], o["price"], o["fx_rate"], o["price_inr"], o["value"], o["charges"]),
                         (0.5, "USD", 200.0, 90.0, 18_000.0, 9000.0, fee / 100))
        self.refused(self.order("BUY", "0.12345", "AAPL"), 422, "at most 4 decimal places for world shares")
        self.prices["USDINR=X"] = paper_quote(92.0, 89.0, kind="CURRENCY")      # the rupee weakens: a gain in rupees
        self.pt.clear_caches()
        a = self.account()
        h = a["holdings"][0]
        self.assertEqual((h["symbol"], h["qty"], h["native_price"], h["avg_native"], h["avg_price"], h["price"], h["value"], h["pnl"]),
                         ("AAPL", 0.5, 200.0, 200.0, 18_000.0, 18_400.0, 9200.0, 200.0))
        self.assertEqual(h["day_change"], 200.0)                                # bought today: counted from the price paid
        self.assertEqual(a["cash"], (100_000_000 - 900_000 - fee) / 100)
        self.refused(self.order("SELL", 1, "AAPL"), 422, "You own 0.5 AAPL shares, so you can sell at most 0.5.")
        self.pt.clear_caches()
        del self.prices["USDINR=X"]                                             # no exchange rate: the last price paid
        h = self.account()["holdings"][0]
        self.assertEqual((h["price_ok"], h["price"], h["value"]), (False, 18_000.0, 9000.0))
        self.refused(self.order("BUY", 1, "AAPL"), 422, "can't convert USD to rupees")

    def test_crypto_forex_commodities_and_pence(self):
        self.price("BTC-USD", 50_000.0, 49_000.0, currency="USD", kind="CRYPTOCURRENCY", name="Bitcoin USD")
        self.price("EURINR=X", 98.5, 98.0, kind="CURRENCY", name="EUR/INR")
        self.price("GC=F", 3600.0, 3590.0, currency="USD", kind="FUTURE", name="Gold")
        self.price("VOD.L", 124.45, 120.0, currency="GBp", name="Vodafone", exchange="LSE")
        self.price("GBPINR=X", 120.0, 118.0, kind="CURRENCY", name="GBP/INR")
        expected = [("BTC-USD", "0.0015", "crypto", "BTC", 675_000), ("EURINR=X", "100.5", "forex", "EUR", 989_925),
                    ("GC=F", "0.5", "commodity", "unit", 16_200_000), ("VOD.L", "10", "world", "share", 149_340)]
        spent = 0
        for symbol, qty, kind, unit, value in expected:
            with self.subTest(symbol=symbol):
                o = self.placed("BUY", qty, symbol)
                fee = self.pt.charges(kind, "BUY", value)["total"]
                self.assertEqual((o["kind"], o["unit"], o["value"], o["charges"]), (kind, unit, value / 100, fee / 100))
                spent += value + fee
        newest = self.client.get("/paper/orders", headers=self.h).json()["orders"][0]
        self.assertEqual((newest["currency"], newest["price"]), ("GBP", 1.2445))   # pence shown as pounds
        a = self.account()
        self.assertEqual(a["cash"], (100_000_000 - spent) / 100)
        self.assertEqual({h["symbol"]: h["tag"] for h in a["holdings"]}, {"BTC-USD": "Crypto", "EURINR=X": "Forex", "GC=F": "Commodity", "VOD.L": "LSE"})
        self.assertEqual(sorted(h["unit"] for h in a["holdings"]), ["BTC", "EUR", "share", "unit"])
        self.refused(self.order("BUY", "100.555", "EURINR=X"), 422, "at most 2 decimal places for forex")
        self.refused(self.order("SELL", 1, "BTC-USD"), 422, "You own 0.0015 BTC (BTC-USD), so you can sell at most 0.0015.")
        self.placed("SELL", "0.0015", "BTC-USD")
        self.assertNotIn("BTC-USD", [h["symbol"] for h in self.account()["holdings"]])

    def test_yahoo_down(self):
        self.placed("BUY", 10)
        self.pt.clear_caches()
        self.fetch.side_effect = OSError("network down")
        self.refused(self.order("BUY", 1), 503, "Couldn't get a price for ITC.NS")
        a = self.account()                                                       # valued at the last price paid
        self.assertFalse(a["prices_ok"])
        self.assertEqual((a["holdings"][0]["price"], a["holdings"][0]["price_ok"]), (300.0, False))

    def test_one_user_cannot_see_or_change_another_users_account(self):
        self.placed("BUY", 10)
        other = {"Authorization": f"Bearer {self.register(f'q{id(self)}@example.com')['token']}"}
        b = self.account(other)
        self.assertEqual((b["cash"], b["holdings"], b["order_count"]), (1_000_000.0, [], 0))
        self.assertEqual(self.client.get("/paper/orders", headers=other).json()["orders"], [])
        self.refused(self.order("SELL", 10, h=other), 422, "You don't own any ITC.NS shares")
        self.assertEqual(self.quote(h=other, symbol="ITC.NS", side="SELL", qty=1)["held"], 0)
        self.assertEqual(self.client.post("/paper/reset", headers=other).status_code, 200)
        a = self.account()
        self.assertEqual((a["holdings"][0]["qty"], a["order_count"]), (10, 1))
        self.assertEqual(len(self.client.get("/paper/orders", headers=self.h).json()["orders"]), 1)

    def test_two_orders_at_once_cannot_spend_the_same_cash(self):
        self.price("BIG.NS", 6000.0, 6000.0)
        user_id = self.reg["user"]["id"]
        gate, results = threading.Barrier(2), []

        def buy():
            gate.wait()
            try:
                results.append(self.pt.place_order(user_id, "BIG.NS", "BUY", 100))   # ₹6 lakh each
            except self.pt.PaperError as e:
                results.append(e)

        threads = [threading.Thread(target=buy) for _ in range(2)]
        for t in threads: t.start()
        for t in threads: t.join(10)
        self.assertEqual(sorted(type(r).__name__ for r in results), ["PaperError", "dict"])
        self.assertIn("Not enough virtual cash", next(r for r in results if isinstance(r, Exception)).message)
        a = self.account()
        self.assertEqual(a["holdings"][0]["qty"], 100)
        self.assertGreater(a["cash"], 0)

    def test_the_days_change_counts_from_the_previous_close(self):
        self.at(FRI)
        self.prices["^NSEI"] = paper_quote(24_000.0, 23_900.0, at=FRI, kind="INDEX")
        self.price("ITC.NS", 290.0, 285.0)
        self.placed("BUY", 10)
        c1 = self.pt.charges("india", "BUY", 290_000)["total"]
        self.at(MON)
        self.prices["^NSEI"] = paper_quote(24_100.0, 24_000.0, kind="INDEX")
        self.price("ITC.NS", 300.0, 292.0)                                       # Friday closed at ₹292
        a = self.account()
        self.assertEqual(a["holdings"][0]["day_change"], 80.0)                   # 10 × (300 − 292)
        self.assertEqual(a["holdings"][0]["session_date"], "2026-12-21")
        self.assertEqual(a["day_change"], 80.0)
        before = 100_000_000 - 290_000 - c1 + 292_000
        self.assertEqual(a["day_change_pct"], round(8_000 / before * 100, 2))
        self.placed("BUY", 5)                                                    # bought today at ₹300: no gain yet
        c2 = self.pt.charges("india", "BUY", 150_000)["total"]
        a = self.account()
        self.assertEqual(a["holdings"][0]["day_change"], 80.0)
        self.assertEqual(a["day_change"], (8_000 - c2) / 100)
        self.assertEqual(a["session_date"], "2026-12-21")

    def test_performance_against_the_nifty(self):
        self.at(_ist(2026, 12, 18, 9, 30))
        self.account()                                                            # opens the account on Friday
        self.at(FRI)
        self.prices["^NSEI"] = paper_quote(24_000.0, at=FRI, kind="INDEX")
        self.price("ITC.NS", 290.0, 285.0)
        self.price("AAPL", 200.0, 198.0, currency="USD", name="Apple Inc.")
        self.placed("BUY", 10)
        self.placed("BUY", 1, "AAPL")
        c = self.pt.charges("india", "BUY", 290_000)["total"] + self.pt.charges("world", "BUY", 1_800_000)["total"]
        self.closes = {"^NSEI": {date(2026, 12, 16): 99.0, date(2026, 12, 17): 100.0, date(2026, 12, 18): 101.0, date(2026, 12, 21): 102.0},
                       "ITC.NS": {date(2026, 12, 17): 288.0, date(2026, 12, 18): 292.0, date(2026, 12, 21): 300.0},
                       "AAPL": {date(2026, 12, 17): 195.0, date(2026, 12, 18): 200.0, date(2026, 12, 21): 210.0},
                       "USDINR=X": {date(2026, 12, 17): 89.0, date(2026, 12, 18): 90.0, date(2026, 12, 20): 90.5, date(2026, 12, 21): 91.0}}
        self.at(_ist(2026, 12, 21, 16))
        r = self.client.get("/paper/performance", headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        p = r.json()
        self.assertEqual((p["status"], p["partial"]), ("ok", False))
        self.assertEqual([(x["date"], x["nifty_pct"]) for x in p["points"]], [("2026-12-17", 0.0), ("2026-12-18", 1.0), ("2026-12-21", 2.0)])
        cash = 100_000_000 - 290_000 - 1_800_000 - c
        fri = cash + 292_000 + 200 * 90 * 100
        mon = cash + 300_000 + 210 * 91 * 100
        self.assertEqual([x["value"] for x in p["points"]], [1_000_000.0, fri / 100, mon / 100])
        self.assertEqual(p["points"][2]["return_pct"], round((mon - 100_000_000) / 1_000_000, 2))

        self.closes = {}                                                          # Yahoo has nothing: an empty state
        self.pt.clear_caches()
        p = self.client.get("/paper/performance", headers=self.h).json()
        self.assertEqual((p["status"], p["points"]), ("unavailable", []))

    def test_quote_estimate(self):
        q = self.quote(symbol="itc.ns", side="BUY", qty=10)
        fee = self.pt.charges("india", "BUY", 300_000)["total"]
        self.assertEqual((q["symbol"], q["price"], q["value"], q["charges"]["total"], q["total"]), ("ITC.NS", 300.0, 3000.0, fee / 100, (300_000 + fee) / 100))
        self.assertEqual((q["kind"], q["tag"], q["unit"], q["decimals"], q["currency"], q["fx_rate"]), ("india", "NSE", "share", 0, "INR", 1.0))
        self.assertIn("Stamp duty", [i["label"] for i in q["charges"]["items"]])
        self.assertEqual(q["max_qty"], self.pt.max_affordable(30_000.0, 100_000_000, "india") // UNITS)
        self.assertEqual((q["problem"], q["status"]["open"]), (None, True))
        self.assertIn("Not enough virtual cash", self.quote(symbol="ITC.NS", qty=5000)["problem"])
        sell = self.quote(symbol="ITC.NS", side="SELL", qty=1)
        self.assertIn("don't own any", sell["problem"])
        self.assertIn("DP charge", [i["label"] for i in sell["charges"]["items"]])
        self.refused(self.client.get("/paper/quote?symbol=ITC.NS&qty=0", headers=self.h), 422, "more than 0")
        self.refused(self.client.get("/paper/quote?symbol=%5ENSEI", headers=self.h), 422, "index")
        self.price("BTC-USD", 50_000.0, 49_000.0, currency="USD", kind="CRYPTOCURRENCY", name="Bitcoin USD")
        coin = self.quote(symbol="BTC-USD", qty="0.01")
        self.assertEqual((coin["unit"], coin["decimals"], coin["price"], coin["value"]), ("BTC", 8, 4_500_000.0, 45_000.0))
        self.assertGreater(coin["max_qty"], 0.2)                                  # parts of a coin
        self.assertIn("30%", coin["about"])

    def test_ai_coach(self):
        self.refused(self.client.post("/paper/coach", headers=self.h), 422, "Place a few practice trades first")
        self.placed("BUY", 3000)                                                  # ~90% in one share
        ai = self.patch("complete", return_value="What went well\n• You started small.")
        r = self.client.post("/paper/coach", headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        review = r.json()
        self.assertEqual(review["text"], "What went well\n• You started small.")
        self.assertEqual(review["note"], "For education only, not SEBI-registered investment advice.")
        self.assertEqual(review["lessons"][0]["id"], "risk")
        self.assertTrue(all(main.learn.get_lesson(l["id"]) for l in review["lessons"]))
        prompt = ai.call_args[0][0][0]["content"]
        self.assertIn("Never tell them to buy, sell or hold", prompt)
        self.assertIn("Share of the account by kind of asset: Indian shares 90.", prompt)
        self.client.post("/paper/coach", headers=self.h)
        self.assertEqual(ai.call_count, 1)                                        # same trades: the saved review
        self.placed("SELL", 10)
        self.client.post("/paper/coach", headers=self.h)
        self.assertEqual(ai.call_count, 2)
        ai.side_effect = self.pt.AINotConfigured()
        self.placed("SELL", 10)
        self.refused(self.client.post("/paper/coach", headers=self.h), 503, "AI coach is switched off")

    def test_tables_are_added_without_touching_existing_data(self):
        self.placed("BUY", 10)
        self.pt.init_tables()                                                     # a restart runs it again
        self.assertEqual(self.account()["holdings"][0]["qty"], 10)
        ok = self.client.post("/auth/login", json={"email": f"p{id(self)}@example.com", "password": "secret123"})
        self.assertEqual(ok.status_code, 200)

    def test_orders_from_the_first_version_are_upgraded(self):
        user_id = self.reg["user"]["id"]
        self.account()
        key = "SERIAL PRIMARY KEY" if self.pt.USE_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
        when = "TIMESTAMPTZ" if self.pt.USE_POSTGRES else "TEXT"
        sql("DROP TABLE paper_orders")
        sql(f"""CREATE TABLE paper_orders (id {key}, user_id INTEGER NOT NULL REFERENCES users(id),
                     symbol TEXT NOT NULL, name TEXT NOT NULL, side TEXT NOT NULL, qty INTEGER NOT NULL, price_paise BIGINT NOT NULL,
                     charges_paise BIGINT NOT NULL, created_at {when} NOT NULL)""")
        sql("CREATE INDEX paper_orders_user ON paper_orders (user_id, id)")
        sql("INSERT INTO paper_orders (user_id, symbol, name, side, qty, price_paise, charges_paise, created_at) "
                  "VALUES (?, 'ITC.NS', 'ITC Limited', 'BUY', 10, 30000, 711, '2026-12-21T04:00:00Z')", (user_id,))
        self.pt.init_tables()
        h = self.account()["holdings"][0]
        self.assertEqual((h["symbol"], h["qty"], h["avg_price"], h["kind"]), ("ITC.NS", 10, 300.0, "india"))
        old = self.client.get("/paper/orders", headers=self.h).json()["orders"]
        self.assertEqual([(o["qty"], o["price"], o["value"], o["charges"], o["after_hours"]) for o in old], [(10, 300.0, 3000.0, 7.11, False)])
        self.assertEqual(self.placed("BUY", 1)["id"], old[0]["id"] + 1)
        self.pt.init_tables()                                                     # nothing left to upgrade
        self.assertEqual(self.account()["order_count"], 2)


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
        self.client.headers["Authorization"] = f"Bearer {self.register(f'o{id(self)}@example.com')['token']}"
        a = self.client.get("/analyze/TCS.NS").json()
        self.assertEqual((a["data"]["current_price"], a["verdict"]), (3400.0, None))
        self.assertIn("GROQ_API_KEY", a["report"])
        c = self.client.get("/compare", params={"sym1": "TCS.NS", "sym2": "USD/INR"}).json()
        self.assertIsNone(c["winner"])
        self.assertEqual(self.client.post("/tax", json={"annual_salary": 1e6}).status_code, 200)


def series(*closes):
    """Daily closes ending on Friday 18 Dec 2026, oldest first, as fetch_closes returns them."""
    return [(f"2026-12-{18 - len(closes) + 1 + i:02d}", float(c)) for i, c in enumerate(closes)]


def fake_closes(nifty_last=25728.55):
    out = {"^NSEI": series(25500, 25660.25, nifty_last), "^BSESN": series(83586.55, 83654.4),
           "^NSEBANK": series(63579.75, 63909.6),
           "^CNXIT": series(100, 101.35), "^CNXAUTO": series(100, 99.86), "^CNXPHARMA": series(100, 101.48)}
    for i, sym in enumerate(["BSE.NS", "SUNPHARMA.NS", "CIPLA.NS", "TECHM.NS", "SBIN.NS", "TCS.NS"], 1):
        out[sym] = series(100, 100 + i)                # +1% ... +6%
    for i, sym in enumerate(["INDIGO.NS", "BHARTIARTL.NS", "AXISBANK.NS", "ICICIBANK.NS", "HDFCLIFE.NS", "ITC.NS"], 1):
        out[sym] = series(100, 100 - i)                # -1% ... -6%
    out["INFY.NS"] = series(100, 100)                  # flat: in neither list
    out["LT.NS"] = series(100)                         # one close: skipped
    out["TITAN.NS"] = series(0, 120)                   # bad previous close: skipped
    out["TRENT.NS"] = series(100, float("nan"))        # missing price: skipped
    return out


class MarketSummaryTest(ApiTestCase):
    """GET /market/summary: public read-only data (no login, no user data, no input),
    cached, and still useful when Yahoo or the AI fails."""
    NOTE = "The Nifty 50 rose 0.27%. Pharma led and auto lagged. TCS gained 6%."

    def setUp(self):
        super().setUp()
        self.ms = main.market_summary
        self.reset()
        self.addCleanup(self.reset)
        p_fetch = mock.patch.object(self.ms, "fetch_closes", return_value=fake_closes())
        p_ai = mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply(self.NOTE))
        self.fetch, self.create = p_fetch.start(), p_ai.start()
        self.fetch_patch = p_fetch
        self.addCleanup(p_fetch.stop); self.addCleanup(p_ai.stop)

    def reset(self):
        self.ms._cache.update(at=0.0, data=None, key=None)

    def get(self, **kw):
        """The summary with its AI note, as Home has it after asking again for a note still being written."""
        r = self.client.get("/market/summary", **kw)
        if r.status_code == 200 and r.json()["summary_pending"]:
            self.ms._note.join(5)
            r = self.client.get("/market/summary", **kw)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()["summary_pending"])
        return r.json()

    def age_cache(self, seconds):
        self.ms._cache["at"] -= seconds

    def test_numbers_and_ai_note_without_login(self):
        j = self.get()
        self.assertEqual([(i["name"], i["price"], i["change"], i["change_pct"]) for i in j["indices"]],
                         [("Nifty 50", 25728.55, 68.3, 0.27), ("Sensex", 83654.4, 67.85, 0.08), ("Bank Nifty", 63909.6, 329.85, 0.52)])
        self.assertEqual(j["indices"][0]["spark"], [25500.0, 25660.25, 25728.55])
        self.assertEqual([g["symbol"] for g in j["gainers"]], ["TCS.NS", "SBIN.NS", "TECHM.NS", "CIPLA.NS", "SUNPHARMA.NS"])
        self.assertEqual([x["symbol"] for x in j["losers"]], ["ITC.NS", "HDFCLIFE.NS", "ICICIBANK.NS", "AXISBANK.NS", "BHARTIARTL.NS"])
        self.assertEqual(j["gainers"][0]["name"], "TCS")
        self.assertEqual([(x["name"], x["change_pct"]) for x in j["sectors"]], [("Pharma", 1.48), ("IT", 1.35), ("Bank", 0.52), ("Auto", -0.14)])   # Bank = Bank Nifty
        self.assertEqual(j["breadth"], {"up": 6, "down": 6, "total": 13})   # LT, TITAN, TRENT skipped
        self.assertEqual((j["as_of"], j["stale"]), ("2026-12-18", False))
        self.assertEqual((j["summary"]["text"], j["summary_error"]), (self.NOTE, None))
        self.assertIn("is_open", j["market"])
        self.assertTrue(j["updated_at"])
        kwargs = self.create.call_args.kwargs
        prompt = kwargs["messages"][-1]["content"]
        self.assertIn("Nifty 50 25,728.55 (+0.27%)", prompt)
        self.assertIn("Strongest sector: Pharma (+1.48%). Weakest sector: Auto (-0.14%).", prompt)   # worked out here, not by the AI
        self.assertNotIn("+1.35%", prompt)                     # no list of sectors to pick a wrong one from
        self.assertIn("no predictions", prompt)
        self.assertEqual(kwargs["timeout"], self.ms.AI_TIMEOUT)

    def test_public_endpoint_ignores_a_bad_token(self):
        # A stale token must not get a 401 here: the app would log the user out for it.
        self.assertTrue(self.get(headers={"Authorization": "Bearer junk"})["success"])

    def test_numbers_dont_wait_for_the_ai_note(self):
        writing = threading.Event()
        self.addCleanup(writing.set)
        self.create.side_effect = lambda **kw: writing.wait(5) and ai_reply(self.NOTE)
        first = self.client.get("/market/summary").json()     # answers while the note is being written
        self.assertEqual((len(first["indices"]), first["summary"], first["summary_error"], first["summary_pending"]), (3, None, None, True))
        self.assertTrue(self.client.get("/market/summary").json()["summary_pending"])
        writing.set()
        self.assertEqual(self.get()["summary"]["text"], self.NOTE)
        self.assertEqual((self.fetch.call_count, self.create.call_count), (1, 1))

    def test_a_late_note_never_lands_on_newer_numbers(self):
        writing = threading.Event()
        self.addCleanup(writing.set)
        self.create.side_effect = lambda **kw: writing.wait(5) and ai_reply("Old note.")
        self.client.get("/market/summary")
        late = self.ms._note
        self.ms._cache.update(at=self.ms.time.time(), key="newer", data={"summary": {"text": "New note."}})
        writing.set(); late.join(5)
        self.assertEqual(self.ms._cache["data"]["summary"]["text"], "New note.")

    def test_missing_prices_are_asked_for_once_more(self):
        self.fetch_patch.stop()
        with mock.patch.object(self.ms, "_download", side_effect=[{"A": series(1)}, {"B": series(2)}]) as download:
            self.assertEqual(set(self.ms.fetch_closes(["A", "B", "C"])), {"A", "B"})
        self.assertEqual([c.args[0] for c in download.call_args_list], [["A", "B", "C"], ["B", "C"]])
        with mock.patch.object(self.ms, "_download", return_value={}) as download:      # Yahoo is down: don't insist
            self.assertEqual(self.ms.fetch_closes(["A", "B"]), {})
        self.assertEqual(download.call_count, 1)

    def test_the_first_copy_loads_at_startup(self):
        self.warm_up.assert_called_once()                 # the app's startup asks for it
        self.real_warm_up()
        self.ms._bg.join(5)
        self.assertEqual(self.fetch.call_count, 1)        # loaded before anyone visits
        self.assertEqual(self.get()["summary"]["text"], self.NOTE)
        self.real_warm_up()                               # already loaded: nothing to do
        self.ms._bg.join(5)
        self.assertEqual((self.fetch.call_count, self.create.call_count), (1, 1))

    def test_startup_survives_yahoo_being_down(self):
        self.fetch.side_effect = RuntimeError("timeout")
        self.real_warm_up()
        self.ms._bg.join(5)
        self.assertIsNone(self.ms._cache["data"])
        self.fetch.side_effect = None
        self.assertEqual(len(self.get()["indices"]), 3)   # the first visitor's request tries again
        self.assertEqual(self.fetch.call_count, 2)

    def test_cached_for_five_minutes(self):
        self.get(); self.get()
        self.assertEqual((self.fetch.call_count, self.create.call_count), (1, 1))

    def test_old_copy_is_served_at_once_then_refreshed(self):
        self.get()
        self.age_cache(self.ms.CACHE_SECONDS + 1)
        self.fetch.return_value = fake_closes(nifty_last=25800)
        old = self.get()
        self.assertEqual((old["stale"], old["indices"][0]["price"]), (True, 25728.55))
        self.ms._bg.join(5)
        new = self.get()
        self.assertEqual((new["stale"], new["indices"][0]["price"]), (False, 25800.0))
        self.assertEqual(self.create.call_count, 2)       # new numbers, new note

    def test_same_numbers_reuse_the_ai_note(self):
        self.get()
        self.age_cache(self.ms.CACHE_SECONDS + 1)
        self.get()
        self.ms._bg.join(5)
        self.assertEqual((self.fetch.call_count, self.create.call_count), (2, 1))
        self.assertEqual(self.get()["summary"]["text"], self.NOTE)

    def test_yahoo_down_with_no_copy_is_503_in_plain_english(self):
        for side_effect, value in ((RuntimeError("yahoo 999 internals"), None), (None, {})):
            self.reset()
            self.fetch.configure_mock(side_effect=side_effect, return_value=value)
            r = self.client.get("/market/summary")
            self.assertEqual(r.status_code, 503)
            self.assertEqual(r.json()["detail"], "Market data isn't available right now. Please try again in a few minutes.")
        self.create.assert_not_called()

    def test_yahoo_down_keeps_the_last_copy(self):
        first = self.get()
        self.age_cache(self.ms.STALE_SECONDS + 1)         # too old to serve first: fetch now
        self.fetch.side_effect = RuntimeError("timeout")
        j = self.get()
        self.assertEqual((j["stale"], j["indices"], j["summary"]), (True, first["indices"], first["summary"]))

    def test_ai_error_keeps_the_numbers(self):
        self.create.side_effect = RuntimeError("groq down")
        j = self.get()
        self.assertEqual(len(j["indices"]), 3)
        self.assertIsNone(j["summary"])
        self.assertEqual(j["summary_error"], main.AI_ERROR_MESSAGE)

    def test_ai_off_keeps_the_numbers(self):
        import ai_client
        with mock.patch.object(ai_client, "client", None):
            j = self.get()
        self.assertEqual(len(j["gainers"]), 5)
        self.assertIsNone(j["summary"])
        self.assertIn("GROQ_API_KEY", j["summary_error"])


class UsageLimitTest(ApiTestCase):
    """Limits that protect the AI quota, passwords and the server (rate_limit.py, ai_client.py)."""
    def setUp(self):
        super().setUp()
        self.rl, self.ai = sys.modules["rate_limit"], sys.modules["ai_client"]
        self.h = self.sign_in(f"u{id(self)}@example.com")

    def sign_in(self, email):
        return {"Authorization": f"Bearer {self.register(email)['token']}"}

    def rules(self, name, rules):
        p = mock.patch.object(self.rl, name, rules)
        p.start(); self.addCleanup(p.stop)

    def later(self, seconds):
        real = self.rl.time.monotonic
        return mock.patch.object(self.rl.time, "monotonic", lambda: real() + seconds)

    def compare(self, h=None):
        with mock.patch.object(main.client.chat.completions, "create", return_value=ai_reply("WINNER: TCS")) as create:
            return self.client.get("/compare", params={"sym1": "TCS.NS", "sym2": "USD/INR"}, headers=h or self.h), create

    def test_ai_endpoints_need_a_login_and_dont_reach_the_ai_without_one(self):
        with mock.patch.object(main.client.chat.completions, "create") as create:
            for path in ("/analyze/TCS.NS", "/news/TCS.NS", "/compare?sym1=TCS.NS&sym2=INFY.NS", "/compare/TCS.NS/INFY.NS"):
                self.assertEqual(self.client.get(path).status_code, 401, path)
                self.assertEqual(self.client.get(path, headers={"Authorization": "Bearer junk"}).status_code, 401, path)
            self.assertEqual(self.client.post("/chat", json={"message": "hi"}).status_code, 401)
            self.assertEqual(self.client.post("/paper/coach").status_code, 401)
        create.assert_not_called()

    def test_each_person_has_their_own_ai_limit(self):
        self.rules("AI", [(2, 60), (100, self.rl.DAY)])
        self.assertEqual([self.compare()[0].status_code for _ in range(2)], [200, 200])
        r, create = self.compare()
        self.assertEqual(r.status_code, 429)
        self.assertRegex(r.json()["detail"], r"^That's a lot of AI requests at once\. Please wait \d+ seconds and try again\.$")
        self.assertTrue(0 < int(r.headers["Retry-After"]) <= 60)
        create.assert_not_called()                                        # a refused request costs nothing
        self.assertEqual(self.client.post("/chat", headers=self.h, json={"message": "hi"}).status_code, 429)   # one shared limit
        self.assertEqual(self.client.get("/goals", headers=self.h).status_code, 200)                         # the rest still works
        self.assertEqual(self.compare(self.sign_in(f"v{id(self)}@example.com"))[0].status_code, 200)         # someone else
        with self.later(61):
            self.assertEqual(self.compare()[0].status_code, 200)

    def test_the_daily_limit_says_when_to_come_back(self):
        self.rules("AI", [(100, 60), (1, self.rl.DAY)])
        self.assertEqual(self.compare()[0].status_code, 200)
        self.assertEqual(self.compare()[0].json()["detail"],
                         "You've used all of today's AI requests. Please try again in 24 hours.")
        with self.later(self.rl.DAY + 1):
            self.assertEqual(self.compare()[0].status_code, 200)

    def test_news_counts_one_call_per_headline(self):
        self.rules("AI", [(11, 60)])
        feed = types.ModuleType("feedparser")
        feed.parse = lambda url: types.SimpleNamespace(entries=[])
        with mock.patch.dict(sys.modules, {"feedparser": feed}):
            self.assertEqual([self.client.get("/news/TCS.NS", headers=self.h).status_code for _ in range(2)], [200, 429])

    def test_the_whole_site_has_an_ai_limit(self):
        with mock.patch.object(self.ai, "DAILY_LIMIT", 1):
            self.assertEqual(self.compare()[0].json()["winner"], "TCS")
            r, create = self.compare(self.sign_in(f"w{id(self)}@example.com"))      # another account doesn't get round it
            create.assert_not_called()
            self.assertEqual((r.status_code, r.json()["verdict"], r.json()["winner"]), (200, self.ai.AI_LIMIT_MESSAGE, None))
            a = self.client.get("/analyze/TCS.NS", headers=self.h).json()           # prices still come through
            self.assertEqual((a["data"]["current_price"], a["report"], a["verdict"]), (3400.0, self.ai.AI_LIMIT_MESSAGE, None))
            c = self.client.post("/chat", headers=self.h, json={"message": "hi"})
            self.assertEqual((c.status_code, c.json()["detail"]), (503, self.ai.AI_LIMIT_MESSAGE))

    def test_site_limit_setting(self):
        self.assertEqual([self.ai._daily_limit(t) for t in ("", " 250 ", "0", "-5", "lots")], [1000, 250, 0, 1000, 1000])
        with mock.patch.object(self.ai, "DAILY_LIMIT", 0):                          # 0: no limit
            self.assertEqual([self.compare()[0].status_code for _ in range(3)], [200] * 3)

    def test_password_guessing_is_stopped_per_email(self):
        self.rules("PASSWORD_TRY", [(3, 900)])
        email = f"u{id(self)}@example.com"
        login = lambda password, who=email, **kw: self.client.post("/auth/login", json={"email": who, "password": password}, **kw)
        self.assertEqual([login("wrong-1").status_code, login("wrong-2").status_code], [401, 401])
        self.assertEqual(login("secret123").status_code, 200)                       # the right password clears the count
        self.assertEqual([login("wrong").status_code for _ in range(3)], [401] * 3)
        r = login("secret123", headers={"X-Forwarded-For": "203.0.113.9"}, who=email.upper() + " ")   # a new address doesn't help
        self.assertEqual(r.status_code, 429)
        self.assertRegex(r.json()["detail"], r"^Too many tries\. Please wait \d+ minutes and try again\.$")
        self.assertEqual(login("nope", who="nobody@example.com").status_code, 401)  # other emails are unaffected
        change = self.client.post("/auth/change-password", headers=self.h, json={"old_password": "x", "new_password": "newpass99"})
        self.assertEqual(change.status_code, 429)
        with self.later(901):
            self.assertEqual(login("secret123").status_code, 200)

    def test_new_accounts_are_limited(self):
        self.rl.limiter.reset()
        self.rules("REGISTER", [(1, 3600)])
        self.register(f"x{id(self)}@example.com")
        r = self.client.post("/auth/register", json={"name": "Two", "email": f"y{id(self)}@example.com", "password": "secret123"})
        self.assertEqual(r.status_code, 429)
        self.assertIn("Too many new accounts from this network", r.json()["detail"])

    def test_every_endpoint_has_a_light_limit_per_person(self):
        self.rl.limiter.reset()
        self.rules("EVERY_REQUEST", [(2, 60)])
        self.assertEqual([self.client.get("/learn/tracks").status_code for _ in range(3)], [200, 200, 429])
        self.assertEqual(self.client.get("/learn/tracks", headers=self.h).status_code, 200)   # signed in: counted apart
        r = self.client.get("/learn/tracks", headers={"Origin": "https://finmate.example"})
        self.assertEqual((r.status_code, r.headers["access-control-allow-origin"]), (429, "*"))   # the website can read it

    def test_used_up_windows_are_forgotten(self):
        limiter = self.rl.Limiter()
        limiter.use("a", [(5, 60)]); limiter.use("b", [(5, self.rl.DAY)])
        with self.later(120):
            limiter.use("c", [(5, 60)])
            self.assertEqual(set(limiter._uses), {"b", "c"})

    def test_many_requests_at_once_cant_slip_past(self):
        limiter, allowed = self.rl.Limiter(), []
        threads = [threading.Thread(target=lambda: allowed.append(limiter.use("k", [(10, 60)]) is None)) for _ in range(40)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual(allowed.count(True), 10)

    def test_waits_read_naturally(self):
        self.assertEqual([self.rl.wait_text(s) for s in (0.2, 1, 45, 60, 61, 899, 3600, 3601, 86399)],
                         ["1 second", "1 second", "45 seconds", "60 seconds", "2 minutes", "15 minutes", "60 minutes", "2 hours", "24 hours"])


class StartupSafetyTest(unittest.TestCase):
    def run_auth_import(self, secret, database_url=""):
        env = dict(os.environ, JWT_SECRET=secret, DATABASE_URL=database_url, PYTHONDONTWRITEBYTECODE="1")
        with tempfile.TemporaryDirectory() as tmp:
            return subprocess.run([sys.executable, "-c", f"import sys; sys.path.insert(0, {REPO!r}); import auth; print(auth.USE_POSTGRES)"],
                                  cwd=tmp, env=dict(env, PYTHONIOENCODING="utf-8"), capture_output=True, text=True, encoding="utf-8", timeout=60)

    def test_both_postgres_addresses_work_and_others_stop_the_start(self):
        if TestClient is None:
            self.skipTest("fastapi not installed")
        for url, postgres in (("postgresql://u:p@db/x", "True"), (" postgres://u:p@db/x\n", "True"), ("  ", "False")):
            p = self.run_auth_import("s" * 48, url)
            self.assertEqual((p.returncode, p.stdout.split()[-1:]), (0, [postgres]), p.stderr)
        p = self.run_auth_import("s" * 48, "mysql://user:hidden-pw@db/x")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("DATABASE_URL must start with", p.stderr)
        self.assertNotIn("hidden-pw", p.stderr)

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
