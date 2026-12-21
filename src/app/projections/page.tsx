"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Repeat, SlidersHorizontal, X } from "lucide-react";
import {
  BalanceTrajectoryChart,
  CashFlowTimelineChart,
} from "@/components/ProjectionCharts";
import {
  periodModeBtnClass,
  periodModeTrackClass,
} from "@/components/PeriodPickers";
import { Panel, ShimmerText } from "@/components/desk";
import { Shell } from "@/components/Shell";
import { ShimmerBar, ShimmerBlock } from "@/components/Shimmer";
import { useTheme } from "@/components/ThemeProvider";
import { ProjectionAskFinn } from "@/components/ProjectionAskFinn";
import { WhatIfMenu } from "@/components/WhatIfMenu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Switch } from "@/components/ui/switch";
import { readStorage, writeStorage } from "@/lib/brand";
import {
  fetchJsonCached,
  getCached,
  setCached,
} from "@/lib/client-cache";
import { formatPeriodMonth } from "@/lib/date-format";
import { money } from "@/lib/format";
import {
  computeProjection,
  DEFAULT_SCENARIO,
  isScenarioModified,
  PROJECTION_SCENARIO_NAME_MAX,
  round2,
  sanitizeScenarioName,
  scenariosEqual,
  type NamedProjectionScenario,
  type OneOffEvent,
  type ProjectionModel,
  type ProjectionPayload,
  type ProjectionScenario,
} from "@/lib/projections-model";
import { DEFAULT_TAG_COLOR } from "@/lib/tag-colors";
import { cn } from "@/lib/utils";

const MODEL_STORE = "projections.model";
const SMOOTH_STORE = "projections.smoothOutliers";
const EXCLUDED_STORE = "projections.includeExcluded";
const FLOW_VIEW_STORE = "projections.flowView";
const BAL_METRIC_STORE = "projections.balanceMetric";

type CashFlowView = "net" | "in_out";
type BalanceMetric = "netWorth" | "liquidCash";
type CatTab = "expense" | "income";
type CatSort = "projected" | "trailing" | "budget" | "name";

const MODEL_OPTIONS: { value: ProjectionModel; label: string; blurb: string }[] = [
  {
    value: "hybrid",
    label: "Hybrid",
    blurb:
      "Schedules active recurrings on their exact due months (including 3-paycheck months and annual bills) plus your trailing monthly average for variable flow.",
  },
  {
    value: "rolling",
    label: "Rolling Avg",
    blurb:
      "Projects your flat trailing 12-month monthly average for income and each expense category across 12 months starting this month.",
  },
  {
    value: "seasonal",
    label: "Seasonal",
    blurb:
      "Mirrors each corresponding calendar month from the trailing 12 months, blended with your rolling average to preserve seasonal patterns.",
  },
  {
    value: "budget",
    label: "Budget",
    blurb:
      "Uses your ongoing monthly category budgets for expenses (falling back to trailing average where unbudgeted) paired with Hybrid income.",
  },
];

const CAT_SORT_OPTIONS: { value: CatSort; label: string }[] = [
  { value: "projected", label: "Projected 12M" },
  { value: "trailing", label: "Last 12M" },
  { value: "budget", label: "Budget" },
  { value: "name", label: "Name" },
];

function signedMoney(n: number) {
  const r = round2(n);
  if (r > 0) return `+${money(r)}`;
  return money(r);
}

function cacheKey(includeExcluded: boolean) {
  return `projections:${includeExcluded ? "1" : "0"}`;
}

export default function ProjectionsPage() {
  const { dateFormat } = useTheme();
  const [model, setModel] = useState<ProjectionModel>("hybrid");
  const [smoothOutliers, setSmoothOutliers] = useState(false);
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);

  const [cashFlowView, setCashFlowView] = useState<CashFlowView>("net");
  const [balanceMetric, setBalanceMetric] = useState<BalanceMetric>("netWorth");
  const [catTab, setCatTab] = useState<CatTab>("expense");
  const [catSort, setCatSort] = useState<CatSort>("projected");

  const [payload, setPayload] = useState<ProjectionPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState("");

  const [scenario, setScenario] = useState<ProjectionScenario>(() => ({
    ...DEFAULT_SCENARIO,
    oneOffs: [],
  }));
  const scenarioDirtyRef = useRef(false);
  const prefsDirtyRef = useRef(false);
  const hasPayloadRef = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    scenario: ProjectionScenario;
    model: ProjectionModel;
    smoothOutliers: boolean;
    activeSavedId: number | null;
  } | null>(null);
  const modelRef = useRef(model);
  const smoothRef = useRef(smoothOutliers);
  const scenarioRef = useRef(scenario);
  const [incomeDeltaText, setIncomeDeltaText] = useState("");
  const [savedScenarios, setSavedScenarios] = useState<NamedProjectionScenario[]>([]);
  const [activeSavedId, setActiveSavedId] = useState<number | null>(null);
  const activeSavedIdRef = useRef<number | null>(null);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [scenarioNameDraft, setScenarioNameDraft] = useState("");
  const [scenarioActionErr, setScenarioActionErr] = useState("");
  const [scenarioBusy, setScenarioBusy] = useState(false);

  // New one-off draft form state.
  const [evLabel, setEvLabel] = useState("");
  const [evMonth, setEvMonth] = useState("");
  const [evKind, setEvKind] = useState<"expense" | "income">("expense");
  const [evAmount, setEvAmount] = useState("");

  // Hydrate persisted UI prefs from localStorage.
  useEffect(() => {
    const m = readStorage(window.localStorage, MODEL_STORE);
    if (m === "hybrid" || m === "rolling" || m === "seasonal" || m === "budget") {
      setModel(m);
    }
    if (readStorage(window.localStorage, SMOOTH_STORE) === "1") {
      setSmoothOutliers(true);
    }
    if (readStorage(window.localStorage, EXCLUDED_STORE) === "1") {
      setIncludeExcluded(true);
    }
    const fv = readStorage(window.localStorage, FLOW_VIEW_STORE);
    if (fv === "net" || fv === "in_out") setCashFlowView(fv);
    const bm = readStorage(window.localStorage, BAL_METRIC_STORE);
    if (bm === "netWorth" || bm === "liquidCash") setBalanceMetric(bm);
    setPrefsReady(true);
  }, []);

  modelRef.current = model;
  smoothRef.current = smoothOutliers;
  scenarioRef.current = scenario;
  activeSavedIdRef.current = activeSavedId;

  const applySavedScenario = (next: ProjectionScenario) => {
    setScenario(next);
    setIncomeDeltaText(
      next.incomeDeltaMonthly === 0 ? "" : String(next.incomeDeltaMonthly),
    );
  };

  const applySavedPrefs = (prefs: ProjectionPayload["savedPrefs"] | undefined) => {
    if (!prefs?.persisted || prefsDirtyRef.current) return;
    const nextModel = prefs.model;
    if (
      nextModel === "hybrid" ||
      nextModel === "rolling" ||
      nextModel === "seasonal" ||
      nextModel === "budget"
    ) {
      setModel(nextModel);
      writeStorage(window.localStorage, MODEL_STORE, nextModel);
    }
    setSmoothOutliers(!!prefs.smoothOutliers);
    writeStorage(window.localStorage, SMOOTH_STORE, prefs.smoothOutliers ? "1" : "0");
    if (!scenarioDirtyRef.current) {
      setActiveSavedId(prefs.activeSavedId ?? null);
    }
  };

  const applySavedScenarioList = (list: NamedProjectionScenario[] | undefined) => {
    setSavedScenarios(Array.isArray(list) ? list : []);
  };

  const persistModel = (next: ProjectionModel) => {
    prefsDirtyRef.current = true;
    setModel(next);
    writeStorage(window.localStorage, MODEL_STORE, next);
    queueSaveState({
      scenario: scenarioRef.current,
      model: next,
      smoothOutliers: smoothRef.current,
      activeSavedId: activeSavedIdRef.current,
    });
  };

  const persistSmooth = (next: boolean) => {
    prefsDirtyRef.current = true;
    setSmoothOutliers(next);
    writeStorage(window.localStorage, SMOOTH_STORE, next ? "1" : "0");
    queueSaveState({
      scenario: scenarioRef.current,
      model: modelRef.current,
      smoothOutliers: next,
      activeSavedId: activeSavedIdRef.current,
    });
  };

  const persistExcluded = (next: boolean) => {
    setIncludeExcluded(next);
    writeStorage(window.localStorage, EXCLUDED_STORE, next ? "1" : "0");
  };

  const persistFlowView = (next: CashFlowView) => {
    setCashFlowView(next);
    writeStorage(window.localStorage, FLOW_VIEW_STORE, next);
  };

  const persistBalanceMetric = (next: BalanceMetric) => {
    setBalanceMetric(next);
    writeStorage(window.localStorage, BAL_METRIC_STORE, next);
  };

  // Load baseline projections payload (SWR cached).
  useEffect(() => {
    if (!prefsReady) return;
    const key = cacheKey(includeExcluded);
    const url = includeExcluded ? "/api/projections?includeExcluded=1" : "/api/projections";
    const cached = getCached<ProjectionPayload>(key);
    if (cached) {
      hasPayloadRef.current = true;
      setPayload(cached);
      setLoading(false);
      setRefreshing(true);
      if (!scenarioDirtyRef.current) applySavedScenario(cached.savedScenario);
      applySavedPrefs(cached.savedPrefs);
      applySavedScenarioList(cached.savedScenarios);
      setEvMonth((cur) =>
        cur && cached.projectedMonths.includes(cur)
          ? cur
          : cached.projectedMonths[0] || "",
      );
    } else {
      setRefreshing(hasPayloadRef.current);
      if (!hasPayloadRef.current) setLoading(true);
    }

    const ac = new AbortController();
    setErr("");
    fetchJsonCached<ProjectionPayload>(key, url, { signal: ac.signal })
      .then((data) => {
        if (ac.signal.aborted) return;
        hasPayloadRef.current = true;
        setPayload(data);
        if (!scenarioDirtyRef.current) applySavedScenario(data.savedScenario);
        applySavedScenarioList(data.savedScenarios);
        const storedModel = readStorage(window.localStorage, MODEL_STORE);
        const storedSmooth = readStorage(window.localStorage, SMOOTH_STORE) === "1";
        const localModel =
          storedModel === "hybrid" ||
          storedModel === "rolling" ||
          storedModel === "seasonal" ||
          storedModel === "budget"
            ? storedModel
            : null;
        const dbLooksDefault =
          !data.savedPrefs?.persisted ||
          (data.savedPrefs.model === "hybrid" && !data.savedPrefs.smoothOutliers);
        const localHasCustom =
          (localModel != null && localModel !== "hybrid") || storedSmooth;
        if (!prefsDirtyRef.current && dbLooksDefault && localHasCustom) {
          if (localModel) setModel(localModel);
          setSmoothOutliers(storedSmooth);
          queueSaveState({
            scenario: scenarioDirtyRef.current
              ? scenarioRef.current
              : data.savedScenario,
            model: localModel || modelRef.current,
            smoothOutliers: storedSmooth,
            activeSavedId: data.savedPrefs?.activeSavedId ?? null,
          });
        } else {
          applySavedPrefs(data.savedPrefs);
        }
        setEvMonth((cur) =>
          cur && data.projectedMonths.includes(cur)
            ? cur
            : data.projectedMonths[0] || "",
        );
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setErr(String((e as Error)?.message || e));
      })
      .finally(() => {
        if (ac.signal.aborted) return;
        setLoading(false);
        setRefreshing(false);
      });

    return () => ac.abort();
    // applySavedScenario / applySavedPrefs / queueSaveState are render-stable enough for this load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsReady, includeExcluded]);

  const flushSaveState = useCallback(
    async (keepalive = false) => {
      const pending = pendingSaveRef.current;
      if (!pending) return;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      try {
        const res = await fetch("/api/projections", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending),
          keepalive,
        });
        if (!res.ok) throw new Error("Save failed");
        const body = (await res.json()) as {
          scenario?: ProjectionScenario;
          prefs?: ProjectionPayload["savedPrefs"];
        };
        pendingSaveRef.current = null;
        const savedScenario = body.scenario || pending.scenario;
        const savedPrefs = body.prefs || {
          model: pending.model,
          smoothOutliers: pending.smoothOutliers,
          persisted: true,
          activeSavedId: pending.activeSavedId,
        };
        for (const excluded of [false, true]) {
          const key = cacheKey(excluded);
          const cached = getCached<ProjectionPayload>(key);
          if (cached) {
            setCached(key, { ...cached, savedScenario, savedPrefs });
          }
        }
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    },
    [],
  );

  const queueSaveState = useCallback(
    (next: {
      scenario: ProjectionScenario;
      model: ProjectionModel;
      smoothOutliers: boolean;
      activeSavedId: number | null;
    }) => {
      pendingSaveRef.current = next;
      setSaveState("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushSaveState(false);
      }, 450);
    },
    [flushSaveState],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (pendingSaveRef.current) void flushSaveState(true);
    };
  }, [flushSaveState]);

  const updateScenario = useCallback(
    (updater: (prev: ProjectionScenario) => ProjectionScenario) => {
      scenarioDirtyRef.current = true;
      setScenario((prev) => {
        const next = updater(prev);
        queueSaveState({
          scenario: next,
          model: modelRef.current,
          smoothOutliers: smoothRef.current,
          activeSavedId: activeSavedIdRef.current,
        });
        return next;
      });
    },
    [queueSaveState],
  );

  const resetScenario = () => {
    scenarioDirtyRef.current = true;
    const clean: ProjectionScenario = { ...DEFAULT_SCENARIO, oneOffs: [] };
    setScenario(clean);
    setIncomeDeltaText("");
    setActiveSavedId(null);
    setScenarioActionErr("");
    queueSaveState({
      scenario: clean,
      model: modelRef.current,
      smoothOutliers: smoothRef.current,
      activeSavedId: null,
    });
  };

  const applyNamedScenario = (id: number) => {
    const named = savedScenarios.find((s) => s.id === id);
    if (!named) return;
    scenarioDirtyRef.current = true;
    applySavedScenario(named.scenario);
    setActiveSavedId(named.id);
    setScenarioActionErr("");
    queueSaveState({
      scenario: named.scenario,
      model: modelRef.current,
      smoothOutliers: smoothRef.current,
      activeSavedId: named.id,
    });
  };

  const openSaveDialog = () => {
    const current = activeSavedId
      ? savedScenarios.find((s) => s.id === activeSavedId)
      : null;
    setScenarioNameDraft(current?.name || "");
    setScenarioActionErr("");
    setSaveDialogOpen(true);
  };

  const saveActiveNamed = async () => {
    if (!activeSavedId) {
      openSaveDialog();
      return;
    }
    setScenarioBusy(true);
    setScenarioActionErr("");
    try {
      const current = scenarioRef.current;
      const res = await fetch("/api/projections/scenarios", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeSavedId,
          scenario: current,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not update.");
      const updated = body.scenario as NamedProjectionScenario;
      setSavedScenarios((list) =>
        list
          .map((s) => (s.id === updated.id ? updated : s))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      queueSaveState({
        scenario: current,
        model: modelRef.current,
        smoothOutliers: smoothRef.current,
        activeSavedId: updated.id,
      });
    } catch (e) {
      setScenarioActionErr(String((e as Error).message || e));
    } finally {
      setScenarioBusy(false);
    }
  };

  const saveNamedScenario = async () => {
    const name = sanitizeScenarioName(scenarioNameDraft);
    if (!name) {
      setScenarioActionErr("Enter a name.");
      return;
    }
    setScenarioBusy(true);
    setScenarioActionErr("");
    try {
      const current = scenarioRef.current;
      const res = await fetch("/api/projections/scenarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, scenario: current }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not save.");
      const created = body.scenario as NamedProjectionScenario;
      setSavedScenarios((list) =>
        [...list, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setActiveSavedId(created.id);
      setSaveDialogOpen(false);
      queueSaveState({
        scenario: current,
        model: modelRef.current,
        smoothOutliers: smoothRef.current,
        activeSavedId: created.id,
      });
    } catch (e) {
      setScenarioActionErr(String((e as Error).message || e));
    } finally {
      setScenarioBusy(false);
    }
  };

  const openDeleteDialog = () => {
    if (!activeSavedId) return;
    setScenarioActionErr("");
    setDeleteDialogOpen(true);
  };

  const deleteNamedScenario = async () => {
    if (!activeSavedId) return;
    setScenarioBusy(true);
    setScenarioActionErr("");
    try {
      const res = await fetch(`/api/projections/scenarios?id=${activeSavedId}`, {
        method: "DELETE",
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not delete.");
      setSavedScenarios((list) => list.filter((s) => s.id !== activeSavedId));
      setActiveSavedId(null);
      setDeleteDialogOpen(false);
      queueSaveState({
        scenario: scenarioRef.current,
        model: modelRef.current,
        smoothOutliers: smoothRef.current,
        activeSavedId: null,
      });
    } catch (e) {
      setScenarioActionErr(String((e as Error).message || e));
    } finally {
      setScenarioBusy(false);
    }
  };

  const addOneOff = (e: React.FormEvent) => {
    e.preventDefault();
    const label = evLabel.trim();
    const amt = round2(Math.abs(Number(evAmount)));
    if (!label || !evMonth || !(amt > 0) || !Number.isFinite(amt)) return;
    const item: OneOffEvent = {
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: label.slice(0, 80),
      month: evMonth,
      kind: evKind,
      amount: amt,
    };
    updateScenario((prev) => ({
      ...prev,
      oneOffs: [...prev.oneOffs, item].sort((a, b) => a.month.localeCompare(b.month)),
    }));
    setEvLabel("");
    setEvAmount("");
  };

  const removeOneOff = (id: string) => {
    updateScenario((prev) => ({
      ...prev,
      oneOffs: prev.oneOffs.filter((o) => o.id !== id),
    }));
  };

  const computed = useMemo(() => {
    if (!payload) return null;
    return computeProjection(payload, {
      model,
      smoothOutliers,
      scenario,
    });
  }, [payload, model, smoothOutliers, scenario]);

  const modified = isScenarioModified(scenario);
  const activeNamed = savedScenarios.find((s) => s.id === activeSavedId) || null;
  const namedDirty = !!activeNamed && !scenariosEqual(scenario, activeNamed.scenario);
  const whatIfSelected: "baseline" | "unsaved" | number = activeSavedId
    ? activeSavedId
    : modified
      ? "unsaved"
      : "baseline";
  const whatIfLabel = activeNamed
    ? namedDirty
      ? `${activeNamed.name} (edited)`
      : activeNamed.name
    : modified
      ? "Unsaved"
      : "Baseline";
  const whatIfSaved = savedScenarios.map((s) => ({
    id: s.id,
    name: s.name,
    edited: s.id === activeSavedId && namedDirty,
  }));
  const activeModelMeta =
    MODEL_OPTIONS.find((m) => m.value === model) || MODEL_OPTIONS[0]!;

  const monthSelectOptions = useMemo(
    () =>
      (payload?.projectedMonths || []).map((m) => ({
        value: m,
        label: formatPeriodMonth(m, dateFormat),
      })),
    [payload?.projectedMonths, dateFormat],
  );

  const categoryRows = useMemo(() => {
    if (!computed) return [];
    const rows = computed.categories.filter(
      (c) =>
        c.kind === catTab &&
        (c.projectedAnnual > 0.005 ||
          c.trailingTotal > 0.005 ||
          c.monthlyBudget > 0.005),
    );
    rows.sort((a, b) => {
      if (catSort === "name") return a.name.localeCompare(b.name);
      if (catSort === "trailing") {
        return b.trailingTotal - a.trailingTotal || a.name.localeCompare(b.name);
      }
      if (catSort === "budget") {
        return b.monthlyBudget - a.monthlyBudget || b.projectedAnnual - a.projectedAnnual;
      }
      return b.projectedAnnual - a.projectedAnnual || a.name.localeCompare(b.name);
    });
    return rows;
  }, [computed, catTab, catSort]);

  const trailingRangeLabel = useMemo(() => {
    if (!payload || !payload.trailingMonths.length) return "";
    const first = formatPeriodMonth(payload.trailingMonths[0]!, dateFormat);
    const last = formatPeriodMonth(
      payload.trailingMonths[payload.trailingMonths.length - 1]!,
      dateFormat,
    );
    return `${first} to ${last}`;
  }, [payload, dateFormat]);

  const projectedRangeLabel = useMemo(() => {
    if (!payload || !payload.projectedMonths.length) return "";
    const first = formatPeriodMonth(payload.projectedMonths[0]!, dateFormat);
    const last = formatPeriodMonth(
      payload.projectedMonths[payload.projectedMonths.length - 1]!,
      dateFormat,
    );
    return `${first} to ${last}`;
  }, [payload, dateFormat]);

  const summary = computed?.summary;
  const incomeDelta = summary ? round2(summary.projectedIncome - summary.baselineIncome) : 0;
  const expenseDelta = summary
    ? round2(summary.projectedExpenses - summary.baselineExpenses)
    : 0;
  const netDelta = summary ? round2(summary.projectedNet - summary.baselineNet) : 0;

  const endBalance = summary
    ? balanceMetric === "netWorth"
      ? summary.endNetWorth
      : summary.endLiquidCash
    : 0;
  const endBalanceChange = summary
    ? balanceMetric === "netWorth"
      ? summary.netWorthDelta
      : summary.liquidCashDelta
    : 0;
  const endBalanceVsBase = summary
    ? balanceMetric === "netWorth"
      ? round2(summary.endNetWorth - summary.baselineEndNetWorth)
      : round2(summary.endLiquidCash - summary.baselineEndLiquidCash)
    : 0;

  return (
    <Shell
      title="Projections"
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <div className={periodModeTrackClass()}>
            {MODEL_OPTIONS.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => persistModel(m.value)}
                className={periodModeBtnClass(model === m.value)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <ShimmerBar active={refreshing} className="mb-3 rounded-full" />
      {err ? <p className="mb-4 text-sm text-bad">{err}</p> : null}

      {/* Context & Baseline Controls Strip */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          {payload ? (
            <>
              <span>
                Baseline:{" "}
                <strong className="font-medium text-foreground">{trailingRangeLabel}</strong>
              </span>
              <span aria-hidden>·</span>
              <span>
                Forecast:{" "}
                <strong className="font-medium text-foreground">{projectedRangeLabel}</strong>
              </span>
              {payload.historyMonths < 12 ? (
                <Badge
                  variant="secondary"
                  className="bg-amber-500/15 text-amber-700 dark:text-amber-300"
                >
                  {payload.historyMonths === 0
                    ? "No completed months yet"
                    : `Based on ${payload.historyMonths} month${payload.historyMonths === 1 ? "" : "s"} of history`}
                </Badge>
              ) : null}
              {payload.uncategorized.trailingCount > 0 ? (
                <Link
                  href="/transactions?category_id=__none__"
                  className="rounded-full bg-muted px-2 py-0.5 text-[0.6875rem] text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
                >
                  {payload.uncategorized.trailingCount} uncategorized tx in baseline
                </Link>
              ) : null}
            </>
          ) : (
            <ShimmerBlock className="h-3.5 w-72 rounded" />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
            <Switch
              checked={smoothOutliers}
              onCheckedChange={persistSmooth}
            />
            <span>Smooth outliers</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
            <Checkbox
              checked={includeExcluded}
              onCheckedChange={(v) => persistExcluded(v === true)}
              aria-label="Show Excluded Categories"
            />
            <span>Show Excluded Categories</span>
          </label>
        </div>
      </div>

      {/* Top 4 KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:gap-5">
        <Panel className="flex flex-col justify-between gap-2 p-5">
          <p className="text-xs font-medium text-muted-foreground">Projected 12M Income</p>
          {loading || !summary ? (
            <ShimmerText as="p" className="text-2xl font-semibold">
              Loading…
            </ShimmerText>
          ) : (
            <>
              <p className="mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {money(summary.projectedIncome)}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span className="mono tabular-nums">
                  {money(summary.projectedIncome / 12)}/mo avg
                </span>
                {modified && Math.abs(incomeDelta) >= 0.01 ? (
                  <span
                    className={cn(
                      "mono font-medium tabular-nums",
                      incomeDelta >= 0 ? "text-good" : "text-bad",
                    )}
                  >
                    {signedMoney(incomeDelta)}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </Panel>

        <Panel className="flex flex-col justify-between gap-2 p-5">
          <p className="text-xs font-medium text-muted-foreground">Projected 12M Expenses</p>
          {loading || !summary ? (
            <ShimmerText as="p" className="text-2xl font-semibold">
              Loading…
            </ShimmerText>
          ) : (
            <>
              <p className="mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {money(summary.projectedExpenses)}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span className="mono tabular-nums">
                  {money(summary.projectedExpenses / 12)}/mo avg
                </span>
                {modified && Math.abs(expenseDelta) >= 0.01 ? (
                  <span
                    className={cn(
                      "mono font-medium tabular-nums",
                      expenseDelta <= 0 ? "text-good" : "text-bad",
                    )}
                  >
                    {signedMoney(expenseDelta)}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </Panel>

        <Panel className="flex flex-col justify-between gap-2 p-5">
          <p className="text-xs font-medium text-muted-foreground">Projected 12M Net Savings</p>
          {loading || !summary ? (
            <ShimmerText as="p" className="text-2xl font-semibold">
              Loading…
            </ShimmerText>
          ) : (
            <>
              <p
                className={cn(
                  "mono text-2xl font-semibold tracking-tight tabular-nums",
                  summary.projectedNet >= 0 ? "text-good" : "text-bad",
                )}
              >
                {signedMoney(summary.projectedNet)}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span>
                  {summary.savingsRatePct != null
                    ? `${summary.savingsRatePct.toFixed(1)}% savings rate`
                    : "No income in baseline"}
                </span>
                {modified && Math.abs(netDelta) >= 0.01 ? (
                  <span
                    className={cn(
                      "mono font-medium tabular-nums",
                      netDelta >= 0 ? "text-good" : "text-bad",
                    )}
                  >
                    {signedMoney(netDelta)}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </Panel>

        <Panel className="flex flex-col justify-between gap-2 p-5">
          <p className="text-xs font-medium text-muted-foreground">
            {balanceMetric === "netWorth" ? "Net Worth in 12M" : "Liquid Cash in 12M"}
          </p>
          {loading || !summary || !payload ? (
            <ShimmerText as="p" className="text-2xl font-semibold">
              Loading…
            </ShimmerText>
          ) : (
            <>
              <p className="mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {payload.balances.hasBalances
                  ? money(endBalance)
                  : signedMoney(summary.projectedNet)}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span
                  className={cn(
                    "mono tabular-nums",
                    endBalanceChange >= 0 ? "text-good" : "text-bad",
                  )}
                >
                  {signedMoney(endBalanceChange)} vs today
                </span>
                {modified && Math.abs(endBalanceVsBase) >= 0.01 ? (
                  <span
                    className={cn(
                      "mono font-medium tabular-nums",
                      endBalanceVsBase >= 0 ? "text-good" : "text-bad",
                    )}
                  >
                    {signedMoney(endBalanceVsBase)}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </Panel>
      </div>

      {/* 24-Month Cash Flow Timeline Panel */}
      <Panel className="mt-4 overflow-hidden p-0 xl:mt-5">
        <div className="flex flex-col gap-3 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">
              24-month cash flow timeline
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{activeModelMeta.blurb}</p>
          </div>
          <div className={periodModeTrackClass("shrink-0 self-start sm:self-center")}>
            {(
              [
                { value: "net", label: "Net" },
                { value: "in_out", label: "In / Out" },
              ] as const
            ).map((v) => (
              <button
                key={v.value}
                type="button"
                onClick={() => persistFlowView(v.value)}
                className={periodModeBtnClass(cashFlowView === v.value, "onCard")}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <div className="px-5 py-5 sm:px-6">
          {loading || !computed ? (
            <ShimmerBlock className="h-64 w-full rounded-lg" />
          ) : (
            <CashFlowTimelineChart
              timeline={computed.timeline}
              view={cashFlowView}
              dateFormat={dateFormat}
            />
          )}
        </div>
      </Panel>

      <ProjectionAskFinn
        model={model}
        smoothOutliers={smoothOutliers}
        includeExcluded={includeExcluded}
        whatIfLabel={whatIfLabel}
      />

      {/* Balance Trajectory + Interactive What-If Grid */}
      <div className="mt-4 grid items-stretch gap-4 lg:grid-cols-2 xl:mt-5 xl:gap-5">
        {/* Left: Projected Balance Trajectory */}
        <Panel className="flex flex-col overflow-hidden p-0">
          <div className="flex flex-col gap-2 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-base font-semibold text-foreground">
              Projected balance trajectory
            </h2>
            <div className={periodModeTrackClass("shrink-0 self-start sm:self-center")}>
              {(
                [
                  { value: "netWorth", label: "Net worth" },
                  { value: "liquidCash", label: "Liquid cash" },
                ] as const
              ).map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => persistBalanceMetric(m.value)}
                  className={periodModeBtnClass(balanceMetric === m.value, "onCard")}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-1 flex-col justify-between gap-4 px-5 py-5 sm:px-6">
            {loading || !computed || !payload ? (
              <ShimmerBlock className="h-52 w-full rounded-lg" />
            ) : (
              <>
                <BalanceTrajectoryChart
                  series={computed.balances}
                  metric={balanceMetric}
                  showBaseline={modified}
                  dateFormat={dateFormat}
                />
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5 text-xs">
                  <div>
                    <p className="text-[0.6875rem] text-muted-foreground">Today: Liquid cash</p>
                    <p className="mono mt-0.5 font-semibold tabular-nums text-foreground">
                      {money(payload.balances.liquidCash)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[0.6875rem] text-muted-foreground">Today: Investments</p>
                    <p className="mono mt-0.5 font-semibold tabular-nums text-foreground">
                      {money(payload.balances.investments)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[0.6875rem] text-muted-foreground">Today: Net worth</p>
                    <p className="mono mt-0.5 font-semibold tabular-nums text-foreground">
                      {money(payload.balances.netWorth)}
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </Panel>

        {/* Right: Interactive What-If Panel */}
        <Panel className="flex flex-col overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
              <h2 className="text-base font-semibold text-foreground">What-If</h2>
            </div>
            <div className="flex flex-nowrap items-center justify-end gap-1">
              {saveState === "saving" ? (
                <span className="text-[0.6875rem] text-muted-foreground">Saving…</span>
              ) : saveState === "saved" ? (
                <span className="text-[0.6875rem] text-muted-foreground">Saved</span>
              ) : saveState === "error" ? (
                <span className="text-[0.6875rem] text-bad">Could not save</span>
              ) : null}
              <WhatIfMenu
                label={whatIfLabel}
                selected={whatIfSelected}
                saved={whatIfSaved}
                busy={scenarioBusy}
                canSave={activeNamed ? namedDirty : modified}
                canSaveAs={!!activeNamed}
                canReset={modified || !!activeSavedId}
                canDelete={!!activeNamed}
                onSelectBaseline={resetScenario}
                onSelectSaved={applyNamedScenario}
                onSave={() => {
                  if (activeSavedId) void saveActiveNamed();
                  else openSaveDialog();
                }}
                onSaveAs={() => openSaveDialog()}
                onReset={resetScenario}
                onDelete={openDeleteDialog}
              />
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-4 px-5 py-5 sm:px-6">
            {scenarioActionErr ? (
              <p className="text-xs text-bad">{scenarioActionErr}</p>
            ) : null}
            {/* Sliders */}
            <div className="space-y-3.5">
              {/* Income % */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="whatif-income-pct" className="font-medium text-foreground">
                    Income adjustment (%)
                  </label>
                  <span
                    className={cn(
                      "mono font-semibold tabular-nums",
                      scenario.incomePct > 0
                        ? "text-good"
                        : scenario.incomePct < 0
                          ? "text-bad"
                          : "text-muted-foreground",
                    )}
                  >
                    {scenario.incomePct > 0 ? `+${scenario.incomePct}%` : `${scenario.incomePct}%`}
                  </span>
                </div>
                <input
                  id="whatif-income-pct"
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={Math.max(-50, Math.min(50, scenario.incomePct))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updateScenario((prev) => ({ ...prev, incomePct: v }));
                  }}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
                />
              </div>

              {/* Monthly Income Delta ($/mo) */}
              <div className="flex items-center justify-between gap-3 text-xs">
                <label
                  htmlFor="whatif-income-delta"
                  className="font-medium text-foreground"
                >
                  Monthly income change ($/mo)
                </label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="whatif-income-delta"
                    type="text"
                    inputMode="decimal"
                    value={incomeDeltaText}
                    placeholder="0"
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[$,\s]/g, "");
                      if (!/^[+-]?\d*\.?\d{0,2}$/.test(raw)) return;
                      setIncomeDeltaText(raw);
                      if (raw === "" || raw === "-" || raw === "+" || raw === "." || raw === "-." || raw === "+.") {
                        updateScenario((prev) => ({ ...prev, incomeDeltaMonthly: 0 }));
                        return;
                      }
                      const v = Number(raw);
                      if (!Number.isFinite(v)) return;
                      updateScenario((prev) => ({ ...prev, incomeDeltaMonthly: round2(v) }));
                    }}
                    onBlur={() => {
                      setIncomeDeltaText(
                        scenario.incomeDeltaMonthly === 0
                          ? ""
                          : String(scenario.incomeDeltaMonthly),
                      );
                    }}
                    className="mono h-8 w-28 text-right text-xs tabular-nums"
                  />
                </div>
              </div>

              {/* Variable spend % */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="whatif-var-exp" className="font-medium text-foreground">
                    Variable spend adjustment (%)
                  </label>
                  <span
                    className={cn(
                      "mono font-semibold tabular-nums",
                      scenario.variableExpensePct < 0
                        ? "text-good"
                        : scenario.variableExpensePct > 0
                          ? "text-bad"
                          : "text-muted-foreground",
                    )}
                  >
                    {scenario.variableExpensePct > 0
                      ? `+${scenario.variableExpensePct}%`
                      : `${scenario.variableExpensePct}%`}
                  </span>
                </div>
                <input
                  id="whatif-var-exp"
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={Math.max(-50, Math.min(50, scenario.variableExpensePct))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updateScenario((prev) => ({ ...prev, variableExpensePct: v }));
                  }}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
                />
                <p className="text-[0.6875rem] text-muted-foreground">
                  Adjusts non-recurring spend; scheduled recurring bills stay fixed.
                </p>
              </div>

              {/* Investment growth %/yr */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="whatif-invest-return" className="font-medium text-foreground">
                    Assumed investment return (%/yr)
                  </label>
                  <span className="mono font-semibold tabular-nums text-foreground">
                    {scenario.investmentAnnualReturnPct.toFixed(1)}%
                  </span>
                </div>
                <input
                  id="whatif-invest-return"
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={Math.max(0, Math.min(15, scenario.investmentAnnualReturnPct))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updateScenario((prev) => ({ ...prev, investmentAnnualReturnPct: v }));
                  }}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
                />
                <p className="text-[0.6875rem] text-muted-foreground">
                  Compounded monthly on investment accounts in the Net worth curve (default 0%).
                </p>
              </div>
            </div>

            {/* Planned One-Off Events */}
            <div className="border-t border-border/70 pt-3.5">
              <p className="mb-2 text-xs font-medium text-foreground">
                Planned one-off events
              </p>
              <form onSubmit={addOneOff} className="space-y-1.5">
                <div className="flex flex-col gap-1.5 sm:flex-row">
                  <Input
                    value={evLabel}
                    onChange={(e) => setEvLabel(e.target.value)}
                    placeholder="Label (e.g. Vacation, Bonus)"
                    className="h-8 min-w-0 flex-1 text-xs"
                  />
                  <div className="sm:w-36 sm:shrink-0">
                    <SimpleSelect
                      value={evMonth}
                      onValueChange={setEvMonth}
                      options={monthSelectOptions}
                      placeholder="Month"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-28 shrink-0">
                    <SimpleSelect
                      value={evKind}
                      onValueChange={(v) => setEvKind(v === "income" ? "income" : "expense")}
                      options={[
                        { value: "expense", label: "Expense" },
                        { value: "income", label: "Income" },
                      ]}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={evAmount}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[$,\s]/g, "");
                      if (!/^\d*\.?\d{0,2}$/.test(raw)) return;
                      setEvAmount(raw);
                    }}
                    placeholder="Amount ($)"
                    className="mono h-8 min-w-0 flex-1 px-2.5 text-right text-xs tabular-nums"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="h-8 shrink-0 gap-1 px-3 text-xs"
                    disabled={!evLabel.trim() || !evMonth || !(Number(evAmount) > 0)}
                  >
                    <Plus className="size-3.5" />
                    Add
                  </Button>
                </div>
              </form>

              {scenario.oneOffs.length > 0 ? (
                <ul className="mt-2.5 max-h-36 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/70">
                  {scenario.oneOffs.map((ev) => {
                    const inWindow =
                      !payload || payload.projectedMonths.includes(ev.month);
                    return (
                      <li
                        key={ev.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.625rem] font-medium text-muted-foreground">
                            {formatPeriodMonth(ev.month, dateFormat)}
                          </span>
                          <span
                            className={cn(
                              "truncate font-medium",
                              inWindow ? "text-foreground" : "text-muted-foreground line-through",
                            )}
                          >
                            {ev.label}
                          </span>
                          {!inWindow ? (
                            <span className="shrink-0 text-[0.625rem] text-muted-foreground">
                              outside window
                            </span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={cn(
                              "mono font-medium tabular-nums",
                              ev.kind === "income" ? "text-good" : "text-bad",
                            )}
                          >
                            {ev.kind === "income"
                              ? `+${money(ev.amount)}`
                              : `-${money(ev.amount)}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeOneOff(ev.id)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={`Remove ${ev.label}`}
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-[0.6875rem] text-muted-foreground">
                  Add upcoming trips, bonuses, tax bills, or major purchases to see their exact impact.
                </p>
              )}
            </div>
          </div>
        </Panel>
      </div>

      {/* Category Breakdown Panel */}
      <Panel className="mt-4 overflow-hidden p-0 xl:mt-5">
        <div className="flex flex-col gap-3 border-b border-border/80 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-foreground">Category breakdown</h2>
            <div className={periodModeTrackClass()}>
              {(
                [
                  { value: "expense", label: "Expenses" },
                  { value: "income", label: "Income" },
                ] as const
              ).map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setCatTab(t.value)}
                  className={periodModeBtnClass(catTab === t.value)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <SimpleSelect
              value={catSort}
              onValueChange={(v) => setCatSort(v as CatSort)}
              options={CAT_SORT_OPTIONS}
              className="h-8 w-[8.5rem] text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-[minmax(0,1.6fr)_6.5rem_6.5rem_6.5rem_7.5rem_5.5rem] items-center gap-3 border-b border-border bg-muted/35 px-5 py-2 text-[0.6875rem] font-medium text-muted-foreground">
              <span>Category</span>
              <span className="text-right">Last 12M</span>
              <span className="text-right">Trailing / mo</span>
              <span className="text-right">{catTab === "expense" ? "Budget / mo" : "Recurring"}</span>
              <span className="text-right">Projected 12M</span>
              <span className="text-right">Share</span>
            </div>

            {loading || !computed ? (
              <div className="space-y-2 p-5">
                {Array.from({ length: 6 }).map((_, i) => (
                  <ShimmerBlock key={i} className="h-9 w-full rounded-lg" />
                ))}
              </div>
            ) : categoryRows.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                No {catTab === "expense" ? "expense" : "income"} category history in the trailing
                12 completed months.
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {categoryRows.map((row) => {
                  const overBudget =
                    catTab === "expense" &&
                    row.monthlyBudget > 0 &&
                    row.projectedMonthlyAvg > row.monthlyBudget * 1.005;
                  return (
                    <Link
                      key={row.id}
                      href={`/categories?id=${row.id}`}
                      className="finn-table-row grid grid-cols-[minmax(0,1.6fr)_6.5rem_6.5rem_6.5rem_7.5rem_5.5rem] items-center gap-3 px-5 text-sm transition-colors hover:bg-muted/40"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="size-2 shrink-0 rounded-full ring-1 ring-black/10"
                          style={{ background: row.color || DEFAULT_TAG_COLOR }}
                          aria-hidden
                        />
                        <span className="truncate font-medium">
                          {row.icon} {row.name}
                        </span>
                        {row.hasRecurrings ? (
                          <span
                            title="Includes scheduled recurring items"
                            className="inline-flex shrink-0 items-center text-muted-foreground"
                          >
                            <Repeat className="size-3" />
                          </span>
                        ) : null}
                        {row.excluded ? (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground">
                            excluded
                          </span>
                        ) : null}
                      </span>

                      <span className="mono text-right text-xs tabular-nums text-muted-foreground">
                        {money(row.trailingTotal)}
                      </span>

                      <span className="mono text-right text-xs tabular-nums text-muted-foreground">
                        {money(row.trailingMonthlyAvg)}
                      </span>

                      <span className="mono text-right text-xs tabular-nums text-muted-foreground">
                        {catTab === "expense"
                          ? row.monthlyBudget > 0
                            ? money(row.monthlyBudget)
                            : "-"
                          : row.hasRecurrings
                            ? "Yes"
                            : "-"}
                      </span>

                      <span className="text-right">
                        <span
                          className={cn(
                            "mono block text-xs font-semibold tabular-nums",
                            overBudget
                              ? "text-bad"
                              : catTab === "income"
                                ? "text-good"
                                : "text-foreground",
                          )}
                        >
                          {money(row.projectedAnnual)}
                        </span>
                        <span className="mono block text-[0.625rem] tabular-nums text-muted-foreground">
                          {money(row.projectedMonthlyAvg)}/mo
                        </span>
                      </span>

                      <span className="flex items-center justify-end gap-1.5">
                        <span className="hidden h-1.5 w-8 overflow-hidden rounded-full bg-muted sm:inline-block">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${Math.min(100, row.sharePct)}%`,
                              background: row.color || DEFAULT_TAG_COLOR,
                            }}
                          />
                        </span>
                        <span className="mono w-9 text-right text-xs tabular-nums text-muted-foreground">
                          {row.sharePct.toFixed(0)}%
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Panel>

      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save what-if</DialogTitle>
            <DialogDescription>
              Saved what-ifs stay in the Finn database and can be loaded from the menu.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="whatif-name" className="text-xs font-medium text-foreground">
              Name
            </label>
            <Input
              id="whatif-name"
              value={scenarioNameDraft}
              maxLength={PROJECTION_SCENARIO_NAME_MAX}
              onChange={(e) => setScenarioNameDraft(e.target.value)}
              placeholder="e.g. Raise + tighter dining"
              className="h-9"
              autoFocus
            />
            {scenarioActionErr ? (
              <p className="text-xs text-bad">{scenarioActionErr}</p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSaveDialogOpen(false)}
              disabled={scenarioBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void saveNamedScenario()}
              disabled={scenarioBusy || !sanitizeScenarioName(scenarioNameDraft)}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {activeNamed ? `Delete ${activeNamed.name}?` : "Delete what-if?"}
            </DialogTitle>
            <DialogDescription>
              This removes the saved what-if from Finn. These saved values will be deleted.
            </DialogDescription>
          </DialogHeader>
          {activeNamed ? (
            <div className="space-y-3">
              <dl className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70 text-xs">
                <DeleteRow label="Name" value={activeNamed.name} />
                <DeleteRow
                  label="Income adjustment"
                  value={
                    activeNamed.scenario.incomePct > 0
                      ? `+${activeNamed.scenario.incomePct}%`
                      : `${activeNamed.scenario.incomePct}%`
                  }
                />
                <DeleteRow
                  label="Monthly income change"
                  value={
                    activeNamed.scenario.incomeDeltaMonthly === 0
                      ? money(0)
                      : `${activeNamed.scenario.incomeDeltaMonthly > 0 ? "+" : "-"}${money(Math.abs(activeNamed.scenario.incomeDeltaMonthly))}`
                  }
                />
                <DeleteRow
                  label="Variable spend"
                  value={
                    activeNamed.scenario.variableExpensePct > 0
                      ? `+${activeNamed.scenario.variableExpensePct}%`
                      : `${activeNamed.scenario.variableExpensePct}%`
                  }
                />
                <DeleteRow
                  label="Investment return"
                  value={`${activeNamed.scenario.investmentAnnualReturnPct.toFixed(1)}%`}
                />
              </dl>
              <div>
                <p className="mb-1.5 text-xs font-medium text-foreground">
                  Planned one-off events
                </p>
                {activeNamed.scenario.oneOffs.length > 0 ? (
                  <ul className="max-h-36 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/70">
                    {activeNamed.scenario.oneOffs.map((ev) => (
                      <li
                        key={ev.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.625rem] font-medium text-muted-foreground">
                            {formatPeriodMonth(ev.month, dateFormat)}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {ev.label}
                          </span>
                        </div>
                        <span
                          className={cn(
                            "mono shrink-0 font-medium tabular-nums",
                            ev.kind === "income" ? "text-good" : "text-bad",
                          )}
                        >
                          {ev.kind === "income"
                            ? `+${money(ev.amount)}`
                            : `-${money(ev.amount)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">No planned one-offs</p>
                )}
              </div>
              {namedDirty ? (
                <p className="text-xs text-muted-foreground">
                  Unsaved edits on this page will stay, and the menu will show Unsaved.
                </p>
              ) : null}
            </div>
          ) : null}
          {scenarioActionErr ? (
            <p className="text-xs text-bad">{scenarioActionErr}</p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={scenarioBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void deleteNamedScenario()}
              disabled={scenarioBusy || !activeNamed}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

function DeleteRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-medium text-foreground">{value}</dd>
    </div>
  );
}
