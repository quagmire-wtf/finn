import {
  getDb,
  getSetting,
  withTransaction,
  type Category,
  type Recurring,
} from "./db";
import { monthKey, todayIso } from "./format";
import { monthDateBounds, shiftMonth } from "./period";
import { occurrencesInMonth } from "./recurring-calendar";
import {
  findLatestMatchingTx,
  findMatchingRecurring,
  inferNextDate,
  type ActiveRecurringRule,
} from "./recurrings";
import { LEAF_TX_SQL } from "./tx-splits";
import {
  DEFAULT_SCENARIO,
  PROJECTION_SAVED_SCENARIO_MAX,
  round2,
  sanitizeScenario,
  sanitizeScenarioName,
  type ActualMonthRecord,
  type NamedProjectionScenario,
  type ProjectionBalances,
  type ProjectionCategoryMeta,
  type ProjectionModel,
  type ProjectionPayload,
  type ProjectionScenario,
  type ScheduledRecurringItem,
} from "./projections-model";

const SCENARIO_SETTING_KEY = "projections_scenario_v1";

export type SavedProjectionPrefs = {
  model: ProjectionModel;
  smoothOutliers: boolean;
  persisted: boolean;
  activeSavedId: number | null;
};

function parseModel(raw: unknown): ProjectionModel {
  return raw === "rolling" || raw === "seasonal" || raw === "budget" ? raw : "hybrid";
}

function readScenarioFromTables(): {
  scenario: ProjectionScenario;
  prefs: SavedProjectionPrefs;
} | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT income_pct, income_delta_monthly, variable_expense_pct,
              investment_annual_return_pct, model, smooth_outliers,
              active_saved_id
       FROM projection_scenario
       WHERE id = 1`,
    )
    .get() as
    | {
        income_pct: number;
        income_delta_monthly: number;
        variable_expense_pct: number;
        investment_annual_return_pct: number;
        model: string;
        smooth_outliers: number;
        active_saved_id: number | null;
      }
    | undefined;
  if (!row) return null;

  const oneOffs = db
    .prepare(
      `SELECT id, label, month, kind, amount
       FROM projection_one_offs
       ORDER BY month ASC, sort ASC, id ASC`,
    )
    .all() as {
    id: string;
    label: string;
    month: string;
    kind: string;
    amount: number;
  }[];

  return {
    scenario: sanitizeScenario({
      incomePct: row.income_pct,
      incomeDeltaMonthly: row.income_delta_monthly,
      variableExpensePct: row.variable_expense_pct,
      investmentAnnualReturnPct: row.investment_annual_return_pct,
      oneOffs,
    }),
    prefs: {
      model: parseModel(row.model),
      smoothOutliers: Number(row.smooth_outliers) === 1,
      persisted: true,
      activeSavedId:
        row.active_saved_id != null && Number(row.active_saved_id) > 0
          ? Number(row.active_saved_id)
          : null,
    },
  };
}

function writeScenarioToTables(
  scenario: ProjectionScenario,
  prefs: {
    model: ProjectionModel;
    smoothOutliers: boolean;
    activeSavedId: number | null;
  },
) {
  const db = getDb();
  withTransaction(() => {
    db.prepare(
      `INSERT INTO projection_scenario (
         id, income_pct, income_delta_monthly, variable_expense_pct,
         investment_annual_return_pct, model, smooth_outliers, active_saved_id,
         updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         income_pct = excluded.income_pct,
         income_delta_monthly = excluded.income_delta_monthly,
         variable_expense_pct = excluded.variable_expense_pct,
         investment_annual_return_pct = excluded.investment_annual_return_pct,
         model = excluded.model,
         smooth_outliers = excluded.smooth_outliers,
         active_saved_id = excluded.active_saved_id,
         updated_at = excluded.updated_at`,
    ).run(
      scenario.incomePct,
      scenario.incomeDeltaMonthly,
      scenario.variableExpensePct,
      scenario.investmentAnnualReturnPct,
      prefs.model,
      prefs.smoothOutliers ? 1 : 0,
      prefs.activeSavedId,
      Date.now(),
    );

    db.prepare("DELETE FROM projection_one_offs").run();
    const insert = db.prepare(
      `INSERT INTO projection_one_offs (id, label, month, kind, amount, sort)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    scenario.oneOffs.forEach((ev, idx) => {
      insert.run(ev.id, ev.label, ev.month, ev.kind, ev.amount, idx);
    });
    db.prepare("DELETE FROM settings WHERE key = ?").run(SCENARIO_SETTING_KEY);
  });
}

function migrateLegacyScenarioSetting() {
  if (readScenarioFromTables()) {
    getDb().prepare("DELETE FROM settings WHERE key = ?").run(SCENARIO_SETTING_KEY);
    return;
  }
  const raw = getSetting(SCENARIO_SETTING_KEY, "");
  if (!raw) return;
  try {
    writeScenarioToTables(sanitizeScenario(JSON.parse(raw)), {
      model: "hybrid",
      smoothOutliers: false,
      activeSavedId: null,
    });
  } catch {
    getDb().prepare("DELETE FROM settings WHERE key = ?").run(SCENARIO_SETTING_KEY);
  }
}

export function loadSavedProjectionState(): {
  scenario: ProjectionScenario;
  prefs: SavedProjectionPrefs;
} {
  migrateLegacyScenarioSetting();
  const stored = readScenarioFromTables();
  if (stored) return stored;
  return {
    scenario: { ...DEFAULT_SCENARIO, oneOffs: [] },
    prefs: {
      model: "hybrid",
      smoothOutliers: false,
      persisted: false,
      activeSavedId: null,
    },
  };
}

export function loadSavedProjectionScenario(): ProjectionScenario {
  return loadSavedProjectionState().scenario;
}

export function saveProjectionState(raw: unknown): {
  scenario: ProjectionScenario;
  prefs: SavedProjectionPrefs;
} {
  const body =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const current = loadSavedProjectionState();
  const scenario = sanitizeScenario(body.scenario ?? body);
  const prefs = {
    model: body.model !== undefined ? parseModel(body.model) : current.prefs.model,
    smoothOutliers:
      body.smoothOutliers !== undefined
        ? body.smoothOutliers === true ||
          body.smoothOutliers === 1 ||
          body.smoothOutliers === "1"
        : current.prefs.smoothOutliers,
    activeSavedId:
      body.activeSavedId !== undefined
        ? parseSavedId(body.activeSavedId)
        : current.prefs.activeSavedId,
  };
  if (
    prefs.activeSavedId != null &&
    !namedScenarioExists(prefs.activeSavedId)
  ) {
    prefs.activeSavedId = null;
  }
  writeScenarioToTables(scenario, prefs);
  return {
    scenario,
    prefs: { ...prefs, persisted: true },
  };
}

function parseSavedId(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function namedScenarioExists(id: number): boolean {
  return !!getDb()
    .prepare("SELECT id FROM projection_saved_scenarios WHERE id = ?")
    .get(id);
}

function loadNamedOneOffs(scenarioId: number) {
  return getDb()
    .prepare(
      `SELECT id, label, month, kind, amount
       FROM projection_saved_one_offs
       WHERE scenario_id = ?
       ORDER BY month ASC, sort ASC, id ASC`,
    )
    .all(scenarioId) as {
    id: string;
    label: string;
    month: string;
    kind: string;
    amount: number;
  }[];
}

function rowToNamedScenario(row: {
  id: number;
  name: string;
  updated_at: number;
  income_pct: number;
  income_delta_monthly: number;
  variable_expense_pct: number;
  investment_annual_return_pct: number;
}): NamedProjectionScenario {
  return {
    id: row.id,
    name: row.name,
    updatedAt: row.updated_at,
    scenario: sanitizeScenario({
      incomePct: row.income_pct,
      incomeDeltaMonthly: row.income_delta_monthly,
      variableExpensePct: row.variable_expense_pct,
      investmentAnnualReturnPct: row.investment_annual_return_pct,
      oneOffs: loadNamedOneOffs(row.id).map((ev) => ({
        ...ev,
        id: ev.id.replace(/^s\d+_/, "") || ev.id,
      })),
    }),
  };
}

export function listNamedProjectionScenarios(): NamedProjectionScenario[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, updated_at, income_pct, income_delta_monthly,
              variable_expense_pct, investment_annual_return_pct
       FROM projection_saved_scenarios
       ORDER BY lower(name) ASC, id ASC`,
    )
    .all() as {
    id: number;
    name: string;
    updated_at: number;
    income_pct: number;
    income_delta_monthly: number;
    variable_expense_pct: number;
    investment_annual_return_pct: number;
  }[];
  return rows.map(rowToNamedScenario);
}

function replaceNamedOneOffs(scenarioId: number, scenario: ProjectionScenario) {
  const db = getDb();
  db.prepare("DELETE FROM projection_saved_one_offs WHERE scenario_id = ?").run(
    scenarioId,
  );
  const insert = db.prepare(
    `INSERT INTO projection_saved_one_offs
       (id, scenario_id, label, month, kind, amount, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  scenario.oneOffs.forEach((ev, idx) => {
    const base = ev.id.replace(/^s\d+_/, "") || `ev_${idx}_${ev.month}`;
    insert.run(
      `s${scenarioId}_${base}`.slice(0, 64),
      scenarioId,
      ev.label,
      ev.month,
      ev.kind,
      ev.amount,
      idx,
    );
  });
}

export function createNamedProjectionScenario(
  rawName: unknown,
  rawScenario: unknown,
): NamedProjectionScenario {
  const name = sanitizeScenarioName(rawName);
  if (!name) throw new Error("Enter a name.");
  const count = (
    getDb()
      .prepare("SELECT COUNT(*) AS n FROM projection_saved_scenarios")
      .get() as { n: number }
  ).n;
  if (count >= PROJECTION_SAVED_SCENARIO_MAX) {
    throw new Error(`You can save up to ${PROJECTION_SAVED_SCENARIO_MAX} what-ifs.`);
  }
  const scenario = sanitizeScenario(rawScenario);
  const now = Date.now();
  const db = getDb();
  try {
    const created = withTransaction(() => {
      const result = db
        .prepare(
          `INSERT INTO projection_saved_scenarios (
             name, income_pct, income_delta_monthly, variable_expense_pct,
             investment_annual_return_pct, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          name,
          scenario.incomePct,
          scenario.incomeDeltaMonthly,
          scenario.variableExpensePct,
          scenario.investmentAnnualReturnPct,
          now,
          now,
        );
      const id = Number(result.lastInsertRowid);
      replaceNamedOneOffs(id, scenario);
      return id;
    });
    const row = listNamedProjectionScenarios().find((s) => s.id === created);
    if (!row) throw new Error("Could not save.");
    return row;
  } catch (e) {
    const msg = String((e as Error).message || e);
    if (/unique/i.test(msg)) throw new Error("That name already exists.");
    throw e instanceof Error ? e : new Error(msg);
  }
}

export function updateNamedProjectionScenario(
  id: number,
  opts: { name?: unknown; scenario?: unknown },
): NamedProjectionScenario {
  if (!namedScenarioExists(id)) throw new Error("Not found.");
  const current = listNamedProjectionScenarios().find((s) => s.id === id);
  if (!current) throw new Error("Not found.");
  const name =
    opts.name !== undefined ? sanitizeScenarioName(opts.name) : current.name;
  if (!name) throw new Error("Enter a name.");
  const scenario =
    opts.scenario !== undefined ? sanitizeScenario(opts.scenario) : current.scenario;
  const db = getDb();
  try {
    withTransaction(() => {
      db.prepare(
        `UPDATE projection_saved_scenarios SET
           name = ?,
           income_pct = ?,
           income_delta_monthly = ?,
           variable_expense_pct = ?,
           investment_annual_return_pct = ?,
           updated_at = ?
         WHERE id = ?`,
      ).run(
        name,
        scenario.incomePct,
        scenario.incomeDeltaMonthly,
        scenario.variableExpensePct,
        scenario.investmentAnnualReturnPct,
        Date.now(),
        id,
      );
      if (opts.scenario !== undefined) replaceNamedOneOffs(id, scenario);
    });
  } catch (e) {
    const msg = String((e as Error).message || e);
    if (/unique/i.test(msg)) throw new Error("That name already exists.");
    throw e instanceof Error ? e : new Error(msg);
  }
  const row = listNamedProjectionScenarios().find((s) => s.id === id);
  if (!row) throw new Error("Not found.");
  return row;
}

export function deleteNamedProjectionScenario(id: number): void {
  if (!namedScenarioExists(id)) throw new Error("Not found.");
  const db = getDb();
  withTransaction(() => {
    db.prepare("DELETE FROM projection_saved_one_offs WHERE scenario_id = ?").run(id);
    db.prepare("DELETE FROM projection_saved_scenarios WHERE id = ?").run(id);
    db.prepare(
      "UPDATE projection_scenario SET active_saved_id = NULL WHERE active_saved_id = ?",
    ).run(id);
  });
}

export function saveProjectionScenario(raw: unknown): ProjectionScenario {
  return saveProjectionState({ scenario: raw }).scenario;
}

type CategoryWithBudget = Category & { monthly_budget: number };

type RecurringWithCat = Recurring & {
  category_kind: string | null;
  category_excluded: number | null;
};

type TxRow = {
  date: string;
  title: string;
  amount: number;
  account: string;
  category_id: number | null;
  category_kind: string | null;
  category_excluded: number | null;
};

export function loadProjectionPayload(
  opts: { includeExcluded?: boolean; now?: Date } = {},
): ProjectionPayload {
  const db = getDb();
  const now = opts.now ?? new Date();
  const includeExcluded = opts.includeExcluded === true;
  const currentMonth = monthKey(now);
  const generatedAt = todayIso(now);

  // Rolling 12 completed calendar months -> project 12 months starting this month.
  const trailingMonths: string[] = [];
  for (let delta = -12; delta <= -1; delta += 1) {
    trailingMonths.push(shiftMonth(currentMonth, delta));
  }
  const projectedMonths: string[] = [];
  for (let delta = 0; delta <= 11; delta += 1) {
    projectedMonths.push(shiftMonth(currentMonth, delta));
  }

  const trailingFrom = monthDateBounds(trailingMonths[0]!).from;

  // Determine how many trailing completed months are actually covered by ledger history.
  const earliestRow = db
    .prepare(
      `SELECT MIN(substr(t.date, 1, 7)) AS first_month
       FROM ledger.transactions t
       WHERE ${LEAF_TX_SQL}`,
    )
    .get() as { first_month: string | null } | undefined;
  const firstMonth = earliestRow?.first_month || null;
  let historyMonths = 0;
  if (firstMonth && firstMonth < currentMonth) {
    historyMonths = trailingMonths.filter((m) => m >= firstMonth).length;
  }

  // Load categories (income & expense) + ongoing budgets.
  const catRows = db
    .prepare(
      `SELECT c.*, COALESCE(b.amount, 0) AS monthly_budget
       FROM categories c
       LEFT JOIN budgets b ON b.category_id = c.id
       WHERE c.kind IN ('expense', 'income')
       ORDER BY c.sort, c.name`,
    )
    .all() as CategoryWithBudget[];

  const visibleCats = catRows.filter(
    (c) => c.kind === "income" || includeExcluded || !c.excluded,
  );
  const visibleCatIds = new Set(visibleCats.map((c) => c.id));

  // Load active recurring rules (skip transfer recurrings and hidden excluded expense recurrings).
  const recRows = db
    .prepare(
      `SELECT r.*, c.kind AS category_kind, COALESCE(c.excluded, 0) AS category_excluded
       FROM recurrings r
       LEFT JOIN categories c ON c.id = r.category_id
       WHERE COALESCE(r.archived, 0) = 0
         AND trim(r.name) != ''`,
    )
    .all() as RecurringWithCat[];

  const eligibleRecurrings = recRows.filter((r) => {
    if (r.category_kind === "transfer") return false;
    if (r.category_kind === "expense" && r.category_excluded && !includeExcluded) {
      return false;
    }
    return true;
  });

  const matchRules: ActiveRecurringRule[] = eligibleRecurrings.map((r) => ({
    id: r.id,
    name: r.name,
    match_min: r.match_min,
    match_max: r.match_max,
    amount: r.amount,
    account: r.account,
  }));

  // Schedule active recurrings onto each of the 12 projected months, starting now.
  const scheduledRecurrings: Record<string, ScheduledRecurringItem[]> = {};
  for (const m of projectedMonths) scheduledRecurrings[m] = [];

  for (const r of eligibleRecurrings) {
    const matchOpts = {
      name: r.name,
      match_min: r.match_min,
      match_max: r.match_max,
      amount: r.amount,
      account: r.account,
      frequency: r.frequency,
    };
    const last = findLatestMatchingTx(matchOpts);
    const anchor = r.next_date || inferNextDate(matchOpts);
    if (!anchor) continue;

    const kind: "income" | "expense" = last
      ? last.signed_amount > 0
        ? "income"
        : "expense"
      : r.category_kind === "income"
        ? "income"
        : "expense";
    const expectedEach = round2(last?.amount ?? Math.abs(Number(r.amount) || 0));
    if (!(expectedEach > 0)) continue;

    const catId =
      r.category_id != null && visibleCatIds.has(r.category_id) ? r.category_id : null;

    for (const m of projectedMonths) {
      const occs = occurrencesInMonth(anchor, r.frequency, m);
      if (!occs.length) continue;
      scheduledRecurrings[m]!.push({
        recurringId: r.id,
        name: r.name,
        icon: r.icon || "🔁",
        categoryId: catId,
        kind,
        amount: round2(expectedEach * occs.length),
        count: occs.length,
      });
    }
  }

  // Load trailing 12 completed months of active leaf transactions.
  const txRows = db
    .prepare(
      `SELECT t.date, t.title, t.amount, t.account, t.category_id,
              c.kind AS category_kind, COALESCE(c.excluded, 0) AS category_excluded
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ? AND t.date <= ?
         AND ${LEAF_TX_SQL}`,
    )
    .all(trailingFrom, generatedAt) as TxRow[];

  // Initialize monthly accumulators.
  const monthIndex = new Map<string, number>();
  trailingMonths.forEach((m, idx) => monthIndex.set(m, idx));

  const actuals: ActualMonthRecord[] = trailingMonths.map((month) => ({
    month,
    income: 0,
    expenses: 0,
    recurringIncome: 0,
    variableIncome: 0,
    recurringExpenses: 0,
    variableExpenses: 0,
    uncategorizedIn: 0,
    uncategorizedOut: 0,
    uncategorizedVarIn: 0,
    uncategorizedVarOut: 0,
    net: 0,
    byCategory: {},
  }));

  const catMonthlyTotal = new Map<number, number[]>();
  const catMonthlyRecurring = new Map<number, number[]>();
  const catMonthlyVariable = new Map<number, number[]>();
  for (const c of visibleCats) {
    catMonthlyTotal.set(c.id, new Array(trailingMonths.length).fill(0));
    catMonthlyRecurring.set(c.id, new Array(trailingMonths.length).fill(0));
    catMonthlyVariable.set(c.id, new Array(trailingMonths.length).fill(0));
  }

  let uncatCount = 0;
  let uncatInTotal = 0;
  let uncatOutTotal = 0;
  let currentMonthIncome = 0;
  let currentMonthExpenses = 0;

  for (const tx of txRows) {
    const mKey = tx.date.slice(0, 7);
    const idx = monthIndex.get(mKey);
    const isCurrentMonth = mKey === currentMonth;
    if (idx == null && !isCurrentMonth) continue;

    // Transfers never count toward cash flow.
    if (tx.category_kind === "transfer") continue;
    // Excluded expense categories are omitted unless toggled on.
    if (tx.category_kind === "expense" && tx.category_excluded && !includeExcluded) {
      continue;
    }

    const amt = Number(tx.amount) || 0;
    if (Math.abs(amt) < 0.0005) continue;

    if (isCurrentMonth) {
      if (tx.category_id == null || visibleCatIds.has(tx.category_id)) {
        if (amt > 0) currentMonthIncome += amt;
        else currentMonthExpenses += -amt;
      }
      continue;
    }

    const bucket = actuals[idx!]!;
    const matchedRec = findMatchingRecurring(tx.title, amt, matchRules, tx.account || "");
    const isRec = matchedRec != null;

    if (tx.category_id == null) {
      uncatCount += 1;
      if (amt > 0) {
        bucket.income += amt;
        bucket.uncategorizedIn += amt;
        uncatInTotal += amt;
        if (isRec) {
          bucket.recurringIncome += amt;
        } else {
          bucket.variableIncome += amt;
          bucket.uncategorizedVarIn += amt;
        }
      } else {
        const out = -amt;
        bucket.expenses += out;
        bucket.uncategorizedOut += out;
        uncatOutTotal += out;
        if (isRec) {
          bucket.recurringExpenses += out;
        } else {
          bucket.variableExpenses += out;
          bucket.uncategorizedVarOut += out;
        }
      }
      continue;
    }

    if (!visibleCatIds.has(tx.category_id)) continue;
    const catKey = String(tx.category_id);
    const catEntry = bucket.byCategory[catKey] || { total: 0, recurring: 0, variable: 0 };

    if (tx.category_kind === "income") {
      bucket.income += amt;
      catEntry.total += amt;
      catMonthlyTotal.get(tx.category_id)![idx!] += amt;
      if (isRec) {
        bucket.recurringIncome += amt;
        catEntry.recurring += amt;
        catMonthlyRecurring.get(tx.category_id)![idx!] += amt;
      } else {
        bucket.variableIncome += amt;
        catEntry.variable += amt;
        catMonthlyVariable.get(tx.category_id)![idx!] += amt;
      }
    } else {
      // Expense: purchases are negative, refunds are positive; signed -amt nets refunds.
      const out = -amt;
      bucket.expenses += out;
      catEntry.total += out;
      catMonthlyTotal.get(tx.category_id)![idx!] += out;
      if (isRec) {
        bucket.recurringExpenses += out;
        catEntry.recurring += out;
        catMonthlyRecurring.get(tx.category_id)![idx!] += out;
      } else {
        bucket.variableExpenses += out;
        catEntry.variable += out;
        catMonthlyVariable.get(tx.category_id)![idx!] += out;
      }
    }

    bucket.byCategory[catKey] = catEntry;
  }

  for (const a of actuals) {
    a.income = round2(a.income);
    a.expenses = round2(a.expenses);
    a.recurringIncome = round2(a.recurringIncome);
    a.variableIncome = round2(a.variableIncome);
    a.recurringExpenses = round2(a.recurringExpenses);
    a.variableExpenses = round2(a.variableExpenses);
    a.uncategorizedIn = round2(a.uncategorizedIn);
    a.uncategorizedOut = round2(a.uncategorizedOut);
    a.uncategorizedVarIn = round2(a.uncategorizedVarIn);
    a.uncategorizedVarOut = round2(a.uncategorizedVarOut);
    a.net = round2(a.income - a.expenses);
    for (const k of Object.keys(a.byCategory)) {
      const e = a.byCategory[k]!;
      e.total = round2(e.total);
      e.recurring = round2(e.recurring);
      e.variable = round2(e.variable);
    }
  }

  const categories: ProjectionCategoryMeta[] = visibleCats.map((c) => {
    const totals = (catMonthlyTotal.get(c.id) || []).map(round2);
    const recs = (catMonthlyRecurring.get(c.id) || []).map(round2);
    const vars = (catMonthlyVariable.get(c.id) || []).map(round2);
    return {
      id: c.id,
      name: c.name,
      icon: c.icon,
      kind: c.kind === "income" ? "income" : "expense",
      color: c.color,
      excluded: !!c.excluded,
      monthlyBudget:
        c.kind === "expense" && !c.excluded ? round2(Number(c.monthly_budget || 0)) : 0,
      trailingTotal: round2(totals.reduce((s, n) => s + n, 0)),
      trailingRecurringTotal: round2(recs.reduce((s, n) => s + n, 0)),
      trailingVariableTotal: round2(vars.reduce((s, n) => s + n, 0)),
      monthlyTotals: totals,
      monthlyVariableTotals: vars,
    };
  });

  // Current starting balances grouped by account_type.
  const acctRows = db
    .prepare(
      `SELECT balance, account_type FROM accounts
       WHERE balance IS NOT NULL AND COALESCE(archived, 0) = 0`,
    )
    .all() as { balance: number; account_type: string }[];

  let liquidCash = 0;
  let investments = 0;
  let other = 0;
  for (const a of acctRows) {
    const bal = Number(a.balance) || 0;
    const t = String(a.account_type || "other");
    if (t === "depository" || t === "credit_card") {
      liquidCash += bal;
    } else if (t === "investment") {
      investments += bal;
    } else {
      other += bal;
    }
  }

  const balances: ProjectionBalances = {
    hasBalances: acctRows.length > 0,
    netWorth: round2(liquidCash + investments + other),
    liquidCash: round2(liquidCash),
    investments: round2(investments),
    other: round2(other),
    accountCount: acctRows.length,
  };

  const saved = loadSavedProjectionState();

  return {
    generatedAt,
    currentMonth,
    includeExcluded,
    trailingMonths,
    historyMonths,
    projectedMonths,
    currentMonthActualNet: round2(currentMonthIncome - currentMonthExpenses),
    actuals,
    scheduledRecurrings,
    categories,
    uncategorized: {
      trailingCount: uncatCount,
      trailingNet: round2(uncatInTotal - uncatOutTotal),
      trailingIn: round2(uncatInTotal),
      trailingOut: round2(uncatOutTotal),
    },
    balances,
    savedScenario: saved.scenario,
    savedPrefs: saved.prefs,
    savedScenarios: listNamedProjectionScenarios(),
  };
}
