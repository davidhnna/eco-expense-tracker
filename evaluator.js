// evaluator.js: runs the AI over the labelled test set and works out the metrics.
// Both eval.js (the `npm run eval` command) and server.js (the "Run evaluation" button) call
// runEval(), so the numbers on the Evaluation page are produced by exactly the same code.
//
// Metrics:
//   accuracy  = correct / total
//   precision = of the expenses the AI put in a category, how many really belong there   TP / (TP + FP)
//   recall    = of the expenses that really belong in a category, how many the AI found   TP / (TP + FN)
//   F1        = balance of precision and recall                                           2PR / (P + R)
//   confusion matrix = rows are the true category, columns are what the AI said
//   latency   = how long each AI call took (average and slowest)
const fs = require("fs");
const path = require("path");
const { classify, CATEGORIES } = require("./ai");

// the pause between AI calls, so the free tier's rate limit is not hit
const DELAY = Number(process.env.EVAL_DELAY_MS ?? 6500);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round = n => Math.round(n * 1000) / 1000;

const RESULTS_FILE = path.join(__dirname, "data", "eval_results.json");
const PREDICTIONS_FILE = path.join(__dirname, "data", "eval_predictions.csv");

// read data/test_set.csv into {id, description, amount, truth, truthRecurring} rows.
// Each row carries both hand-written labels: which category it belongs to, and whether it repeats.
function readTestSet() {
  const lines = fs.readFileSync(path.join(__dirname, "data", "test_set.csv"), "utf8").trim().split(/\r?\n/).slice(1);
  return lines.map(line => {
    const [id, description, amount, truth, isRecurring] = line.split(",");
    return {
      id: Number(id),
      description,
      amount: Number(amount),
      truth: truth.trim(),
      truthRecurring: isRecurring?.trim() === "1",
    };
  });
}

// Take an evenly spread sample of `limit` rows. The test set is grouped by category, so the first
// 20 rows would be nothing but groceries and dining; stepping through the whole file keeps every
// category represented. A full run (limit >= the test set size) returns every row untouched.
function pickRows(rows, limit) {
  if (!limit || limit >= rows.length) return rows;
  const step = rows.length / limit;
  return Array.from({ length: limit }, (_, i) => rows[Math.floor(i * step)]);
}

// confusion matrix, per-category precision/recall/F1, and the overall numbers
function score(rows, testSetSize) {
  // matrix[true][predicted]
  const matrix = {};
  for (const t of CATEGORIES) { matrix[t] = {}; for (const p of CATEGORIES) matrix[t][p] = 0; }
  for (const r of rows) matrix[r.truth][r.predicted]++;

  const perCategory = CATEGORIES.map(cat => {
    const tp = matrix[cat][cat];
    const fp = CATEGORIES.reduce((sum, t) => sum + (t !== cat ? matrix[t][cat] : 0), 0);
    const fn = CATEGORIES.reduce((sum, p) => sum + (p !== cat ? matrix[cat][p] : 0), 0);
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    return { category: cat, count: tp + fn, precision: round(precision), recall: round(recall), f1: round(f1) };
  });

  // The second job the AI does on the same call: is this charge recurring? That is a yes/no
  // question, so it gets its own precision, recall and F1 counted on the "yes" answers.
  // Only 11 of the 50 test expenses are recurring, so accuracy on its own would look good just by
  // answering "no" every time; precision and recall are what actually show whether it works.
  const rTP = rows.filter(r => r.truthRecurring && r.predictedRecurring).length;
  const rFP = rows.filter(r => !r.truthRecurring && r.predictedRecurring).length;
  const rFN = rows.filter(r => r.truthRecurring && !r.predictedRecurring).length;
  const rTN = rows.filter(r => !r.truthRecurring && !r.predictedRecurring).length;
  const rPrecision = rTP + rFP ? rTP / (rTP + rFP) : 0;
  const rRecall = rTP + rFN ? rTP / (rTP + rFN) : 0;
  const recurring = {
    truePositives: rTP, falsePositives: rFP, falseNegatives: rFN, trueNegatives: rTN,
    actualRecurring: rTP + rFN,
    accuracy: round((rTP + rTN) / rows.length),
    precision: round(rPrecision),
    recall: round(rRecall),
    f1: round(rPrecision + rRecall ? (2 * rPrecision * rRecall) / (rPrecision + rRecall) : 0),
    // the charges it invented and the ones it let through, by name, for the report
    wronglyFlagged: rows.filter(r => !r.truthRecurring && r.predictedRecurring).map(r => r.description),
    missed: rows.filter(r => r.truthRecurring && !r.predictedRecurring).map(r => r.description),
  };

  const correct = rows.filter(r => r.predicted === r.truth).length;
  const times = rows.map(r => r.ms).filter(ms => ms !== null);
  return {
    recurring,
    model: process.env.LLM_MODEL,
    date: new Date().toISOString(),
    total: rows.length,
    testSetSize,
    sampled: rows.length < testSetSize,     // true = a short run, not the full test set
    correct,
    accuracy: round(correct / rows.length),
    avg_latency_ms: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
    max_latency_ms: times.length ? Math.max(...times) : null,
    cost_per_100_requests: "$0 (Gemini free tier)",
    perCategory,
    matrix,
    mistakes: rows.filter(r => r.predicted !== r.truth).map(r => ({ id: r.id, description: r.description, truth: r.truth, predicted: r.predicted })),
  };
}

// save: JSON for the Evaluation page, CSV of every prediction for the report
function save(results, rows) {
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2));
  fs.writeFileSync(PREDICTIONS_FILE,
    "id,description,amount,true_category,predicted_category,true_recurring,predicted_recurring,ms\n" +
    rows.map(r => [r.id, r.description, r.amount, r.truth, r.predicted,
      r.truthRecurring ? 1 : 0, r.predictedRecurring ? 1 : 0, r.ms].join(",")).join("\n") + "\n");
}

// Ask the AI about each test expense, then score and save.
// limit: how many of the test expenses to use (leave it out for the whole test set).
// onRow(row, done, total) is called after each answer, so the caller can show progress.
async function runEval({ onRow, limit } = {}) {
  const all = readTestSet();
  const rows = pickRows(all, limit);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      // one call answers both questions, so 50 calls evaluate both features
      const { category, recurring, ms } = await classify(row.description, row.amount);
      row.predicted = category;
      row.predictedRecurring = recurring;
      row.ms = ms;
    } catch (err) {
      row.predicted = "other";          // a failed call counts as a wrong answer
      row.predictedRecurring = false;
      row.ms = null;
      row.error = err.message;
    }
    if (onRow) onRow(row, i + 1, rows.length);
    if (i < rows.length - 1) await sleep(DELAY);   // no need to wait after the last one
  }

  const results = score(rows, all.length);
  save(results, rows);
  return { results, rows };
}

module.exports = { runEval, readTestSet, pickRows, RESULTS_FILE, PREDICTIONS_FILE, DELAY, CATEGORIES };
