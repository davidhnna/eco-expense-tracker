// repository.js: the DATA LAYER. This is the only file that reads or writes the saved data.
// The "database" is two JSON files (data/expenses.json and data/budgets.json), which the spec allows.
// server.js never touches the files directly; it only calls these functions.
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "data", "expenses.json");
const BUDGETS_FILE = path.join(__dirname, "data", "budgets.json");

function load() {
  if (!fs.existsSync(FILE)) return [];
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function save(expenses) {
  fs.writeFileSync(FILE, JSON.stringify(expenses, null, 2));
}

function getAll() {
  return load();
}

function add(expense) {
  const expenses = load();
  const id = expenses.length ? Math.max(...expenses.map(e => e.id)) + 1 : 1;
  const saved = { id, ...expense };
  expenses.push(saved);
  save(expenses);
  return saved;
}

function remove(id) {
  const expenses = load();
  const remaining = expenses.filter(e => e.id !== id);
  if (remaining.length === expenses.length) return false;   // nothing had that id
  save(remaining);
  return true;
}

// ---- budgets: one monthly limit per category -------------------------------
// Kept in their own file so a budget survives deleting every expense.

function getBudgets() {
  if (!fs.existsSync(BUDGETS_FILE)) return {};
  return JSON.parse(fs.readFileSync(BUDGETS_FILE, "utf8"));
}

// amount null removes the budget for that category
function setBudget(category, amount) {
  const budgets = getBudgets();
  if (amount === null) delete budgets[category];
  else budgets[category] = amount;
  fs.writeFileSync(BUDGETS_FILE, JSON.stringify(budgets, null, 2));
  return budgets;
}

module.exports = { getAll, add, remove, getBudgets, setBudget };
