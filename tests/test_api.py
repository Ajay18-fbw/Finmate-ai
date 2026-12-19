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
        "GROQ_MODEL": "",                              # the default model, whatever .env says
    })
    _saved["env"].start()
    fake_yf = types.ModuleType("yfinance"); fake_yf.Search = FakeSearch
    fake_sd = types.ModuleType("stock_data"); fake_sd.get_stock_data = fake_get_stock_data
    _saved["mods"] = mock.patch.dict(sys.modules, {"yfinance": fake_yf, "stock_data": fake_sd})
    _saved["mods"].start()
    for name in ("main", "auth", "ai_report", "ai_client", "market_summary", "conversations"):  # import fresh under the fakes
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
        conn = main.get_db()
        try:
            left = conn.execute("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", (cid,)).fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(left, 0)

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
        conn = main.get_db()
        try:
            return conn.execute("SELECT conversation FROM user_profiles WHERE user_id = ?", (user_id,)).fetchone()[0]
        finally:
            conn.close()

    def write_old_chat(self, user_id, value):
        conn = main.get_db()
        try:
            conn.execute("UPDATE user_profiles SET conversation = ? WHERE user_id = ?", (value, user_id))
            conn.commit()
        finally:
            conn.close()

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
        self.addCleanup(p_fetch.stop); self.addCleanup(p_ai.stop)

    def reset(self):
        self.ms._cache.update(at=0.0, data=None, key=None)

    def get(self, **kw):
        r = self.client.get("/market/summary", **kw)
        self.assertEqual(r.status_code, 200, r.text)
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
        self.assertIn("Pharma +1.48%", prompt)
        self.assertIn("no predictions", prompt)
        self.assertEqual(kwargs["timeout"], self.ms.AI_TIMEOUT)

    def test_public_endpoint_ignores_a_bad_token(self):
        # A stale token must not get a 401 here: the app would log the user out for it.
        self.assertTrue(self.get(headers={"Authorization": "Bearer junk"})["success"])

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
