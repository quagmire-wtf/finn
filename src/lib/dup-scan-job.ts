import { getDb } from "@/lib/db";
import {
  dropStaleDuplicateFindings,
  findDuplicateGroups,
  hydrateFindingsForAiBatch,
  invalidatePossibleDuplicateCache,
  isDupAiEnabled,
  listPersistedDuplicateGroups,
  reconcileLooseFindings,
  type DuplicateGroup,
  type DuplicateRescanResult,
  verifyFindingWithAi,
} from "@/lib/tx-dedupe";

/** AI verifies this many groups per batch; the job loops until the pending queue is empty. */
const AI_BATCH_SIZE = 100;

export type DupScanProgress = {
  status: "idle" | "running" | "done" | "error";
  phase: "idle" | "loose" | "ai" | "done";
  /** Loose groups found this run. */
  looseGroups: number;
  /** AI candidates queued this run (full pending queue at AI start). */
  aiTotal: number;
  /** AI groups finished (confirmed + rejected + error). */
  aiCompleted: number;
  aiConfirmed: number;
  aiRejected: number;
  aiErrors: number;
  /** Still waiting in this run. */
  aiPending: number;
  /** Unreviewed remaining after this run finishes (should be 0 when AI drains). */
  aiRemaining: number;
  aiEnabled: boolean;
  message: string;
  error: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
};

type JobState = DupScanProgress & { running: boolean };

const globalForDupScan = globalThis as unknown as {
  __finnDupScan?: JobState;
};

function blankProgress(partial?: Partial<DupScanProgress>): DupScanProgress {
  return {
    status: "idle",
    phase: "idle",
    looseGroups: 0,
    aiTotal: 0,
    aiCompleted: 0,
    aiConfirmed: 0,
    aiRejected: 0,
    aiErrors: 0,
    aiPending: 0,
    aiRemaining: 0,
    aiEnabled: isDupAiEnabled(),
    message: "",
    error: null,
    startedAt: null,
    finishedAt: null,
    updatedAt: Date.now(),
    ...partial,
  };
}

function state(): JobState {
  if (!globalForDupScan.__finnDupScan) {
    globalForDupScan.__finnDupScan = { ...blankProgress(), running: false };
  }
  return globalForDupScan.__finnDupScan;
}

function publish(patch: Partial<DupScanProgress>) {
  const s = state();
  Object.assign(s, patch, { updatedAt: Date.now() });
}

export function getDupScanProgress(): DupScanProgress {
  const s = state();
  return {
    status: s.status,
    phase: s.phase,
    looseGroups: s.looseGroups,
    aiTotal: s.aiTotal,
    aiCompleted: s.aiCompleted,
    aiConfirmed: s.aiConfirmed,
    aiRejected: s.aiRejected,
    aiErrors: s.aiErrors,
    aiPending: s.aiPending,
    aiRemaining: s.aiRemaining,
    aiEnabled: s.aiEnabled,
    message: s.message,
    error: s.error,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    updatedAt: s.updatedAt,
  };
}

export function isDupScanRunning() {
  return state().running;
}

async function runJob() {
  const s = state();
  const aiEnabled = isDupAiEnabled();
  publish({
    status: "running",
    phase: "loose",
    aiEnabled,
    message: "Finding loose matches…",
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    looseGroups: 0,
    aiTotal: 0,
    aiCompleted: 0,
    aiConfirmed: 0,
    aiRejected: 0,
    aiErrors: 0,
    aiPending: 0,
    aiRemaining: 0,
  });

  try {
    const loose = findDuplicateGroups(10_000);
    reconcileLooseFindings(loose.groups);
    dropStaleDuplicateFindings();
    publish({
      phase: aiEnabled ? "ai" : "done",
      looseGroups: loose.groupCount,
      message: aiEnabled
        ? `Loose pass done (${loose.groupCount} groups). Verifying with AI…`
        : `Loose pass done (${loose.groupCount} groups).`,
    });

    let aiChecked = 0;
    let aiConfirmed = 0;
    let aiRejected = 0;
    let aiErrors = 0;
    let aiTotal = 0;

    if (aiEnabled) {
      const attempted = new Set<number>();
      const update = getDb().prepare(
        `UPDATE ledger.duplicate_findings
         SET ai_status = ?, ai_at = ?, ai_reason = ?, ai_model = ?
         WHERE id = ?`,
      );

      // Drain unreviewed/error findings in batches; never retry the same id in this job
      // (errors stay error until a later Re-scan).
      for (;;) {
        const { pending, hydrated } = hydrateFindingsForAiBatch(AI_BATCH_SIZE, attempted);
        if (!pending.length) break;

        if (aiTotal === 0) {
          aiTotal = pending.length;
          publish({
            aiTotal,
            aiPending: aiTotal,
            aiRemaining: Math.max(0, aiTotal - Math.min(aiTotal, AI_BATCH_SIZE)),
            message: `Verifying 0 / ${aiTotal} with AI…`,
          });
        } else if (aiChecked + pending.length > aiTotal) {
          aiTotal = aiChecked + pending.length;
        }

        const byFindingId = new Map(
          hydrated.filter((g) => g.findingId != null).map((g) => [g.findingId!, g]),
        );

        for (const finding of pending.slice(0, AI_BATCH_SIZE)) {
          attempted.add(finding.id);
          const group = byFindingId.get(finding.id);
          if (!group) {
            update.run("error", Date.now(), "Members missing or deleted.", null, finding.id);
            aiErrors += 1;
            aiChecked += 1;
          } else {
            try {
              const result = await verifyFindingWithAi(group);
              update.run(result.status, Date.now(), result.reason, result.model, finding.id);
              if (result.status === "confirmed") aiConfirmed += 1;
              else aiRejected += 1;
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              update.run("error", Date.now(), msg.slice(0, 280), null, finding.id);
              aiErrors += 1;
            }
            aiChecked += 1;
          }
          publish({
            aiTotal,
            aiCompleted: aiChecked,
            aiConfirmed,
            aiRejected,
            aiErrors,
            aiPending: Math.max(0, aiTotal - aiChecked),
            aiRemaining: Math.max(0, aiTotal - aiChecked),
            message: `Verifying ${aiChecked} / ${aiTotal} with AI…`,
          });
        }
      }
      invalidatePossibleDuplicateCache();
    }

    const listed = listPersistedDuplicateGroups(500);
    publish({
      status: "done",
      phase: "done",
      finishedAt: Date.now(),
      looseGroups: loose.groupCount,
      aiTotal,
      aiCompleted: aiChecked,
      aiConfirmed,
      aiRejected,
      aiErrors,
      aiPending: 0,
      aiRemaining: 0,
      message: aiEnabled
        ? `Done · ${listed.groupCount} groups · AI ${aiConfirmed} confirmed / ${aiRejected} rejected`
        : `Done · ${listed.groupCount} groups`,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    publish({
      status: "error",
      phase: "done",
      finishedAt: Date.now(),
      error: msg,
      message: "Scan failed.",
    });
  } finally {
    s.running = false;
  }
}

/** Start a background rescan if idle. Returns current progress snapshot. */
export function startDupScanJob(): DupScanProgress {
  const s = state();
  if (s.running) return getDupScanProgress();
  s.running = true;
  void runJob();
  return getDupScanProgress();
}

/** Snapshot used when a synchronous rescan finishes (legacy path). */
export function resultFromProgress(
  listed: {
    groups: DuplicateGroup[];
    groupCount: number;
    extraCount: number;
    truncated: boolean;
  },
  progress: DupScanProgress,
): DuplicateRescanResult {
  return {
    ...listed,
    aiEnabled: progress.aiEnabled,
    looseGroups: progress.looseGroups,
    aiChecked: progress.aiCompleted,
    aiConfirmed: progress.aiConfirmed,
    aiRejected: progress.aiRejected,
    aiErrors: progress.aiErrors,
    aiRemaining: progress.aiRemaining,
    aiCap: AI_BATCH_SIZE,
  };
}
