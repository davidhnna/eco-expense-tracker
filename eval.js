// eval.js: the command-line way to run the evaluation.
// Run:  npm run eval          the whole test set, ~6 minutes on the Gemini free tier
//       npm run eval -- 20    a shorter run over 20 of the test expenses, for a quick check
//
// The same evaluation also runs from the "Run evaluation" button on the Evaluation page.
// Both go through evaluator.js, so the metrics are worked out by the same code either way.
require("dotenv").config();
const { runEval } = require("./evaluator");

async function main() {
  // an optional row count after the command, e.g. npm run eval -- 20
  const limit = process.argv[2] ? Number(process.argv[2]) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    console.error("The row count must be a whole number, e.g. npm run eval -- 20");
    process.exit(1);
  }
  console.log(`Testing the AI on the labelled test set with ${process.env.LLM_MODEL}...\n`);

  const { results } = await runEval({
    limit,
    onRow(row, done, total) {
      const mark = row.predicted === row.truth ? "OK  " : "MISS";
      if (row.error) console.log("  error:", row.error);
      console.log(`${String(done).padStart(2)}/${total} ${mark} ${row.description} -> ${row.predicted} (true: ${row.truth})`);
    },
  });

  if (results.sampled) console.log(`\nNOTE: a short run over ${results.total} of the ${results.testSetSize} test expenses.`);
  console.log(`\nAccuracy: ${results.correct}/${results.total} = ${(results.accuracy * 100).toFixed(1)}%   Average latency: ${results.avg_latency_ms} ms`);
  console.table(results.perCategory);
  console.log("Saved data/eval_results.json and data/eval_predictions.csv. Open http://localhost:3000/eval.html");
}

main().catch(err => {
  console.error("Evaluation failed:", err.message);
  process.exit(1);
});
