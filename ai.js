// ai.js: everything that talks to the AI model. Based on the Lecture 10 reference file 02-agent/model.js:
// same idea of ONE endpoint for any OpenAI-compatible model, set by 3 environment variables
// (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL). The key stays on the server, never in the browser.
//
// What we changed from the reference: no agent tools; instead two jobs for our app:
//   1. classify(description, amount) -> one of our 6 categories
//   2. getTips(summary)              -> 3 short tips on what the user should work on

const CATEGORIES = ["groceries", "dining", "transport", "shopping", "bills", "other"];

// one call to the model; returns the text answer and how long it took (ms)
async function askModel(messages, maxTokens) {
  const start = Date.now();
  const res = await fetch(process.env.LLM_BASE_URL.replace(/\/$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.LLM_API_KEY },
    // max_tokens is high because Gemini "thinks" before answering and that counts toward the limit
    body: JSON.stringify({ model: process.env.LLM_MODEL, messages, temperature: 0, max_tokens: maxTokens }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error("AI HTTP " + res.status + ": " + (await res.text()).slice(0, 200));
  const data = await res.json();
  return { text: data.choices?.[0]?.message?.content ?? "", ms: Date.now() - start };
}

// 1. CATEGORY: the model must answer with exactly one word from our list.
async function classify(description, amount) {
  const messages = [
    {
      role: "system",
      content:
        "You read a personal expense (Canada, amounts in CAD) and answer two questions about it.\n\n" +
        "1. category - exactly one of:\n" +
        "groceries = food from a grocery store to cook at home\n" +
        "dining = restaurants, coffee, fast food, food delivery apps (Uber Eats is dining)\n" +
        "transport = gas for a car, transit (PRESTO, TTC, GO), Uber/Lyft rides, taxis, flights\n" +
        "shopping = clothes, electronics, household items, online orders\n" +
        "bills = phone, internet, electricity, heating, rent, subscriptions like Netflix\n" +
        "other = anything else\n\n" +
        "2. recurring - true if this charge repeats automatically on a fixed schedule at least once a\n" +
        "year without the person deciding to buy it again (rent, hydro, internet, phone plan, Netflix,\n" +
        "Spotify, a monthly bank fee, a yearly membership, tuition installments). False for one-off\n" +
        "purchases, even frequent ones: weekly groceries, a coffee, a taxi ride, a renewal that comes\n" +
        "round less often than once a year.\n\n" +
        'Reply with ONLY JSON, nothing else: {"category":"...","recurring":true|false}',
    },
    { role: "user", content: `${description} ($${amount})` },
  ];
  const { text, ms } = await askModel(messages, 1024);

  // The model is asked for JSON, but never trust it: fall back to reading the words out of the text,
  // and if even that fails the expense becomes "other" and not recurring rather than breaking the app.
  let category = null, recurring = null;
  const json = text.match(/\{[\s\S]*\}/);          // ignore anything wrapped around the JSON
  if (json) {
    try {
      const parsed = JSON.parse(json[0]);
      if (CATEGORIES.includes(parsed.category)) category = parsed.category;
      if (typeof parsed.recurring === "boolean") recurring = parsed.recurring;
    } catch { /* fall through to the text search below */ }
  }
  if (category === null) category = CATEGORIES.find(c => text.toLowerCase().includes(c)) ?? "other";
  if (recurring === null) recurring = /\brecurring\b[^a-z]*true|"recurring"\s*:\s*true/i.test(text);

  return { category, recurring, ms };
}

// 2. TIPS: send ONLY the totals (no personal descriptions), ask for 3 tips that use those numbers.
async function getTips(summary) {
  const lines = Object.entries(summary.byCategory)
    .map(([cat, v]) => `${cat}: $${v.spent.toFixed(2)} across ${v.count} expense(s)`)
    .join("\n");
  const messages = [
    {
      role: "system",
      content:
        "You are a friendly money coach. Looking at where this person's money goes, give exactly 3 short " +
        "tips (max 25 words each) on what they should work on, one per line, no numbering. Put the biggest " +
        "problem first. Each tip names one category, its dollar amount, and one thing to do about it. " +
        "Treat rent, bills and groceries as needs; dining, shopping and subscriptions as choices. " +
        "Base the tips only on the numbers given; do not invent other numbers.",
    },
    { role: "user", content: `Total spent: $${summary.totalSpent.toFixed(2)}\n${lines}` },
  ];
  const { text, ms } = await askModel(messages, 2048);
  const tips = text.split("\n").map(t => t.replace(/^[\s\-*•\d.)]+/, "").trim()).filter(Boolean).slice(0, 3);
  return { tips, ms };
}

module.exports = { classify, getTips, CATEGORIES };
