<div align="center">

# 💰 FinMate AI
### India's AI-Powered Personal Finance Advisor

[![Python](https://img.shields.io/badge/Python-3.12+-blue.svg)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-Latest-green.svg)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://reactjs.org)
[![Groq](https://img.shields.io/badge/AI-Groq%20GPT--OSS%20120B-orange.svg)](https://groq.com)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Status](https://img.shields.io/badge/Status-Active%20Development-brightgreen.svg)]()

[Why FinMate?](#-why-finmate-not-chatgpt-or-gemini) • [Features](#-features) • [Tech Stack](#-tech-stack) • [Installation](#-installation) • [Usage](#-usage) • [Roadmap](#-roadmap)

</div>

---

## 🧠 About

**FinMate AI** is a full-stack AI-powered personal finance web application built to explore the intersection of **LLM APIs**, **real-time financial data**, and **multilingual user experience** for Indian users.

The core idea: most online financial tools assume the user speaks English and already understands finance. FinMate AI flips this — it communicates in **Hindi/Hinglish**, accepts plain questions like *"Bhai meri salary 35,000 hai, kya karun?"* and responds with a clear, personalized, step-by-step financial plan.

---

## 🤔 Why FinMate? Not ChatGPT or Gemini?

This is the most important question. Here's the honest answer:

### 1. 🎯 Domain-Specific vs General Purpose

ChatGPT and Gemini are **general-purpose** assistants. FinMate is built **exclusively for Indian personal finance**.

```
ChatGPT: "You should consider diversifying your portfolio 
          with index funds and bonds..."

FinMate: "Teri salary Rs.35,000 aur expenses Rs.22,000 ke 
          hisaab se abhi Rs.13,000 bachte hain. 
          
          Step 1: Rs.5,000 emergency fund mein daal
                  (target: Rs.1,32,000 — 6 months cover)
          Step 2: Rs.5,000 Nifty 50 SIP shuru karo
                  (5 saal baad: Rs.3.8 Lakh+)
          Step 3: Rs.2,000 PPF — Rs.600 tax bachega
          Step 4: Rs.1,000 health insurance lo"
```

The difference: **FinMate uses your actual numbers. ChatGPT gives general theory.**

---

### 2. 💾 Persistent Financial Memory

ChatGPT/Gemini forget everything when you close the tab. FinMate remembers your complete financial profile.

```
Session 1 (Monday):
You: "Meri salary 45,000 hai"
FinMate: Saves your profile permanently

Session 2 (Friday):
You: "Aaj bonus mila Rs.10,000 — kya karun?"
FinMate: "Tera emergency fund Rs.8,000 tha last time.
          Rs.7,000 wahan daalo, Rs.3,000 SIP top-up karo"
          → Already knows your situation!

ChatGPT: "What is your salary and financial situation?"
          → Starts from zero every time
```

---

### 3. 📊 Live Market Data Integration

ChatGPT and Gemini have **knowledge cutoffs** — they don't know today's stock prices.

```
You: "Reliance mein invest karun?"

ChatGPT: "Reliance is a good company with strong fundamentals..."
          → No current price, no live data

FinMate: "RELIANCE.NS — Current: Rs.1,321 | RSI: 31 (Oversold)
          52W High: Rs.1,611 | Today: -2.1%
          Technical: Bearish MACD, near support Rs.1,290
          Fundamental: P/E 22x, Revenue Rs.10.5T
          
          Verdict: HOLD — Wait for RSI above 40
          Target: Rs.1,450 (6 months)"
          → Real data, real analysis, right now
```

---

### 4. 🇮🇳 India-Specific Financial Knowledge

General AI gives global advice. FinMate knows Indian finance deeply.

```
Topics ChatGPT handles generically that FinMate handles specifically:

✅ Section 80C, 80D, 80CCD tax deductions
✅ PPF, NPS, ELSS — Indian instruments only
✅ NSE, BSE, Nifty 50, Sensex
✅ New vs Old Tax Regime comparison
✅ SEBI regulations
✅ Indian mutual fund houses (Mirae, Parag Parikh, Axis)
✅ CIBIL score guidance
✅ HRA calculation for Indian salaried employees
```

---

### 5. 💬 Natural Hinglish — Not Just Hindi Translation

ChatGPT translates English financial concepts into Hindi. FinMate thinks in Hinglish natively.

```
ChatGPT Hindi mode:
"आपको विविध पोर्टफोलियो बनाना चाहिए जिसमें..."
→ Direct translation, sounds unnatural

FinMate:
"Yaar, abhi tera sara paisa FD mein hai — yeh thoda 
risky hai inflation ke against. Chal SIP shuru karte 
hain, Rs.1,000 se bhi ho jaata hai. Nifty 50 mein 
lagao — market ke saath grow karta hai..."
→ Sounds like a real dost talking
```

---

### 6. 💰 Built for Indian Income Levels

Global AI tools are optimized for Western financial contexts ($, €, global markets). FinMate is calibrated for **Indian salaries, Indian prices, Indian goals**.

```
FinMate understands:
→ Rs.15,000/month salary (entry level)
→ Rs.25,000 rent in Mumbai
→ Getting married in 2 years
→ Sending money to parents every month
→ Planning for a home loan in India
→ Gold as investment (very Indian concept)

ChatGPT would suggest: "Consider a Roth IRA..." 
→ Completely irrelevant for India
```

---

### Summary Table

| Feature | ChatGPT / Gemini | FinMate AI |
|---|---|---|
| Financial Memory | ❌ Resets every session | ✅ Permanent profile |
| Live Stock Data | ❌ Knowledge cutoff | ✅ Market data via yfinance |
| Indian Tax Laws | Generic | ✅ 80C, 80D, HRA specific |
| Indian Markets | Generic | ✅ NSE, BSE, Nifty, Sensex |
| Language | Translated Hindi | ✅ Native Hinglish |
| Personalization | Based on chat only | ✅ Full financial profile |
| Stock Analysis | Text only | ✅ RSI, MACD, Live data |
| Indian Salary Context | ❌ Western-biased | ✅ Rs. calibrated |

> **In short: ChatGPT is a smart generalist. FinMate is a specialist who knows your finances.**

---

## ✨ Features

| Module | Description | Status |
|---|---|---|
| 🤖 AI Financial Chat | Hindi/Hinglish advice that uses your saved income, expenses, goals and risk profile. History is kept and can be cleared | ✅ Live |
| 🧭 Setup wizard | First login asks for monthly income, expenses, risk appetite, trading style and a first goal | ✅ Live |
| 🎯 Goals | Add, edit and track goals; shows progress and the monthly saving each needs | ✅ Live |
| 📊 Stock Analysis | Stocks, indices, crypto, forex, commodities → technical indicators + AI Buy/Hold/Sell report, with market open/closed status | ✅ Live |
| 🔍 Screener · ⚖️ Compare · 📰 News | Filter by RSI/P/E/trend, compare two assets, market news | ✅ Live |
| ⭐ Watchlist | Saved on your account, so it follows you across devices; live prices and each stock's next results or dividend date | ✅ Live |
| 📅 Calendar | Results dates, dividends and splits for your watchlist and the Nifty 50 (Yahoo Finance), plus IPO dates. Month and list views, filters, and "Upcoming this week" on Home | ✅ Live |
| 🎮 Paper trading | Practise with ₹10 lakh of virtual money: Indian and world shares, ETFs, mutual funds, crypto, forex and commodities at live prices, at any time (after-hours orders fill at the last price). Estimated charges, live exchange rates, holdings and P&L in rupees, a chart against the Nifty 50, and an AI coach that reviews your trades. Virtual money only, no real trades | ✅ Live |
| 🧾 Tax Calculator | Old vs new regime for salaried individuals, tax year 2026-27 rules (standard deduction, 87A rebate with marginal relief, surcharge, cess) | ✅ Live |
| 📈 SIP Planner | SIP returns and "how much per month for my target" | ✅ Live |
| 📚 Learn | 19 short lessons in 5 tracks (money basics, investing, stock market, technical analysis, tax), each with a ₹ example and a quiz. Open without an account; progress saves when signed in. "Ask FinMate about this" opens the chat with the lesson as context | ✅ Live |
| 🔑 Accounts | Email + password sign-up, JWT sessions, change password | ✅ Live (password reset by email: planned) |
| 📊 Portfolio, mutual fund data, health score | | 📋 Planned |

---

## 🛠 Tech Stack

### Backend
| Technology | Purpose |
|---|---|
| Python 3.12+ | Core language |
| FastAPI | REST API with request validation and auto-generated docs at `/docs` |
| Groq API (GPT-OSS 120B by default, set with `GROQ_MODEL`) | AI chat, stock reports and comparisons |
| yfinance + Pandas | Market data and indicators (RSI, MACD, moving averages, Bollinger Bands). Prices can be delayed |
| feedparser | Market news from RSS feeds |
| SQLite (local) / PostgreSQL (production) | Users, profiles, goals, watchlist, chat history |
| python-jose + bcrypt | JWT sessions and password hashing |

### Frontend
| Technology | Purpose |
|---|---|
| React 19 + Vite | UI and dev server |
| Inline styles | Light and dark themes (no CSS framework) |
| Axios | API calls |

---

## 📁 Project Structure

```
Finmate-ai/
├── main.py              # FastAPI app: all API routes
├── auth.py              # Database setup, users, JWT, saved profiles
├── rate_limit.py        # Usage limits: AI calls, password tries, sign-ups, all requests
├── postgres.py          # Postgres connections, reused between requests
├── stock_data.py        # Market data + technical indicators (yfinance)
├── day_levels.py        # The day's high, low, VWAP; 52-week range; gaps in Yahoo's prices
├── company_details.py   # P/E, EPS, margins, from the accounts when Yahoo refuses its own
├── ai_report.py         # AI stock report prompts (Groq)
├── symbols.py           # Name → ticker lookup ("reliance" → RELIANCE.NS)
├── verdict.py           # Reads the BUY/HOLD/SELL line from AI reports
├── market_utils.py      # Market open/closed status
├── tax_calculator.py    # Old vs new regime, rules per tax year
├── sip_calculator.py    # SIP and goal calculations
├── learn.py             # Learn section: reads lessons/, scores quizzes, saves progress
├── events_calendar.py   # Calendar: Yahoo results/dividend/split dates + ipos.json
├── ipos.json            # IPO dates for the calendar, kept up to date by hand
├── paper_trading.py     # Paper trading: virtual account, orders, charges, P&L, AI coach
├── lessons/             # Lesson content: tracks.json + one Markdown file per lesson
├── tests/               # Unit tests + offline API tests
├── requirements.txt     # Pinned backend dependencies
├── requirements-dev.txt # + test client
├── render.yaml, Procfile# Backend deployment (Render)
├── neon.ts, package.json# Neon database settings, used only by the `neon` command
├── .env.example         # Backend settings template
└── frontend/
    ├── src/App.jsx      # The whole UI (pages, components, state)
    ├── src/main.jsx     # React entry point
    ├── vercel.json      # Frontend deployment (Vercel)
    └── .env.example     # VITE_API_URL template
```

---

## ⚡ Installation

### Prerequisites
- Python 3.12+
- Node.js 20+
- Git

### Backend Setup

```bash
git clone https://github.com/Ajay18-fbw/Finmate-ai.git
cd Finmate-ai

python -m venv venv
venv\Scripts\activate          # Windows
source venv/bin/activate       # Mac/Linux

pip install -r requirements.txt
```

Copy `.env.example` to `.env` and fill it in:

```env
GROQ_API_KEY=your_groq_api_key_here      # free at https://console.groq.com
JWT_SECRET=a_long_random_string          # required; the server will not start without it
DATABASE_URL=                            # leave empty for local SQLite; Postgres URL in production
AI_DAILY_LIMIT=                          # AI calls the whole site may make in 24 hours; empty = 1000
```

With the [Neon CLI](https://neon.com/docs/reference/neon-cli), `neon link` and then `neon env pull` fill in `DATABASE_URL`.
The app then uses that online database on your PC too, so what you do locally changes the live data.
Empty `DATABASE_URL` to go back to SQLite.

Generate a `JWT_SECRET` with `python -c "import secrets; print(secrets.token_urlsafe(48))"`.

```bash
uvicorn main:app --reload      # API at http://localhost:8000, docs at /docs
```

### Frontend Setup

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

For a deployed backend, set `VITE_API_URL` (see `frontend/.env.example`).

### Tests

```bash
pip install -r requirements-dev.txt
python -m unittest discover -s tests -t .
```

The API tests run offline: market data and the AI are replaced with fakes. They use a temporary
SQLite file. To run them on Postgres, set `TEST_DATABASE_URL` to any Postgres address: the tests
work in a new schema of their own and drop it at the end.

### Usage limits

The numbers are at the top of `rate_limit.py`. Someone over a limit gets a 429 that says how long to wait.

| What | Limit |
|---|---|
| AI calls per person: chat, stock reports, compare, news (6 per search), trade coach | 30 a minute, 300 a day |
| AI calls by the whole site | `AI_DAILY_LIMIT` a day (1000) |
| Password tries per email | 10 in 15 minutes; the right password clears the count |
| New accounts per network | 30 an hour |
| All requests per person | 300 a minute |

Counts are kept in memory, so they restart with the server and assume one server process, which
is how `render.yaml` runs it.

### Editing lessons

Lessons live in `lessons/` and need no code changes:

- `lessons/tracks.json` lists the tracks in order, and the lesson ids in each.
- Each lesson is `lessons/<id>.md`: a header (`title`, `summary`, `minutes`), the reading, an `## Example` section, then a `## Quiz` with 3 to 5 questions. Mark the right option with `- [x]` and put the explanation on a line starting with `>`. The full format is at the top of `learn.py`.

The server picks up edits without a restart. A file that breaks the format is skipped and logged, and the tests check every lesson file.

### Updating IPO dates

Yahoo Finance has no IPO data, and FinMate never scrapes NSE or BSE, so the calendar's IPOs come from `ipos.json`, kept up to date by hand. Copy the details from the company's offer document (RHP) or the exchange's public issue notice:

```json
{"updated": "2026-12-20",
 "ipos": [{"name": "Example Ltd", "open": "2026-12-22", "close": "2026-12-24",
           "allotment": "2026-12-26", "listing": "2026-12-29",
           "price_band": [134, 142], "lot_size": 105, "issue_size_cr": 400,
           "board": "Mainboard", "exchanges": ["NSE", "BSE"],
           "symbol": "EXAMPLE.NS", "source": "https://..."}]}
```

Only `name`, `open` and `close` are required; leave out anything not announced yet. Add `symbol` once the stock lists, so "Analyse" works for it. The server picks up edits without a restart. An entry with a mistake is skipped and logged, and a missing file just shows no IPOs. Remove old IPOs now and then: anything more than a year old never shows.

### Paper trading rules

Paper trading is for practice only: virtual money, no broker, no payments, no real trades.

- Each account starts with ₹10,00,000. "Start over" deletes the orders and resets the cash.
- Anything Yahoo Finance prices can be traded: Indian shares and ETFs (`ITC.NS`, `NIFTYBEES.NS`), world shares and ETFs (`AAPL`, `VOD.L`, `SPY`), mutual funds, crypto (`BTC-USD`), forex pairs (`EURINR=X`) and commodity futures (`GC=F` for gold). Indices such as `^NSEI` can't be bought; the message suggests an index ETF instead.
- The account stays in rupees. Prices in other currencies are converted at Yahoo's live exchange rate (`USDINR=X`, `GBPINR=X` and so on), so currency moves show up in the profit and loss. London prices in pence are converted to pounds first.
- Indian shares trade in whole shares. Other assets can be bought in parts: up to 4 decimal places for world shares, 3 for funds and commodities, 8 for crypto and 2 for forex. The smallest order is ₹1.
- Every order is a market order at Yahoo Finance's latest price, fetched by the server. A price sent by the browser is ignored.
- Orders are accepted at any time, so you can practise whenever you like. When that asset's market is closed, the order fills at the last price and is marked "After hours"; a real order would wait for the market to open and could fill at a different price. Crypto trades all day, every day, and mutual funds are priced once a day.
- Charges are rough estimates for each kind of asset, shown in the order panel, and come out of the virtual cash:
  - Indian shares: delivery trades at a typical discount broker, with brokerage of 0.1% up to ₹20, 0.1% STT, NSE and SEBI fees, 0.015% stamp duty on buys, a ₹20 DP charge on sells and 18% GST on the fees.
  - World shares: 0.25% brokerage plus GST, and about 1% for converting rupees to the share's currency and back.
  - Mutual funds: 0.005% stamp duty on purchases, nothing on redemptions.
  - Crypto: an exchange fee of about 0.2% plus GST.
  - Forex: a spread of about 0.05%.
  - Commodities: brokerage of 0.03% up to ₹20, 0.01% CTT on sells, and GST.

  Real charges differ. Rates are in `paper_trading.py`.
- Holdings use the average cost method. Cash is stored in paise and quantities in hundred-millionths, so balances add up exactly.

### Deployment

- **Backend (Render):** New > Blueprint, pick this repo, and `render.yaml` sets up a free server in Singapore. Enter `GROQ_API_KEY` and `DATABASE_URL` when asked; `JWT_SECRET` is generated. `DATABASE_URL` must be Postgres (Render's disk is wiped on redeploy, so SQLite loses users). Render's own free Postgres expires after 30 days, so use one that doesn't, such as Neon. The address may start with `postgresql://` or `postgres://`; the server won't start with anything else. The Python version comes from `.python-version`. (If you set `PYTHON_VERSION` instead, Render needs a full version such as `3.13.5`.)
- **Frontend (Vercel):** root directory `frontend`, and set `VITE_API_URL` to the backend URL.

---

## 💻 Usage

Sign up in the web app, finish the setup wizard, then ask the AI chat things like *"Meri salary 45,000 hai, SIP mein kitna daalun?"* — it answers with your saved numbers and goals.

The API can also be used directly:

```bash
curl -X POST http://localhost:8000/tax -H "Content-Type: application/json" -d '{"annual_salary": 1500000}'

# Everything that uses the AI needs the token from POST /auth/login:
curl http://localhost:8000/analyze/RELIANCE.NS -H "Authorization: Bearer YOUR_TOKEN"
curl "http://localhost:8000/compare?sym1=TCS.NS&sym2=INFY.NS" -H "Authorization: Bearer YOUR_TOKEN"
```

| Area | Endpoints |
|---|---|
| Account | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/update-profile`, `POST /auth/change-password` |
| Chat | `POST /chat`, `GET /chat/history`, `DELETE /chat/history` |
| Goals | `GET /goals`, `POST /goals`, `PUT /goals/{id}`, `DELETE /goals/{id}` |
| Watchlist | `GET /watchlist`, `PUT /watchlist`, `POST /watchlist/prices` |
| Markets | `GET /search/{text}`, `GET /screener`, `GET /ticker`, `GET /market/summary`; with a login: `GET /analyze/{symbol}`, `GET /compare`, `GET /news/{symbol}` |
| Calculators | `POST /tax`, `POST /sip` |

Full interactive docs: `http://localhost:8000/docs`.

---

## 🗺 Roadmap

- [x] AI Financial Chat with Hindi/Hinglish support
- [x] Saved financial profile, goals and chat history (memory)
- [x] Stock analysis with live data and technical indicators
- [x] AI Buy/Hold/Sell reports, screener, compare, news
- [x] Tax calculator (old vs new regime, current rules) and SIP planner
- [x] User accounts (JWT) with a watchlist synced across devices
- [x] Automated tests
- [x] Events calendar (results, dividends, splits, IPOs) and paper trading with virtual money, across Indian and world markets, crypto, forex and commodities
- [ ] Password reset by email
- [x] Usage limits for the AI, passwords and sign-ups
- [ ] Caching and faster AI responses
- [ ] Portfolio tracker and real mutual fund data
- [ ] Financial health score and finance dashboard
- [ ] Mobile app

---

## 🧩 Key Learnings

**AI & Prompt Engineering**
- Writing domain-specific system prompts for finance AI
- Injecting user context (salary, goals) into LLM prompts
- Balancing response quality vs speed with different models

**Backend**
- Building REST APIs with FastAPI
- Fetching and processing real-time financial data
- Custom technical indicator calculations with Pandas

**Frontend**
- React + Vite workflow
- Connecting React frontend to Python backend
- Displaying financial data in readable UI

**Finance Domain**
- SIP and mutual fund return calculations
- Tax deductions under Section 80C/80D
- Reading stock fundamentals and technical charts

---

## ⚠️ Disclaimer

FinMate AI provides general financial information for educational purposes only. It is **NOT** a SEBI registered investment advisor. For major financial decisions, please consult a certified financial planner.

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

---

<div align="center">

Built by **Ajay Singh** | B.Tech CSE | South Asian University, New Delhi

*"Learning AI and finance — one commit at a time."*

⭐ If you found this useful, please star the repo!

</div>
