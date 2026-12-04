// server.js: the Express server. Based on the Lecture 10 reference file 01-frontend-integration/api/server.js
// (same Express app, express.json(), JSON errors and status codes). What we changed: our own expense routes,
// input validation, the AI calls, and the server also hosts the web pages (so no CORS setup is needed).
require("dotenv").config();                       // loads the API key from .env (never from the code)
const express = require("express");
const fs = require("fs");
const path = require("path");
const repo = require("./repository");             // data layer
const ai = require("./ai");                       // AI model
const evaluator = require("./evaluator");         // the evaluation and its metrics

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));    // index.html and eval.html

// GET /api/expenses -> every saved expense, newest first
app.get("/api/expenses", (req, res) => {
  const expenses = repo.getAll().sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  res.json(expenses);
});

// POST /api/expenses -> check the input, ask the AI for the category, save
app.post("/api/expenses", async (req, res) => {
  const { description, amount, date } = req.body ?? {};

  // validation: 400 Bad Request with a clear message
  if (typeof description !== "string" || description.trim().length < 2)
    return res.status(400).json({ error: "Description must be at least 2 characters" });
  if (typeof amount !== "number" || !(amount > 0) || amount > 100000)
    return res.status(400).json({ error: "Amount must be a number greater than 0" });
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date)))
    return res.status(400).json({ error: "Date must be YYYY-MM-DD" });

  // AI: if the model is down or the key is wrong, answer 502 Bad Gateway and save nothing
  let result;
  try {
    result = await ai.classify(description.trim(), amount);
  } catch (err) {
    console.error(err.message);
    return res.status(502).json({ error: "The AI service is not available right now. Try again." });
  }

  // the AI answers both questions in one call: which category, and whether the charge repeats
  const saved = repo.add({ description: description.trim(), amount, date, category: result.category, recurring: result.recurring });
  res.status(201).json({ ...saved, ai_ms: result.ms });    // 201 Created
});

// DELETE /api/expenses/:id -> 204 if deleted, 404 if that id does not exist
app.delete("/api/expenses/:id", (req, res) => {
  const deleted = repo.remove(Number(req.params.id));
  if (!deleted) return res.status(404).json({ error: "Expense not found" });
  res.status(204).end();
});

// GET /api/summary -> totals overall and per category
function buildSummary() {
  const byCategory = {};
  let totalSpent = 0;
  for (const e of repo.getAll()) {
    byCategory[e.category] ??= { spent: 0, count: 0 };
    byCategory[e.category].spent += e.amount;
    byCategory[e.category].count += 1;
    totalSpent += e.amount;
  }
  return { totalSpent, byCategory };
}
app.get("/api/summary", (req, res) => res.json(buildSummary()));

// ---- budgets ---------------------------------------------------------------
// "This month" means the month of the newest expense, not today's date. A tracker that is being
// marked in December should still report on the November data it holds instead of showing zeros.

const daysInMonth = month => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();

function buildBudgetReport() {
  const expenses = repo.getAll();
  const budgets = repo.getBudgets();
  const month = expenses.length ? expenses.map(e => e.date.slice(0, 7)).sort().at(-1) : null;
  if (month === null) return { month: null, categories: [], totalBudget: 0, totalSpent: 0, totalProjected: 0 };

  const thisMonth = expenses.filter(e => e.date.startsWith(month));
  // how far into the month the data goes, so a part-finished month can be scaled up to a full one
  const dayReached = Math.max(...thisMonth.map(e => Number(e.date.slice(8, 10))));
  const total = daysInMonth(month);

  const spentBy = {};
  for (const e of thisMonth) spentBy[e.category] = (spentBy[e.category] ?? 0) + e.amount;

  const categories = [...new Set([...Object.keys(budgets), ...Object.keys(spentBy)])].sort().map(category => {
    const spent = Math.round((spentBy[category] ?? 0) * 100) / 100;
    const budget = budgets[category] ?? null;
    // straight-line projection: keep spending at the same daily rate for the rest of the month
    const projected = Math.round((spent / dayReached) * total * 100) / 100;
    let status = "no budget";
    if (budget !== null) status = projected > budget ? "over" : projected >= budget * 0.8 ? "close" : "under";
    return { category, budget, spent, projected, status, percent: budget ? Math.round((spent / budget) * 100) : null };
  });

  const sum = (rows, key) => Math.round(rows.reduce((t, r) => t + (r[key] ?? 0), 0) * 100) / 100;
  return {
    month, dayReached, daysInMonth: total, categories,
    totalBudget: sum(categories, "budget"), totalSpent: sum(categories, "spent"), totalProjected: sum(categories, "projected"),
  };
}

// GET /api/budgets -> every budget with what has been spent against it and where the month is heading
app.get("/api/budgets", (req, res) => res.json(buildBudgetReport()));

// PUT /api/budgets/:category -> set one budget (amount null clears it)
app.put("/api/budgets/:category", (req, res) => {
  const { category } = req.params;
  const { amount } = req.body ?? {};

  if (!ai.CATEGORIES.includes(category))
    return res.status(404).json({ error: "No such category" });
  if (amount !== null && (typeof amount !== "number" || !(amount > 0) || amount > 100000))
    return res.status(400).json({ error: "Budget must be a number greater than 0, or null to clear it" });

  repo.setBudget(category, amount);
  res.json(buildBudgetReport());
});

// ---- recurring charges -----------------------------------------------------
// The AI marks each expense as recurring when it is saved. This groups those by what they are,
// so the user sees the standing charges and what they add up to over a year.

function buildRecurring() {
  const groups = {};
  for (const e of repo.getAll()) {
    if (!e.recurring) continue;
    const key = e.description.toLowerCase().replace(/[^a-z ]/g, "").trim();   // "Netflix (Nov)" and "netflix" are one charge
    groups[key] ??= { description: e.description, category: e.category, times: 0, total: 0, latestDate: "", latestAmount: 0 };
    const g = groups[key];
    g.times += 1;
    g.total = Math.round((g.total + e.amount) * 100) / 100;
    if (e.date > g.latestDate) { g.latestDate = e.date; g.latestAmount = e.amount; g.description = e.description; }
  }

  // the newest amount is the best guess at what it costs now, so price rises are not averaged away
  const charges = Object.values(groups).sort((a, b) => b.latestAmount - a.latestAmount);
  const monthlyTotal = Math.round(charges.reduce((t, c) => t + c.latestAmount, 0) * 100) / 100;
  return { charges, monthlyTotal, yearlyTotal: Math.round(monthlyTotal * 12 * 100) / 100 };
}

// GET /api/recurring -> the standing charges the AI has spotted
app.get("/api/recurring", (req, res) => res.json(buildRecurring()));

// POST /api/tips -> the AI reads the totals and gives 3 tips
app.post("/api/tips", async (req, res) => {
  const summary = buildSummary();
  if (summary.totalSpent === 0) return res.status(400).json({ error: "Add some expenses first" });
  try {
    res.json(await ai.getTips(summary));
  } catch (err) {
    console.error(err.message);
    res.status(502).json({ error: "The AI service is not available right now. Try again." });
  }
});

// GET /api/eval -> the saved results of the last run (shown on eval.html)
app.get("/api/eval", (req, res) => {
  const file = path.join(__dirname, "data", "eval_results.json");
  if (!fs.existsSync(file)) return res.status(404).json({ error: "No results yet. Press \"Run evaluation\" above, or run npm run eval." });
  res.json(JSON.parse(fs.readFileSync(file, "utf8")));
});


// ---- Running the evaluation from the page ----------------------------------
// The evaluation makes one AI call per test expense with a pause in between, so it takes minutes.
// A request cannot stay open that long, so POST /api/eval/run starts it in the background and
// answers 202 Accepted straight away; the page then follows along with GET /api/eval/status.
const evalJob = { running: false, done: 0, total: 0, correct: 0, last: null, startedAt: null, finishedAt: null, error: null };

function evalProgress() {
  // once the run is over the clock stops, so the page can say how long it took
  const until = evalJob.finishedAt ?? Date.now();
  const elapsed = evalJob.startedAt ? until - evalJob.startedAt : 0;
  // guess the time left from how long the answers so far took
  const etaMs = evalJob.running && evalJob.done
    ? Math.round((elapsed / evalJob.done) * (evalJob.total - evalJob.done))
    : null;
  return { ...evalJob, elapsedMs: elapsed, etaMs };
}

app.post("/api/eval/run", (req, res) => {
  // one at a time: two runs at once would hit the model's rate limit and spoil both sets of numbers
  if (evalJob.running) return res.status(409).json({ error: "An evaluation is already running" });

  let testSetSize = 0;
  try {
    testSetSize = evaluator.readTestSet().length;
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: "Could not read data/test_set.csv" });
  }

  // how many of the test expenses to use: the whole set unless the page asks for a shorter run
  const limit = req.body?.limit ?? testSetSize;
  if (!Number.isInteger(limit) || limit < 1 || limit > testSetSize)
    return res.status(400).json({ error: `limit must be a whole number between 1 and ${testSetSize}` });

  const total = limit;

  Object.assign(evalJob, { running: true, done: 0, total, correct: 0, last: null, startedAt: Date.now(), finishedAt: null, error: null });

  // deliberately not awaited: the answer goes out now and the run carries on in the background
  evaluator.runEval({
    limit,
    onRow(row, done) {
      evalJob.done = done;
      if (row.predicted === row.truth) evalJob.correct += 1;
      evalJob.last = { id: row.id, description: row.description, truth: row.truth, predicted: row.predicted, ms: row.ms };
    },
  })
    .then(() => { evalJob.finishedAt = Date.now(); })
    .catch(err => { console.error("Evaluation failed:", err.message); evalJob.error = err.message; })
    .finally(() => { evalJob.running = false; });

  res.status(202).json(evalProgress());    // 202 Accepted: started, not finished
});

// GET /api/eval/status -> how far the run has got (the page asks every 2 seconds)
app.get("/api/eval/status", (req, res) => res.json(evalProgress()));

// anything else under /api -> 404 (same as the reference server)
app.use("/api", (req, res) => res.status(404).json({ error: "Resource not found" }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Eco Expense Tracker running on http://localhost:${PORT}`);
  if (!process.env.LLM_API_KEY) console.log("WARNING: LLM_API_KEY is empty in .env, adding expenses will return 502");
});
