/**
 * Client-safe types and pure forecasting math for Finn's Projections page.
 * All mode switching (Hybrid / Rolling / Seasonal / Budget), outlier smoothing,
 * and What-If overrides run instantaneously from a single API payload.
 */

export type ProjectionModel = "hybrid" | "rolling" | "seasonal" | "budget";

export type OneOffEvent = {
  id: string;
  label: string;
  /** Target future month in YYYY-MM format. */
  month: string;
  kind: "income" | "expense";
  /** Positive dollar amount. */
  amount: number;
};

export type ProjectionScenario = {
  /** Percent adjustment applied to projected income (-50 to 100). */
  incomePct: number;
  /** Flat monthly dollar adjustment applied to projected income. */
  incomeDeltaMonthly: number;
  /** Percent adjustment applied to projected variable expenses (-50 to 100). */
  variableExpensePct: number;
  /** Assumed annual return % compounded monthly on investment accounts (0 to 20). */
  investmentAnnualReturnPct: number;
  /** Planned future one-off income or expense events. */
  oneOffs: OneOffEvent[];
};

export type NamedProjectionScenario = {
  id: number;
  name: string;
  updatedAt: number;
  scenario: ProjectionScenario;
};

export const PROJECTION_SCENARIO_NAME_MAX = 60;
export const PROJECTION_SAVED_SCENARIO_MAX = 40;

export const DEFAULT_SCENARIO: ProjectionScenario = {
  incomePct: 0,
  incomeDeltaMonthly: 0,
  variableExpensePct: 0,
  investmentAnnualReturnPct: 0,
  oneOffs: [],
};

export type ActualMonthRecord = {
  month: string;
  income: number;
  expenses: number;
  recurringIncome: number;
  variableIncome: number;
  recurringExpenses: number;
  variableExpenses: number;
  uncategorizedIn: number;
  uncategorizedOut: number;
  uncategorizedVarIn: number;
  uncategorizedVarOut: number;
  net: number;
  byCategory: Record<
    string,
    {
      total: number;
      recurring: number;
      variable: number;
    }
  >;
};

export type ScheduledRecurringItem = {
  recurringId: number;
  name: string;
  icon: string;
  categoryId: number | null;
  kind: "income" | "expense";
  /** Total expected amount in this month (count * per-occurrence amount). */
  amount: number;
  count: number;
};

export type ProjectionCategoryMeta = {
  id: number;
  name: string;
  icon: string;
  kind: "expense" | "income";
  color: string;
  excluded: boolean;
  monthlyBudget: number;
  trailingTotal: number;
  trailingRecurringTotal: number;
  trailingVariableTotal: number;
  /** Aligned with payload.trailingMonths (oldest to newest). */
  monthlyTotals: number[];
  monthlyVariableTotals: number[];
};

export type ProjectionBalances = {
  hasBalances: boolean;
  netWorth: number;
  liquidCash: number;
  investments: number;
  other: number;
  accountCount: number;
};

export type ProjectionPayload = {
  generatedAt: string;
  currentMonth: string;
  includeExcluded: boolean;
  trailingMonths: string[];
  historyMonths: number;
  projectedMonths: string[];
  /** Cash-flow net already posted in the current month; used so balances do not double-count it. */
  currentMonthActualNet: number;
  actuals: ActualMonthRecord[];
  scheduledRecurrings: Record<string, ScheduledRecurringItem[]>;
  categories: ProjectionCategoryMeta[];
  uncategorized: {
    trailingCount: number;
    trailingNet: number;
    trailingIn: number;
    trailingOut: number;
  };
  balances: ProjectionBalances;
  savedScenario: ProjectionScenario;
  savedPrefs: {
    model: ProjectionModel;
    smoothOutliers: boolean;
    persisted: boolean;
    activeSavedId: number | null;
  };
  savedScenarios: NamedProjectionScenario[];
};

export type TimelineMonthPoint = {
  month: string;
  kind: "actual" | "projected";
  income: number;
  expenses: number;
  net: number;
  recurringIncome: number;
  variableIncome: number;
  recurringExpenses: number;
  variableExpenses: number;
  oneOffIncome: number;
  oneOffExpenses: number;
  oneOffLabels: string[];
};

export type BalancePoint = {
  /** "Now" for starting point, or YYYY-MM for projected months. */
  month: string;
  isStart: boolean;
  netWorth: number;
  liquidCash: number;
  investments: number;
  baselineNetWorth: number;
  baselineLiquidCash: number;
};

export type ProjectedCategoryRow = {
  id: number;
  name: string;
  icon: string;
  kind: "expense" | "income";
  color: string;
  excluded: boolean;
  monthlyBudget: number;
  trailingTotal: number;
  trailingMonthlyAvg: number;
  projectedAnnual: number;
  projectedMonthlyAvg: number;
  baselineAnnual: number;
  sharePct: number;
  hasRecurrings: boolean;
};

export type ComputedProjection = {
  timeline: TimelineMonthPoint[];
  projectedMonths: TimelineMonthPoint[];
  balances: BalancePoint[];
  categories: ProjectedCategoryRow[];
  summary: {
    trailingIncome: number;
    trailingExpenses: number;
    trailingNet: number;
    projectedIncome: number;
    projectedExpenses: number;
    projectedNet: number;
    savingsRatePct: number | null;
    baselineIncome: number;
    baselineExpenses: number;
    baselineNet: number;
    endNetWorth: number;
    endLiquidCash: number;
    baselineEndNetWorth: number;
    baselineEndLiquidCash: number;
    netWorthDelta: number;
    liquidCashDelta: number;
  };
};

const MONTH_RE = /^\d{4}-\d{2}$/;

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeScenario(raw: unknown): ProjectionScenario {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SCENARIO, oneOffs: [] };
  }
  const obj = raw as Record<string, unknown>;
  const incomePct = round2(clamp(Number(obj.incomePct ?? 0), -80, 200));
  const incomeDeltaMonthly = round2(
    clamp(Number(obj.incomeDeltaMonthly ?? 0), -1_000_000, 1_000_000),
  );
  const variableExpensePct = round2(
    clamp(Number(obj.variableExpensePct ?? 0), -80, 200),
  );
  const investmentAnnualReturnPct = round2(
    clamp(Number(obj.investmentAnnualReturnPct ?? 0), -30, 30),
  );

  const rawList = Array.isArray(obj.oneOffs) ? obj.oneOffs : [];
  const oneOffs: OneOffEvent[] = [];
  const seen = new Set<string>();
  for (const item of rawList.slice(0, 40)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const month = String(r.month || "").trim();
    if (!MONTH_RE.test(month)) continue;
    const label = String(r.label || "").trim().slice(0, 80);
    if (!label) continue;
    const kind = r.kind === "income" ? "income" : "expense";
    const amount = round2(Math.abs(Number(r.amount || 0)));
    if (!(amount > 0) || !Number.isFinite(amount)) continue;
    let id = String(r.id || "").trim().slice(0, 48);
    if (!id || seen.has(id)) {
      id = `ev_${oneOffs.length + 1}_${month}`;
    }
    seen.add(id);
    oneOffs.push({ id, label, month, kind, amount });
  }

  return {
    incomePct,
    incomeDeltaMonthly,
    variableExpensePct,
    investmentAnnualReturnPct,
    oneOffs,
  };
}

export function sanitizeScenarioName(raw: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, PROJECTION_SCENARIO_NAME_MAX);
}

export function scenariosEqual(a: ProjectionScenario, b: ProjectionScenario): boolean {
  if (
    Math.abs(a.incomePct - b.incomePct) > 0.001 ||
    Math.abs(a.incomeDeltaMonthly - b.incomeDeltaMonthly) > 0.001 ||
    Math.abs(a.variableExpensePct - b.variableExpensePct) > 0.001 ||
    Math.abs(a.investmentAnnualReturnPct - b.investmentAnnualReturnPct) > 0.001
  ) {
    return false;
  }
  if (a.oneOffs.length !== b.oneOffs.length) return false;
  const left = [...a.oneOffs].sort((x, y) => x.id.localeCompare(y.id));
  const right = [...b.oneOffs].sort((x, y) => x.id.localeCompare(y.id));
  return left.every((ev, i) => {
    const other = right[i]!;
    return (
      ev.label === other.label &&
      ev.month === other.month &&
      ev.kind === other.kind &&
      Math.abs(ev.amount - other.amount) < 0.001
    );
  });
}

export function isScenarioModified(s: ProjectionScenario): boolean {
  return (
    Math.abs(s.incomePct) > 0.001 ||
    Math.abs(s.incomeDeltaMonthly) > 0.001 ||
    Math.abs(s.variableExpensePct) > 0.001 ||
    Math.abs(s.investmentAnnualReturnPct) > 0.001 ||
    s.oneOffs.length > 0
  );
}

/** Arithmetic mean, or trimmed mean (drop min + max) when outlier smoothing is enabled. */
function monthlyAverage(values: number[], smoothOutliers: boolean): number {
  if (!values.length) return 0;
  if (!smoothOutliers || values.length < 4) {
    return values.reduce((a, b) => a + b, 0) / values.length;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const trimmed = sorted.slice(1, sorted.length - 1);
  return trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
}

type ForecastPass = {
  months: TimelineMonthPoint[];
  catAnnual: Map<number, number>;
  catHasRecurrings: Set<number>;
  balanceSeries: { month: string; isStart: boolean; netWorth: number; liquidCash: number; investments: number }[];
};

function runForecastPass(
  payload: ProjectionPayload,
  model: ProjectionModel,
  smoothOutliers: boolean,
  scenario: ProjectionScenario,
): ForecastPass {
  const histCount = Math.max(0, Math.min(payload.historyMonths, payload.actuals.length));
  const activeActuals =
    histCount > 0 ? payload.actuals.slice(payload.actuals.length - histCount) : [];

  // Map calendar month ("01".."12") -> trailing actual record (only for months inside active history).
  const actualByCalMonth = new Map<string, ActualMonthRecord>();
  for (const a of activeActuals) {
    actualByCalMonth.set(a.month.slice(5, 7), a);
  }

  const sliceCatValues = (arr: number[]) =>
    histCount > 0 ? arr.slice(arr.length - histCount) : [];

  // Precompute per-category trailing averages.
  const catTotalAvg = new Map<number, number>();
  const catVarAvg = new Map<number, number>();
  const catRecAvg = new Map<number, number>();
  const catAnnual = new Map<number, number>();
  const catHasRecurrings = new Set<number>();

  for (const cat of payload.categories) {
    const totals = sliceCatValues(cat.monthlyTotals);
    const vars = sliceCatValues(cat.monthlyVariableTotals);
    const tAvg = Math.max(0, monthlyAverage(totals, smoothOutliers));
    const vAvg = Math.max(0, monthlyAverage(vars, smoothOutliers));
    const rAvg = Math.max(0, tAvg - vAvg);
    catTotalAvg.set(cat.id, tAvg);
    catVarAvg.set(cat.id, vAvg);
    catRecAvg.set(cat.id, rAvg);
    catAnnual.set(cat.id, 0);
  }

  const uncatInAvg = Math.max(
    0,
    monthlyAverage(
      activeActuals.map((a) => a.uncategorizedIn),
      smoothOutliers,
    ),
  );
  const uncatOutAvg = Math.max(
    0,
    monthlyAverage(
      activeActuals.map((a) => a.uncategorizedOut),
      smoothOutliers,
    ),
  );
  const uncatVarInAvg = Math.max(
    0,
    monthlyAverage(
      activeActuals.map((a) => a.uncategorizedVarIn),
      smoothOutliers,
    ),
  );
  const uncatVarOutAvg = Math.max(
    0,
    monthlyAverage(
      activeActuals.map((a) => a.uncategorizedVarOut),
      smoothOutliers,
    ),
  );

  const incomeMult = Math.max(0, 1 + scenario.incomePct / 100);
  const varExpMult = Math.max(0, 1 + scenario.variableExpensePct / 100);

  const oneOffsByMonth = new Map<string, OneOffEvent[]>();
  for (const ev of scenario.oneOffs) {
    const list = oneOffsByMonth.get(ev.month) || [];
    list.push(ev);
    oneOffsByMonth.set(ev.month, list);
  }

  const seasonalWeight = smoothOutliers ? 0.5 : 0.7;
  const months: TimelineMonthPoint[] = [];

  for (const month of payload.projectedMonths) {
    const calMonth = month.slice(5, 7);
    const sameActual = actualByCalMonth.get(calMonth) || null;
    const sched = payload.scheduledRecurrings[month] || [];

    // Scheduled recurring sums by category + uncategorized recurring sums.
    const schedByCat = new Map<number, number>();
    let uncatSchedInc = 0;
    let uncatSchedExp = 0;

    for (const item of sched) {
      if (item.categoryId != null) {
        catHasRecurrings.add(item.categoryId);
        schedByCat.set(item.categoryId, (schedByCat.get(item.categoryId) || 0) + item.amount);
      } else if (item.kind === "income") {
        uncatSchedInc += item.amount;
      } else {
        uncatSchedExp += item.amount;
      }
    }

    let recInc = 0;
    let varInc = 0;
    let recExp = 0;
    let varExp = 0;

    for (const cat of payload.categories) {
      const tAvg = catTotalAvg.get(cat.id) || 0;
      const vAvg = catVarAvg.get(cat.id) || 0;
      const rAvg = catRecAvg.get(cat.id) || 0;
      const catSched = schedByCat.get(cat.id) || 0;
      const sameCat = sameActual?.byCategory[String(cat.id)] || null;

      let mRec = 0;
      let mVar = 0;

      if (cat.kind === "income") {
        if (model === "hybrid" || model === "budget") {
          mRec = catSched;
          mVar = vAvg;
        } else if (model === "rolling") {
          mRec = rAvg;
          mVar = vAvg;
        } else {
          // seasonal
          const sameTotal = sameCat ? Math.max(0, sameCat.total) : tAvg;
          const blended = sameActual
            ? seasonalWeight * sameTotal + (1 - seasonalWeight) * tAvg
            : tAvg;
          const shareRec = tAvg > 0 ? Math.min(1, rAvg / tAvg) : 0;
          mRec = blended * shareRec;
          mVar = blended - mRec;
        }

        const adjRec = mRec * incomeMult;
        const adjVar = mVar * incomeMult;
        recInc += adjRec;
        varInc += adjVar;
        catAnnual.set(cat.id, (catAnnual.get(cat.id) || 0) + adjRec + adjVar);
      } else {
        if (model === "hybrid") {
          mRec = catSched;
          mVar = vAvg;
        } else if (model === "rolling") {
          mRec = rAvg;
          mVar = vAvg;
        } else if (model === "seasonal") {
          const sameTotal = sameCat ? Math.max(0, sameCat.total) : tAvg;
          const blended = sameActual
            ? seasonalWeight * sameTotal + (1 - seasonalWeight) * tAvg
            : tAvg;
          const shareRec = tAvg > 0 ? Math.min(1, rAvg / tAvg) : 0;
          mRec = blended * shareRec;
          mVar = blended - mRec;
        } else {
          // budget: use set-once monthly budget when defined; else fall back to trailing avg.
          const target = cat.monthlyBudget > 0 ? cat.monthlyBudget : tAvg;
          const committed = Math.min(target, catSched > 0 ? catSched : rAvg);
          mRec = committed;
          mVar = Math.max(0, target - committed);
        }

        const adjVar = mVar * varExpMult;
        recExp += mRec;
        varExp += adjVar;
        catAnnual.set(cat.id, (catAnnual.get(cat.id) || 0) + mRec + adjVar);
      }
    }

    // Add uncategorized baseline + uncategorized recurrings.
    if (model === "hybrid" || model === "budget") {
      recInc += uncatSchedInc * incomeMult;
      varInc += uncatVarInAvg * incomeMult;
      if (model === "hybrid") {
        recExp += uncatSchedExp;
        varExp += uncatVarOutAvg * varExpMult;
      } else {
        varExp += uncatOutAvg * varExpMult;
      }
    } else if (model === "rolling") {
      varInc += uncatInAvg * incomeMult;
      varExp += uncatOutAvg * varExpMult;
    } else {
      const sIn = sameActual
        ? seasonalWeight * sameActual.uncategorizedIn + (1 - seasonalWeight) * uncatInAvg
        : uncatInAvg;
      const sOut = sameActual
        ? seasonalWeight * sameActual.uncategorizedOut + (1 - seasonalWeight) * uncatOutAvg
        : uncatOutAvg;
      varInc += sIn * incomeMult;
      varExp += sOut * varExpMult;
    }

    // Flat monthly income delta (e.g. +$500/mo raise or -$300/mo reduction).
    let baseIncome = recInc + varInc + scenario.incomeDeltaMonthly;
    if (baseIncome < 0) {
      baseIncome = 0;
      recInc = 0;
      varInc = 0;
    } else {
      varInc = Math.max(0, baseIncome - recInc);
    }

    const baseExpenses = Math.max(0, recExp + varExp);

    const events = oneOffsByMonth.get(month) || [];
    let oneOffIncome = 0;
    let oneOffExpenses = 0;
    const oneOffLabels: string[] = [];
    for (const ev of events) {
      if (ev.kind === "income") {
        oneOffIncome += ev.amount;
        oneOffLabels.push(`+${ev.label}`);
      } else {
        oneOffExpenses += ev.amount;
        oneOffLabels.push(`-${ev.label}`);
      }
    }

    const income = round2(baseIncome + oneOffIncome);
    const expenses = round2(baseExpenses + oneOffExpenses);
    const net = round2(income - expenses);

    months.push({
      month,
      kind: "projected",
      income,
      expenses,
      net,
      recurringIncome: round2(recInc),
      variableIncome: round2(varInc),
      recurringExpenses: round2(recExp),
      variableExpenses: round2(varExp),
      oneOffIncome: round2(oneOffIncome),
      oneOffExpenses: round2(oneOffExpenses),
      oneOffLabels,
    });
  }

  // Balance trajectory starting from today's balances.
  const monthlyReturn =
    scenario.investmentAnnualReturnPct !== 0
      ? Math.pow(1 + scenario.investmentAnnualReturnPct / 100, 1 / 12) - 1
      : 0;

  let liquidCash = payload.balances.liquidCash;
  let investments = payload.balances.investments;
  const other = payload.balances.other;

  const balanceSeries: ForecastPass["balanceSeries"] = [
    {
      month: payload.currentMonth,
      isStart: true,
      netWorth: round2(payload.balances.netWorth),
      liquidCash: round2(liquidCash),
      investments: round2(investments),
    },
  ];

  for (const m of months) {
    if (investments > 0 && monthlyReturn !== 0) {
      investments = investments * (1 + monthlyReturn);
    }
    // Current month is projected in full on the cash-flow chart, but today's
    // balances already include this month's posted activity.
    const monthNet =
      m.month === payload.currentMonth
        ? round2(m.net - (payload.currentMonthActualNet || 0))
        : m.net;
    liquidCash = liquidCash + monthNet;
    balanceSeries.push({
      month: m.month,
      isStart: false,
      netWorth: round2(liquidCash + investments + other),
      liquidCash: round2(liquidCash),
      investments: round2(investments),
    });
  }

  return { months, catAnnual, catHasRecurrings, balanceSeries };
}

export function computeProjection(
  payload: ProjectionPayload,
  opts: {
    model: ProjectionModel;
    smoothOutliers: boolean;
    scenario: ProjectionScenario;
  },
): ComputedProjection {
  const baselinePass = runForecastPass(
    payload,
    opts.model,
    opts.smoothOutliers,
    DEFAULT_SCENARIO,
  );
  const activePass = isScenarioModified(opts.scenario)
    ? runForecastPass(payload, opts.model, opts.smoothOutliers, opts.scenario)
    : baselinePass;

  const actualTimeline: TimelineMonthPoint[] = payload.actuals.map((a) => ({
    month: a.month,
    kind: "actual",
    income: round2(a.income),
    expenses: round2(a.expenses),
    net: round2(a.net),
    recurringIncome: round2(a.recurringIncome),
    variableIncome: round2(a.variableIncome),
    recurringExpenses: round2(a.recurringExpenses),
    variableExpenses: round2(a.variableExpenses),
    oneOffIncome: 0,
    oneOffExpenses: 0,
    oneOffLabels: [],
  }));

  const timeline = [...actualTimeline, ...activePass.months];

  const balances: BalancePoint[] = activePass.balanceSeries.map((pt, idx) => {
    const base = baselinePass.balanceSeries[idx] || pt;
    return {
      month: pt.month,
      isStart: pt.isStart,
      netWorth: pt.netWorth,
      liquidCash: pt.liquidCash,
      investments: pt.investments,
      baselineNetWorth: base.netWorth,
      baselineLiquidCash: base.liquidCash,
    };
  });

  const histDivisor = Math.max(1, payload.historyMonths);
  const totalProjExpenseCats = payload.categories
    .filter((c) => c.kind === "expense")
    .reduce((s, c) => s + (activePass.catAnnual.get(c.id) || 0), 0);
  const totalProjIncomeCats = payload.categories
    .filter((c) => c.kind === "income")
    .reduce((s, c) => s + (activePass.catAnnual.get(c.id) || 0), 0);

  const categories: ProjectedCategoryRow[] = payload.categories.map((c) => {
    const projAnnual = round2(activePass.catAnnual.get(c.id) || 0);
    const baseAnnual = round2(baselinePass.catAnnual.get(c.id) || 0);
    const denom = c.kind === "expense" ? totalProjExpenseCats : totalProjIncomeCats;
    return {
      id: c.id,
      name: c.name,
      icon: c.icon,
      kind: c.kind,
      color: c.color,
      excluded: c.excluded,
      monthlyBudget: round2(c.monthlyBudget),
      trailingTotal: round2(c.trailingTotal),
      trailingMonthlyAvg: round2(c.trailingTotal / histDivisor),
      projectedAnnual: projAnnual,
      projectedMonthlyAvg: round2(projAnnual / 12),
      baselineAnnual: baseAnnual,
      sharePct: denom > 0 ? round2((projAnnual / denom) * 100) : 0,
      hasRecurrings: activePass.catHasRecurrings.has(c.id) || c.trailingRecurringTotal > 0.01,
    };
  });

  const trailingIncome = round2(actualTimeline.reduce((s, a) => s + a.income, 0));
  const trailingExpenses = round2(actualTimeline.reduce((s, a) => s + a.expenses, 0));
  const trailingNet = round2(actualTimeline.reduce((s, a) => s + a.net, 0));

  const projectedIncome = round2(activePass.months.reduce((s, m) => s + m.income, 0));
  const projectedExpenses = round2(activePass.months.reduce((s, m) => s + m.expenses, 0));
  const projectedNet = round2(projectedIncome - projectedExpenses);

  const baselineIncome = round2(baselinePass.months.reduce((s, m) => s + m.income, 0));
  const baselineExpenses = round2(baselinePass.months.reduce((s, m) => s + m.expenses, 0));
  const baselineNet = round2(baselineIncome - baselineExpenses);

  const lastBal = balances[balances.length - 1];
  const firstBal = balances[0];
  const endNetWorth = lastBal ? lastBal.netWorth : payload.balances.netWorth;
  const endLiquidCash = lastBal ? lastBal.liquidCash : payload.balances.liquidCash;
  const baselineEndNetWorth = lastBal
    ? lastBal.baselineNetWorth
    : payload.balances.netWorth;
  const baselineEndLiquidCash = lastBal
    ? lastBal.baselineLiquidCash
    : payload.balances.liquidCash;

  const savingsRatePct =
    projectedIncome > 0 ? round2((projectedNet / projectedIncome) * 100) : null;

  return {
    timeline,
    projectedMonths: activePass.months,
    balances,
    categories,
    summary: {
      trailingIncome,
      trailingExpenses,
      trailingNet,
      projectedIncome,
      projectedExpenses,
      projectedNet,
      savingsRatePct,
      baselineIncome,
      baselineExpenses,
      baselineNet,
      endNetWorth,
      endLiquidCash,
      baselineEndNetWorth,
      baselineEndLiquidCash,
      netWorthDelta: round2(endNetWorth - (firstBal?.netWorth ?? 0)),
      liquidCashDelta: round2(endLiquidCash - (firstBal?.liquidCash ?? 0)),
    },
  };
}
