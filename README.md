# Eco Expense Tracker

ITEC 4020 project: an AI-enhanced client-server web app.

You type an expense ("Uber Eats Osmow's, $24.81"). The server asks an AI model (Google Gemini) two things in one call: which category it belongs to, and whether it is a charge that repeats. It then saves both. The page shows your expenses and what you spent per category. An **AI tips** button sends those totals to the AI, which tells you what to work on. An **Evaluation** page shows how accurate the AI is on 50 labelled test expenses.

**Team:** David Hanna, Parth Gupta, John Mandarino
**Live URL:** http://13.184.157.39:3000 (AWS EC2, US East (Ohio))
**Evaluation page:** http://13.184.157.39:3000/eval.html


## How it works

```
Browser (index.html, eval.html)
   |  fetch() - JSON, no page reloads
   v
server.js (Express on AWS EC2)  --->  ai.js  --->  Gemini API (key in .env)
   |
   v
repository.js (data layer)  --->  data/expenses.json
```

1. The user submits the form. `index.html` sends `POST /api/expenses`.
2. `server.js` checks the input. If it's bad, the server answers **400**.
3. `ai.js` asks Gemini for one category: groceries, dining, transport, shopping, bills or other. Anything else becomes "other".
4. The server saves the expense through `repository.js` and answers **201**.
5. If Gemini is down or the key is wrong, the server answers **502** and saves nothing.

## Files

| File | What it does |
|---|---|
| `server.js` | Express server and all routes, validation and status codes |
| `repository.js` | Data layer: the only file that reads or writes `data/expenses.json` |
| `ai.js` | Talks to the AI: `classify()` picks the category, `getTips()` says what to work on |
| `evaluator.js` | Runs the AI over `data/test_set.csv` and works out the metrics |
| `eval.js` | The `npm run eval` command: runs the evaluation from the terminal |
| `public/index.html` | Home page: add form, totals, AI tips, expense table |
| `public/eval.html` | Evaluation page: metrics table, F1 chart, confusion matrix, mistakes |
| `data/expenses.json` | The saved expenses (the database). Live data: created on the server, kept off GitHub by `.gitignore` |
| `data/budgets.json` | The monthly budget for each category (made the first time you set one). Also live data, not on GitHub |
| `data/sample_expenses.json` | Database sample: 17 November expenses. Copy it to `expenses.json` to start with data |
| `data/sample_budgets.json` | Sample budgets for 4 categories. Copy it to `budgets.json` |
| `data/test_set.csv` | 50 test expenses, each hand-labelled with its category AND whether it recurs |
| `data/eval_results.json` | Metrics from the last evaluation run (shown on the Evaluation page) |
| `data/eval_predictions.csv` | Every test expense with the label and what the AI answered |
| `.env.example` | Template for the settings and API key (copy it to `.env`) |

## API routes

| Method | Route | What it does | Status codes |
|---|---|---|---|
| GET | `/api/expenses` | List all expenses | 200 |
| POST | `/api/expenses` | Body `{description, amount, date}`: validate, AI category, save | 201, 400, 502 |
| DELETE | `/api/expenses/:id` | Delete one expense | 204, 404 |
| GET | `/api/summary` | Total spent and the per-category totals | 200 |
| GET | `/api/budgets` | Each budget with spend so far and the projected month-end total | 200 |
| PUT | `/api/budgets/:category` | Body `{amount}`: set a budget, or `null` to clear it | 200, 400, 404 |
| GET | `/api/recurring` | The standing charges the AI spotted, and what they cost a year | 200 |
| POST | `/api/tips` | AI reads the totals and says what to work on | 200, 400 (no expenses), 502 |
| GET | `/api/eval` | The saved results of the last evaluation | 200, 404 (not run yet) |
| POST | `/api/eval/run` | Start an evaluation in the background. Optional body `{limit}` to test fewer rows | 202, 400 (bad limit), 409 (one already running) |
| GET | `/api/eval/status` | How far the running evaluation has got | 200 |
| any | other `/api/...` | Unknown route | 404 |

## AI tips

The app does not score or judge your spending itself. It only adds up what you spent per category, and
when you press **Get tips from AI** it sends those totals to the model, which answers with 3 short tips on
what to work on, biggest problem first.

The AI only ever receives the category totals, never your expense descriptions.

## Budgets

Set a monthly limit for any category on the home page. For each one the server reports what has been
spent so far and a **projection**: keep spending at the same daily rate and this is where the month ends.

    projected = spent so far / day reached * days in the month

A category is "on track" under 80% of its budget, "getting close" from 80%, and "heading over budget"
once the projection passes the limit. The point is to find out while there is still a month left to act in,
rather than on the last day.

"This month" means the month of the newest expense, not today's date. A tracker being marked in December
should still report on the November data it holds instead of showing zeros.

## Recurring charges

When an expense is saved, the same AI call that picks the category also answers whether the charge
repeats. The home page groups those into the standing charges, shows what they cost now, and multiplies
by 12 — the number most people have never added up.

The label we gave the AI, and the rule used for the test set, is:

> A charge that repeats automatically on a fixed schedule at least once a year, without a new purchase
> decision each time.

So rent, hydro, internet, a phone plan, Netflix, Spotify, a monthly bank fee, a yearly membership and
tuition installments all count. Weekly groceries do not, however regular they are, because each shop is a
fresh decision. A driver's licence renewal does not either, because five years is longer than a year.
Judgement calls either way are ours, and the test-set labels follow exactly this rule.

## Run it locally

You need Node.js 18 or newer (`node --version`) and a free Gemini API key from https://aistudio.google.com.

**Windows (PowerShell or cmd):**
```powershell
npm install
copy .env.example .env
```
**Mac / Linux:**
```bash
npm install
cp .env.example .env
```

Open `.env` and paste your key after `LLM_API_KEY=`. To start with the sample data (optional):
```powershell
copy data\sample_expenses.json data\expenses.json      # Windows
copy data\sample_budgets.json data\budgets.json
```
```bash
cp data/sample_expenses.json data/expenses.json        # Mac / Linux
cp data/sample_budgets.json data/budgets.json
```
Then:
```
npm start
```
Open http://localhost:3000.

## Evaluation

There are two ways to run it, and both go through `evaluator.js`, so the metrics are worked out by the
same code either way.

**From the page:** open the Evaluation page and press **Run evaluation**. A full run takes a few minutes, so
the server cannot answer one long request; instead `POST /api/eval/run` starts the run in the background and
answers **202 Accepted**, and the page asks `GET /api/eval/status` every 2 seconds to draw the progress bar.
Only one run is allowed at a time (a second one gets **409 Conflict**), because two runs at once would hit the
model's rate limit and spoil both sets of numbers.

**From the terminal:**
```
npm run eval          the whole test set
npm run eval -- 20    a shorter run over 20 of them
```

Either way it sends the test expenses to the AI with a pause between calls (`EVAL_DELAY_MS` in `.env`, 3 seconds by default) to stay under the free-tier limit, and saves `data/eval_results.json` and `data/eval_predictions.csv`.

### Short runs

A full run takes a few minutes, which is a long time to wait while building the app, so the page also
offers a 20-row run. The test set is grouped by category, so the first 20 rows would be
almost all groceries and dining; instead `pickRows()` in `evaluator.js` steps evenly through the file so
every category is still represented.

A short run is for checking that the app works. **The marked results come from the full 50**, because the
project requires a labelled test set of at least 50 records. Results saved from a short run carry
`"sampled": true` and the Evaluation page says so in red, so a partial run cannot be mistaken for the real one.

The one evaluation run measures **both** AI jobs, because both answers come back from the same call:
50 calls, two sets of metrics, no extra quota.

**1. Category (6 classes)**

| Metric | Meaning |
|---|---|
| Accuracy | correct ÷ total |
| Precision | of the expenses the AI put in a category, how many really belong there: TP ÷ (TP + FP) |
| Recall | of the expenses that really belong in a category, how many the AI found: TP ÷ (TP + FN) |
| F1 | balance of precision and recall: 2PR ÷ (P + R) |
| Confusion matrix | rows = true category, columns = what the AI said |
| Latency | average and slowest time per AI call (ms) |
| Cost | $0 per 100 requests (Gemini free tier) |

**2. Recurring charge detection (yes/no)**

Only 11 of the 50 test expenses are recurring, so a model that answered "no" every single time would
already score 78% accuracy. That is why this one is judged on precision and recall rather than accuracy:

| Metric | Meaning |
|---|---|
| Precision | of the charges it flagged as recurring, how many really were |
| Recall | of the charges that really recur, how many it found |
| F1 | the balance of the two |
| 2×2 matrix | true positives, false positives, misses and correct rejections |

A **miss** costs the user more than a false flag: a subscription they never notice keeps taking money,
while a wrong flag is only noise they can ignore. So recall is the number to improve first.

### Results (full run, all 50 test expenses, gemini-2.5-flash)

**Category: 45 of 50 correct, accuracy 90%**

| Category | Test rows | Precision | Recall | F1 |
|---|---|---|---|---|
| groceries | 9 | 1.00 | 1.00 | 1.00 |
| dining | 9 | 1.00 | 0.78 | 0.88 |
| transport | 9 | 1.00 | 1.00 | 1.00 |
| shopping | 8 | 1.00 | 1.00 | 1.00 |
| bills | 8 | 0.73 | 1.00 | 0.84 |
| other | 7 | 0.67 | 0.57 | 0.62 |

**Recurring detection:** 11 of 11 recurring charges found, 0 wrongly flagged: precision 1.00, recall 1.00, F1 1.00.

**Latency:** 474 ms average per AI call, 638 ms slowest. **Cost:** $0 per 100 requests (Gemini free tier).

**The 5 mistakes:**

| # | Expense | Our label | AI said |
|---|---|---|---|
| 17 | McDonald's late night | dining | other |
| 18 | Coffee and muffin at Second Cup | dining | other |
| 44 | York University tuition installment | other | bills |
| 46 | TD monthly account fee | other | bills |
| 50 | Costco membership renewal | other | bills |

Every mistake sits on the border of "other". Three are charges that repeat (tuition, a bank fee, a
membership), and the AI files repeating charges under bills even though our definition of bills is
phone, internet, utilities, rent and subscriptions. Two dining rows were missed outright. A sharper
definition of "bills" and "other" in the prompt in `ai.js` is the first thing to try.

The full table, F1 chart and confusion matrix are on the Evaluation page.

## Deploy to AWS EC2

The live app runs on one EC2 instance (Ubuntu 24.04, `t3.micro`) in **US East (Ohio)**. New AWS
accounts on the Free plan can be limited to one region; ours is Ohio. Everything happens in the browser,
so no SSH keys are needed on Windows.

1. **Billing alarm first.** AWS console → **Budgets** → **Create budget** → **Zero spend budget** → enter
   your email → Create. (Ours: "My Zero-Spend Budget", emails us if spending goes above $0.01.)
2. **Launch the server.**
   - **EC2** → **Launch instance**.
   - Name `eco-expense-tracker`, image **Ubuntu Server 24.04 LTS**, instance type marked **Free tier eligible**.
   - Key pair: **Proceed without a key pair**.
   - Network settings → **Edit**. Keep the SSH rule (source Anywhere, which the browser terminal needs),
     then **Add security group rule**: Custom TCP, port **3000**, source **Anywhere (0.0.0.0/0)**.
   - Click **Launch instance**.
3. **Connect.** Open the instance → **Connect** → **EC2 Instance Connect** → **Connect**. A terminal opens in the browser.
4. **Install Node and get the code:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs git
   sudo npm install -g pm2
   git clone https://github.com/davidhnna/eco-expense-tracker.git app
   cd app
   npm install
   cp .env.example .env
   nano .env          # paste the Gemini key, then Ctrl+O, Enter, Ctrl+X
   chmod 600 .env     # only our user can read the key
   cp data/sample_expenses.json data/expenses.json    # start with the sample data
   cp data/sample_budgets.json data/budgets.json
   ```
5. **Start it and keep it running:**
   ```bash
   pm2 start server.js --name eco
   pm2 save
   pm2 startup        # run the "sudo env PATH=..." line it prints, so it restarts after a reboot
   ```
6. Open `http://<Public IPv4 address>:3000`. Ours: http://13.184.157.39:3000

**Updating after pushing new code** (the first command throws away the server's own copy of the
evaluation results, so the version from GitHub comes down cleanly; the expenses are not touched):
```bash
cd ~/app && git checkout -- data/ && git pull && npm install && pm2 restart eco
```

Stopping the instance gives it a new public IP when it starts again, so leave it running until after
the presentation. When the course is over: **EC2 → Instances → Terminate**.

## What we changed from the reference code (Lecture 10)

| Reference file | Our file | Kept | Changed / added |
|---|---|---|---|
| `01-frontend-integration/api/server.js` | `server.js` | Express, `express.json()`, JSON 404, status codes | Our expense routes, input validation, 502 when the AI fails, AI tips route, serves the pages itself (no CORS needed) |
| `01-frontend-integration/web/index.html` | `public/index.html` | The `request()` fetch helper | Our form, totals, tips and expense table |
| `02-agent/model.js` | `ai.js` | One OpenAI-compatible endpoint set by `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`; the key stays on the server | No agent tools; instead `classify()` (category, off-list answers become "other") and `getTips()` (tips from the category totals) |
| (new) | `repository.js`, `evaluator.js`, `eval.js`, `public/eval.html`, `data/` | | Data layer, evaluation and metrics, background evaluation run with live progress, Evaluation page, test set |

## Security

- The API key lives only in `.env`, which `.gitignore` keeps off GitHub.
- The browser never sees the key, because only the server calls the AI.
- All input is checked on the server before anything is saved.
- Expense text is escaped before it's shown on the page.
- The AI only receives totals for the tips, never the full expense list.
- On EC2 the key is in `/home/ubuntu/app/.env` with permissions `600`; the security group opens only port 3000 (the app) and port 22 (the browser terminal).
