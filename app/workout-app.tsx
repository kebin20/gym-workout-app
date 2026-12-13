'use client';

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from 'react';
import {
  AlertCircle,
  Activity,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  Clock3,
  Download,
  Dumbbell,
  FileSpreadsheet,
  Focus,
  History,
  Home,
  Loader2,
  LockKeyhole,
  Medal,
  Minus,
  NotebookPen,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  Target,
  TrendingUp,
  TreePalm,
  UnlockKeyhole,
  Upload,
} from 'lucide-react';
import { appVersion, brandMarkHref, notificationIconHref } from './app-release';
import RestTimer, { type RestTimerHandle } from './rest-timer';
import { ProgrammeToolsMenu } from './programme-tools-menu';
import {
  hasPendingOutbox,
  outboxStorageIssue,
  confirmOutboxResponse,
} from '@/lib/workout-outbox';
import { workoutContent } from '@/lib/workout-types';
import { undoWorkoutPayload } from '@/lib/workout-undo';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  exerciseNameMatches,
  formatSet,
  isTimedEntry,
} from '@/lib/exercise-identity';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  phaseForWeek,
  storageWeekForPhase,
  previousTrainingWeek,
  nextTrainingWeek,
  phaseWeekOptions,
  prefersPhaseTwo,
} from '@/lib/training-weeks';
import { Input, Textarea } from '@/components/liftline-form-controls';
import { WorkoutSetCard } from './workout-set-card';
import {
  days,
  displayWeekNumber,
  routineForWeek,
  targetLabel,
  workingSetsForWeek,
  type RoutineExercise,
  type TrainingDay,
} from '@/lib/routine';
import {
  planForSession,
  indexByWeek,
  workoutDraftKey,
  correctedSessionExercise,
  type PlannedExercise,
} from '@/lib/session-plan';
import { correctedExerciseName } from '@/lib/routine';
import type {
  BackupSummary,
  SheetImportPreview,
  DataActionContext,
  DataActionName,
} from './workout-data-actions';
import { pendingHoliday, syncHolidayQueue } from '@/lib/holiday-sync';
import { deviceRecoverySnapshot } from '@/lib/device-recovery';
import {
  programmeOutboxKey,
  overlayProgrammeRecords,
} from '@/lib/programme-client';
import {
  personalRecordsFor,
  totalPersonalRecords,
} from '@/lib/workout-metrics';
import { findStartupWeek } from '@/lib/startup-week';
import { latestDraftKey } from '@/lib/exercise-drafts';
import { isBundledApp } from '@/lib/client-runtime';
import {
  expandHistory,
  storeHistory,
  storageWarningEvent,
  warnStorage,
  type HistorySnapshot,
} from '@/lib/history-storage';
import { retainInstalledStorage } from '@/lib/startup-storage';
import { observeWorkoutLoggerReady } from '@/lib/startup-readiness';
import { markStartup } from '@/lib/startup-timing';
import { formatWorkoutDate } from '@/lib/workout-date';
import { createWorkoutRefreshCoordinator } from '@/lib/workout-refresh';
import {
  workoutDraftBase,
  workoutSaveTimestamp,
} from '@/lib/workout-draft-base';
import { sessionProgress } from '@/lib/session-progress';
import { dayPresentation } from '@/lib/day-presentation';
import ExerciseDraftBoundary, {
  type DraftStatus,
} from './exercise-draft-boundary';
import { useOutboxRetry } from './use-outbox-retry';
import { useOutboxSnapshot } from './use-outbox-snapshot';
import type { SaveHistoryEdit } from './history-edit-dialog';
import { validateWorkoutNumbers } from '@/lib/workout-validation';
import {
  removeLastDraftSet,
  restoreRemovedDraftSet,
  stepWorkoutSetValue,
  updateWorkoutSet,
} from '@/lib/workout-set-safeguards';
import {
  acknowledgeOutbox,
  blockOutbox,
  discardOutboxRevision,
  setAsideBlocked,
  enqueueOutbox,
  migrateWorkoutOutbox,
  readOutbox,
  retryableStatus,
  singleFlight,
  type OutboxItem,
} from '@/lib/workout-outbox';
import type {
  SessionExercise,
  WorkoutEntry,
  SetRirValues,
} from '@/lib/workout-types';
import type { ProgramSchedule } from './training-tools-dialog';

type View = 'today' | 'plan' | 'progress' | 'nutrition' | 'guide';
markStartup('app-module');
type TrainingTool = 'schedule' | 'readiness' | 'calculator' | 'metrics';

type Draft = {
  expectedUpdatedAt?: string | null;
  sets: { weight: string; reps: string; done: boolean; rir: string }[];
  rir: string;
  notes: string;
};

type SheetSyncResult = {
  ok: boolean;
  configured: boolean;
  synced: number;
  message?: string;
  syncedAt?: string | null;
};

type WorkoutPayload = SetRirValues & {
  expectedExercise?: string;
  expectedUpdatedAt?: string | null;
  programmeId?: string;
  week: number;
  day: TrainingDay;
  exerciseOrder: number;
  set1Weight: number | null;
  set1Reps: number | null;
  set2Weight: number | null;
  set2Reps: number | null;
  set3Weight: number | null;
  set3Reps: number | null;
  set4Weight: number | null;
  set4Reps: number | null;
  set5Weight: number | null;
  set5Reps: number | null;
  setCount: number;
  rir: number | null;
  notes: string;
  completed: boolean;
  completedAt: string;
  clientUpdatedAt: string;
};

type PendingWorkout = OutboxItem<WorkoutEntry> & { payload: WorkoutPayload };

const workoutCacheKey = 'liftline.workout-entries.v1';
const sessionExerciseCacheKey = 'liftline.session-exercises.v1';
const scheduleCacheKey = 'liftline.programme-schedule.v1';
const setNumbers = [1, 2, 3, 4, 5] as const;
const emptyDraft: Draft = {
  sets: Array.from({ length: 5 }, () => ({
    weight: '',
    reps: '',
    rir: '',
    done: false,
  })),
  rir: '',
  notes: '',
};

function normaliseWorkoutEntries(entries: WorkoutEntry[]) {
  return entries.map((entry) => ({
    ...entry,
    exercise: correctedExerciseName(
      entry.week,
      entry.day,
      entry.exerciseOrder,
      entry.exercise,
    ),
    completed: Boolean(entry.completed),
  }));
}

function normaliseSessionExercises(exercises: SessionExercise[]) {
  return exercises.map((exercise) => ({
    ...correctedSessionExercise(exercise),
    skipped: Boolean(exercise.skipped),
    custom: Boolean(exercise.custom),
  }));
}

function readCachedWorkoutEntries(): HistorySnapshot | null {
  try {
    const cached = window.localStorage.getItem(workoutCacheKey);
    if (!cached) return null;
    const parsed = JSON.parse(cached) as {
      entries?: WorkoutEntry[];
      resumeWeek?: number;
      totalRows?: number;
      cachedAt?: number;
      syncedAt?: string;
      programmeId?: string;
    };
    if (!Array.isArray(parsed.entries)) return null;
    // Older releases could cache an unconfirmed completion. Recover pending
    // rows independently from the durable outbox and request a full snapshot.
    const entries = parsed.entries.filter((entry) => !entry.offlinePending);
    return {
      entries: normaliseWorkoutEntries(entries),
      cachedAt: parsed.cachedAt ?? 0,
      resumeWeek: parsed.resumeWeek,
      totalRows: parsed.totalRows,
      programmeId: parsed.programmeId ?? 'initial',
      syncedAt:
        !parsed.resumeWeek &&
        entries.length === parsed.entries.length &&
        typeof parsed.syncedAt === 'string'
          ? parsed.syncedAt
          : null,
    };
  } catch {
    return null;
  }
}

function cacheWorkoutEntries(
  entries: WorkoutEntry[],
  syncedAt: string | undefined,
  programmeId: string,
) {
  // UI state may contain an optimistic replacement over a server row. Leave
  // the last confirmed snapshot intact until a server read can replace it.
  if (entries.some((entry) => entry.offlinePending)) return;
  // A local patch must never inherit a cursor from a different tab.
  const snapshot = {
    entries,
    programmeId,
    cachedAt: Date.now(),
    syncedAt: syncedAt ?? null,
  };
  if (entries.length < 400) {
    storeHistory(snapshot);
    return;
  }
  const plan = readCachedSessionExercises();
  const phaseTwo =
    prefersPhaseTwo(entries, programmeId) &&
    weeklySummariesForPhase(entries, plan, 1).every((w) => w.sessions === 3);
  const resume = startupSessionForWeek(
    entries,
    plan,
    scheduledWeekForToday(readCachedSchedule() ?? defaultSchedule, phaseTwo),
  );
  storeHistory(snapshot, resume.week);
}

function readCachedSessionExercises(): SessionExercise[] {
  try {
    const value = window.localStorage.getItem(sessionExerciseCacheKey);
    return value
      ? normaliseSessionExercises(JSON.parse(value) as SessionExercise[])
      : [];
  } catch {
    return [];
  }
}

function cacheSessionExercises(exercises: SessionExercise[]) {
  try {
    window.localStorage.setItem(
      sessionExerciseCacheKey,
      JSON.stringify(exercises),
    );
  } catch {
    warnStorage(
      'Your plan could not be cached. Stay online to see the latest session changes.',
    );
  }
}

function readCachedSchedule(): ProgramSchedule | null {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(scheduleCacheKey) ?? 'null',
    );
    const validDate = (date: unknown) =>
      typeof date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date));
    return value &&
      validDate(value.phase1StartDate) &&
      validDate(value.phase2StartDate)
      ? value
      : null;
  } catch {
    return null;
  }
}

function cacheSchedule(schedule: ProgramSchedule) {
  try {
    window.localStorage.setItem(scheduleCacheKey, JSON.stringify(schedule));
  } catch {
    /* Server settings remain authoritative. */
  }
}

function resumeDraftIndex(
  plan: PlannedExercise[],
  week: number,
  day: TrainingDay,
  entries: WorkoutEntry[],
  programmeId = 'initial',
) {
  try {
    const key = latestDraftKey(
      `workout:${programmeId === 'initial' ? '' : programmeId + ':'}${week}:${day}:`,
      window.localStorage,
    );
    const draft = plan.findIndex(
      (item) =>
        !item.skipped && key === workoutDraftKey(week, day, item, programmeId),
    );
    if (draft >= 0) return draft;
  } catch {
    // Saved workouts also support resuming when device storage is unavailable.
  }
  const completed = new Set(
    entries
      .filter(
        (entry) => entry.week === week && entry.day === day && entry.completed,
      )
      .map((entry) => entry.exerciseOrder),
  );
  const next = plan.findIndex(
    (item) => !item.skipped && !completed.has(item.order),
  );
  return next >= 0
    ? next
    : Math.max(
        0,
        plan.findIndex((item) => !item.skipped),
      );
}

function readPendingWorkouts(): PendingWorkout[] {
  try {
    migrateWorkoutOutbox(window.localStorage, (raw) => {
      const payload = raw as WorkoutPayload;
      const exercise = routineForWeek(payload.week).find(
        (item) =>
          item.day === payload.day && item.order === payload.exerciseOrder,
      );
      return optimisticEntry(payload, {
        ...exercise,
        name: exercise?.name ?? 'Exercise',
        custom: false,
      } as PlannedExercise);
    });
    return (
      readOutbox<WorkoutEntry>(
        'workout',
        window.localStorage,
      ) as PendingWorkout[]
    ).map((pending) => ({
      ...pending,
      record: {
        ...pending.record,
        exercise: correctedExerciseName(
          pending.record.week,
          pending.record.day,
          pending.record.exerciseOrder,
          pending.record.exercise,
        ),
      },
    }));
  } catch {
    return [];
  }
}

function workoutKey(value: {
  week: number;
  day: TrainingDay;
  exerciseOrder: number;
}) {
  return `${value.week}|${value.day}|${value.exerciseOrder}`;
}

function programmeOverlay(
  entries: WorkoutEntry[],
  pending: PendingWorkout[],
  programmeId: string,
) {
  return overlayProgrammeRecords(entries, pending, programmeId);
}

function optimisticEntry(
  payload: WorkoutPayload,
  exercise: PlannedExercise,
): WorkoutEntry {
  return {
    week: payload.week,
    day: payload.day,
    exerciseOrder: payload.exerciseOrder,
    exercise: exercise.name,
    target: targetLabel(exercise),
    set1Weight: payload.set1Weight,
    set1Reps: payload.set1Reps,
    set2Weight: payload.set2Weight,
    set2Reps: payload.set2Reps,
    set3Weight: payload.set3Weight,
    set3Reps: payload.set3Reps,
    set4Weight: payload.set4Weight,
    set4Reps: payload.set4Reps,
    set5Weight: payload.set5Weight,
    set5Reps: payload.set5Reps,
    setCount: payload.setCount,
    rir: payload.rir,
    set1Rir: payload.set1Rir,
    set2Rir: payload.set2Rir,
    set3Rir: payload.set3Rir,
    set4Rir: payload.set4Rir,
    set5Rir: payload.set5Rir,
    notes: payload.notes,
    completed: payload.completed,
    completedAt: payload.completedAt,
    updatedAt: payload.clientUpdatedAt,
    syncStatus:
      exercise.custom || payload.week > 12 ? 'not_applicable' : 'pending',
    sheetSyncedAt: null,
    syncError: null,
    offlinePending: true,
  };
}

function replaceWorkoutEntry(entries: WorkoutEntry[], saved: WorkoutEntry) {
  return [
    ...entries.filter((entry) => workoutKey(entry) !== workoutKey(saved)),
    saved,
  ];
}

function mergeWorkoutEntries(
  current: WorkoutEntry[],
  incoming: WorkoutEntry[],
) {
  const merged = new Map(current.map((entry) => [workoutKey(entry), entry]));
  incoming.forEach((entry) => merged.set(workoutKey(entry), entry));
  return [...merged.values()].sort(
    (left, right) =>
      left.week - right.week ||
      left.day.localeCompare(right.day) ||
      left.exerciseOrder - right.exerciseOrder,
  );
}

const ProgressView = lazy(() => import('./progress-view'));
const ExerciseDemoDialog = lazy(() => import('./exercise-demo-dialog'));
const TrainingToolsDialog = lazy(() => import('./training-tools-dialog'));
const DataManagementDialogs = lazy(() => import('./data-management-dialogs'));
const HolidayWorkout = lazy(() => import('./holiday-workout'));
const NutritionView = lazy(() => import('./nutrition-view'));
const TrainingGuideView = lazy(() => import('./training-guide-view'));
const PlanView = lazy(() => import('./plan-view'));
const ProgrammeManager = lazy(() => import('./programme-manager'));
const ProgramEditorDialog = lazy(() =>
  import('./workout-session-dialogs').then((module) => ({
    default: module.ProgramEditorDialog,
  })),
);
const SessionSummaryDialog = lazy(() =>
  import('./workout-session-dialogs').then((module) => ({
    default: module.SessionSummaryDialog,
  })),
);
const PersonalRecordDialog = lazy(() =>
  import('./workout-session-dialogs').then((module) => ({
    default: module.PersonalRecordDialog,
  })),
);
const Dialog = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.Dialog,
  })),
);
const DialogContent = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.DialogContent,
  })),
);
const DialogDescription = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.DialogDescription,
  })),
);
const DialogFooter = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.DialogFooter,
  })),
);
const DialogHeader = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.DialogHeader,
  })),
);
const DialogTitle = lazy(() =>
  import('@/components/ui/dialog').then((module) => ({
    default: module.DialogTitle,
  })),
);

const defaultSchedule: ProgramSchedule = {
  phase1StartDate: '2026-08-26',
  phase2StartDate: '2026-11-18',
};

function weekRange(startDate: string, offset: number) {
  const start = new Date(`${startDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + offset * 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()))
    return 'Date unavailable';
  const month = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${month.format(start)} ${start.getUTCDate()}–${month.format(end)} ${end.getUTCDate()}`;
}

function scheduledWeekForToday(
  schedule: ProgramSchedule,
  phaseTwoSelected: boolean,
  now = new Date(),
) {
  const dateParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(dateParts.find((part) => part.type === type)?.value);
  const today = Date.UTC(value('year'), value('month') - 1, value('day'));
  const phaseOneStart = Date.parse(`${schedule.phase1StartDate}T00:00:00Z`);
  const phaseTwoStart = Date.parse(`${schedule.phase2StartDate}T00:00:00Z`);
  const weekFrom = (start: number) =>
    Math.floor((today - start) / (7 * 24 * 60 * 60 * 1000));

  if (phaseTwoSelected && Number.isFinite(phaseTwoStart)) {
    return Math.min(24, Math.max(13, 13 + weekFrom(phaseTwoStart)));
  }

  if (!Number.isFinite(phaseOneStart)) return 1;
  return storageWeekForPhase(1, Math.max(1, 1 + weekFrom(phaseOneStart)));
}

const trainingTips = [
  {
    title: 'Ramp in gradually',
    body: 'Weeks 1–2 use two working sets for most exercises at RIR ~3. Weeks 3–4 build toward the full routine.',
  },
  {
    title: 'Make every rep repeatable',
    body: 'Use the same setup and range of motion on each rep. Consistency makes your progress easier to judge.',
  },
  {
    title: 'Rest with purpose',
    body: 'Take 2–3 minutes after demanding compound lifts. Shorter rests are usually enough for smaller isolation exercises.',
  },
  {
    title: 'Technique comes first',
    body: 'If your form changes noticeably, reduce the load or end the set. Clean repetitions are more valuable than forced ones.',
  },
  {
    title: 'Control the lowering phase',
    body: 'Lower the weight under control instead of letting it drop. Stay smooth, then drive through the working muscles.',
  },
  {
    title: 'Progress in small steps',
    body: 'Once you reach the top of the rep range with clean form and 1–2 RIR, add the smallest practical amount of weight.',
  },
  {
    title: 'Warm up specifically',
    body: 'Before your first major lift, perform a few lighter sets that gradually approach your working weight without causing fatigue.',
  },
  {
    title: 'Brace before you move',
    body: 'Take a breath and gently tighten your trunk before each demanding rep to create a stable base for the lift.',
  },
  {
    title: 'Recovery drives progress',
    body: 'Training provides the stimulus; sleep, food, hydration, and easier days give your body the chance to adapt.',
  },
  {
    title: 'Track more than load',
    body: 'Reps, RIR, range of motion, and technique all show progress—even when the weight on the machine stays the same.',
  },
  {
    title: 'Use pain as a stop signal',
    body: 'Muscle effort is expected, but sharp or unusual joint pain is not. Stop the movement and reassess your setup.',
  },
] as const;

const phase2TrainingTips = [
  {
    title: 'Use double progression',
    body: 'Keep the load while building reps inside the range. Add the smallest practical increment once every set reaches the top with stable technique and target RIR.',
  },
  {
    title: 'Build free-weight skill gradually',
    body: 'Start with about one major free-weight movement per session, conservative loads, and repeatable technique before adding more exposure.',
  },
  {
    title: 'Warm up for the first compound',
    body: 'Use 2–4 ramp sets before the first major lift. Later exercises usually need only 0–2 quick warm-up sets.',
  },
  {
    title: 'Keep compounds shy of failure',
    body: 'Most primary compounds belong around 1–3 RIR. End the set when technique changes significantly, even if another rough rep is possible.',
  },
  {
    title: 'Watch accumulated fatigue',
    body: 'If performance drops for two sessions alongside poor sleep, soreness, or joint discomfort, reduce accessory work first and consider a deload if it persists.',
  },
  {
    title: 'Fit cardio around recovery',
    body: 'Use 1–2 conversational incline sessions of 20–40 minutes and avoid hard hill work immediately before a lower-body-heavy day.',
  },
] as const;

function numberOrNull(value: string) {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function entryVolume(entry: WorkoutEntry) {
  if (isTimedEntry(entry)) return 0;
  return setNumbers.reduce((sum, set) => {
    const weight = entry[`set${set}Weight`];
    const reps = entry[`set${set}Reps`];
    return sum + (weight ?? 0) * (reps ?? 0);
  }, 0);
}

function draftFromEntry(entry?: WorkoutEntry): Draft {
  if (!entry) return structuredClone(emptyDraft);
  return {
    sets: setNumbers.map((set) => {
      const weight = entry[`set${set}Weight`];
      const reps = entry[`set${set}Reps`];
      return {
        weight: weight == null ? '' : String(weight),
        reps: reps == null ? '' : String(reps),
        rir: entry[`set${set}Rir`] == null ? '' : String(entry[`set${set}Rir`]),
        done: reps != null,
      };
    }),
    rir: entry.rir == null ? '' : String(entry.rir),
    notes: entry.notes ?? '',
  };
}

function progressionAdvice(
  exercise: RoutineExercise,
  draft: Draft,
  activeSets: number,
) {
  const reps = draft.sets
    .slice(0, activeSets)
    .map((set) => numberOrNull(set.reps));
  if (reps.some((value) => value == null))
    return 'Complete the working sets for guidance';
  const efforts = draft.sets
    .slice(0, activeSets)
    .map((set) => numberOrNull(set.rir));
  const hasPerSetEffort = efforts.some((effort) => effort !== null);
  if (hasPerSetEffort && efforts.some((effort) => effort === null))
    return 'Log RIR for each working set for guidance';
  const rir = hasPerSetEffort
    ? Math.max(...(efforts as number[]))
    : numberOrNull(draft.rir);
  if (rir == null) return 'Log RIR for progression guidance';
  const numbers = exercise.repRange.match(/\d+/g)?.map(Number) ?? [];
  const top = numbers[1] ?? numbers[0] ?? 0;
  if (reps.every((value) => (value ?? 0) >= top) && rir <= 2) {
    return exercise.name === 'Plank'
      ? 'Increase difficulty next time'
      : 'Increase load next time';
  }
  return exercise.name === 'Plank' ? 'Keep building' : 'Keep this load';
}

function loggedSets(entry: WorkoutEntry) {
  return setNumbers.flatMap((set) => {
    const weight = entry[`set${set}Weight`];
    const reps = entry[`set${set}Reps`];
    if (reps == null) return [];
    return [{ set, weight, reps }];
  });
}

function weeklySummariesForPhase(
  entries: WorkoutEntry[],
  sessionExercises: SessionExercise[],
  startWeek: number,
  storageWeeks = Array.from({ length: 12 }, (_, index) => startWeek + index),
) {
  const byWeek = indexByWeek(entries.filter((entry) => entry.completed));
  const plans = indexByWeek(sessionExercises);
  return storageWeeks.map((storageWeek) => {
    const weekEntries = byWeek.get(storageWeek) ?? [];
    const sessions = days.filter((day) => {
      const required = planForSession(
        plans.get(storageWeek) ?? [],
        storageWeek,
        day,
      ).filter((item) => !item.skipped);
      return (
        required.length > 0 &&
        required.every((item) =>
          weekEntries.some(
            (entry) => entry.day === day && entry.exerciseOrder === item.order,
          ),
        )
      );
    }).length;
    return {
      week: displayWeekNumber(storageWeek),
      storageWeek,
      rows: weekEntries.length,
      sessions,
      volume:
        Math.round(
          weekEntries.reduce((sum, entry) => sum + entryVolume(entry), 0) * 10,
        ) / 10,
      dayA: weekEntries.filter((entry) => entry.day === 'A').length,
      dayB: weekEntries.filter((entry) => entry.day === 'B').length,
      dayC: weekEntries.filter((entry) => entry.day === 'C').length,
    };
  });
}

function firstIncompleteDayForWeek(
  entries: WorkoutEntry[],
  sessionExercises: SessionExercise[],
  week: number,
) {
  const completedEntries = entries.filter(
    (entry) => entry.week === week && entry.completed,
  );
  return (
    days.find((day) => {
      const required = planForSession(sessionExercises, week, day).filter(
        (item) => !item.skipped,
      );
      return (
        required.length > 0 &&
        !required.every((item) =>
          completedEntries.some(
            (entry) => entry.day === day && entry.exerciseOrder === item.order,
          ),
        )
      );
    }) ?? 'A'
  );
}

function startupSessionForWeek(
  entries: WorkoutEntry[],
  sessionExercises: SessionExercise[],
  scheduledWeek: number,
) {
  const completedEntries = entries.filter((entry) => entry.completed);
  const phase = phaseForWeek(scheduledWeek);
  const latestWeek = [...completedEntries, ...sessionExercises].reduce(
    (latest, entry) =>
      phaseForWeek(entry.week) === phase
        ? Math.max(latest, entry.week)
        : latest,
    scheduledWeek,
  );
  const plans = indexByWeek(sessionExercises);
  const completed = new Set(
    completedEntries.map(
      (entry) => entry.week + '|' + entry.day + '|' + entry.exerciseOrder,
    ),
  );
  const startupWeek = findStartupWeek(latestWeek, (week) =>
    days.every((day) => {
      const required = planForSession(plans.get(week) ?? [], week, day).filter(
        (item) => !item.skipped,
      );
      return required.every((item) =>
        completed.has(week + '|' + day + '|' + item.order),
      );
    }),
  );

  return {
    week: startupWeek,
    day: firstIncompleteDayForWeek(
      completedEntries,
      sessionExercises,
      startupWeek,
    ),
  };
}

function visibleSetsForEntry(
  entry: WorkoutEntry | undefined,
  fallback: number,
) {
  if (entry?.setCount != null && Number.isInteger(entry.setCount))
    return Math.min(5, Math.max(1, entry.setCount));
  const highestLoggedSet = entry
    ? setNumbers.reduce(
        (highest, set) => (entry[`set${set}Reps`] == null ? highest : set),
        0,
      )
    : 0;
  return Math.min(5, Math.max(1, fallback, highestLoggedSet));
}

function recommendedRestSeconds(rest: string) {
  const values = rest.match(/\d+/g)?.map(Number) ?? [60];
  const longest = values.at(-1) ?? 60;
  return rest.includes('min') ? longest * 60 : longest;
}

function NavButton({
  view,
  active,
  icon: Icon,
  label,
  onChange,
  compact = false,
}: {
  view: View;
  active: boolean;
  icon: typeof Home;
  label: string;
  onChange: (view: View) => void;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <button
        type="button"
        onClick={() => onChange(view)}
        aria-current={active ? 'page' : undefined}
        className={`beta-nav-button flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl font-sans text-xs font-semibold transition-colors ${active ? 'is-active text-primary' : 'text-muted-foreground hover:text-foreground'}`}
      >
        <span className="beta-nav-icon">
          <Icon className="size-5" />
        </span>
        {label}
      </button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => onChange(view)}
      aria-current={active ? 'page' : undefined}
      className={`h-10 px-4 font-sans ${active ? 'bg-accent text-primary' : 'text-muted-foreground'}`}
    >
      <Icon data-icon="inline-start" />
      {label}
    </Button>
  );
}

function DashboardMetric({
  icon: Icon,
  label,
  value,
  detail,
  progress,
  accent,
}: {
  icon: typeof Home;
  label: string;
  value: string;
  detail: string;
  progress?: number;
  accent: string;
}) {
  return (
    <article
      className="beta-metric-card"
      style={
        {
          '--metric-progress': `${Math.min(100, Math.max(0, progress ?? 0)) * 3.6}deg`,
          '--metric-accent': accent,
        } as CSSProperties
      }
    >
      <div className="beta-metric-ring" aria-hidden="true">
        <div className="beta-metric-ring-inner">
          <Icon className="size-5" />
        </div>
      </div>
      <div className="min-w-0">
        <p className="beta-metric-label">{label}</p>
        <p className="beta-metric-value">{value}</p>
        <p className="beta-metric-detail">{detail}</p>
      </div>
    </article>
  );
}

function PastSessionDisclosure({
  name,
  count,
  children,
}: {
  name: string;
  count: number;
  children: (limit: number) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(12);
  return (
    <details
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="group mt-3 min-w-0 max-w-full rounded-lg border border-primary/10 bg-background/70"
    >
      <summary
        aria-label={`Show all past sessions for ${name}`}
        className="grid min-h-11 min-w-0 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg px-3 py-2.5 font-sans text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden"
      >
        <History className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
          All past sessions
        </span>
        <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs tabular-nums text-foreground">
          {count}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      {expanded && (
        <>
          {children(limit)}
          {limit < count && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setLimit(limit + 12)}
            >
              Show older sessions
            </Button>
          )}
        </>
      )}
    </details>
  );
}

export function WorkoutApp() {
  const initialWeek = scheduledWeekForToday(defaultSchedule, false);
  const [view, setView] = useState<View>('today');
  const [programmeId, setProgrammeId] = useState('initial');
  const programmeIdRef = useRef('initial');
  const [programmesOpen, setProgrammesOpen] = useState(false);
  const [holidayMode, setHolidayMode] = useState(false);
  const [activeWeek, setActiveWeek] = useState(initialWeek);
  const [activeDay, setActiveDay] = useState<TrainingDay>('A');
  const [activeIndex, setActiveIndex] = useState(0);
  const [entries, setEntries] = useState<WorkoutEntry[]>([]);
  const [sessionExercises, setSessionExercises] = useState<SessionExercise[]>(
    [],
  );
  const [workoutFocus, setWorkoutFocus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSave, setLastSave] = useState<{
    saved: WorkoutEntry;
    before?: WorkoutEntry;
  } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [loadingImport, setLoadingImport] = useState(false);
  const [importingSheet, setImportingSheet] = useState(false);
  const [importPreview, setImportPreview] = useState<SheetImportPreview | null>(
    null,
  );
  const [selectedImportKeys, setSelectedImportKeys] = useState<string[]>([]);
  const [sheetImportError, setSheetImportError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const serverSnapshot = useRef<Pick<
    HistorySnapshot,
    'entries' | 'programmeId' | 'syncedAt'
  > | null>(null);
  const partialHistory = useRef(false);
  const startupUntouched = useRef(true);
  const refreshTimer = useRef<number | undefined>(undefined);
  const [refreshIssue, setRefreshIssue] = useState('');
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [saveConflicts, setSaveConflicts] = useState<
    Record<string, WorkoutEntry>
  >({});
  const [exerciseDraft, setDraftStatus] = useState<DraftStatus>({
    dirty: false,
    persisted: false,
  });
  const loggerSnapshot = useRef<(Draft & { setCount: number }) | null>(null);
  const onDraftSnapshot = useCallback((value: Draft & { setCount: number }) => {
    loggerSnapshot.current = value;
  }, []);
  const [activeTipIndex, setActiveTipIndex] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const { pending: pendingWorkouts, refresh: refreshPendingWorkouts } =
    useOutboxSnapshot(readPendingWorkouts);
  const pendingWorkoutCount = pendingWorkouts.length;
  const { pending: holidayQueue, refresh: refreshHolidayQueue } =
    useOutboxSnapshot(pendingHoliday);
  const totalPending = pendingWorkoutCount + holidayQueue.length;
  const retryableHoliday = holidayQueue.filter((item) => !item.blocked).length;
  const retryHoliday = useCallback(async () => {
    await syncHolidayQueue();
    refreshHolidayQueue();
  }, [refreshHolidayQueue]);
  useEffect(() => {
    if (holidayMode) return;
    const update = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key.startsWith('liftline.outbox.v2.holiday.')
      )
        refreshHolidayQueue();
    };
    const items = refreshHolidayQueue();
    if (navigator.onLine && items.some((item) => !item.blocked))
      void retryHoliday().catch(() => {});
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [holidayMode, refreshHolidayQueue, retryHoliday]);
  useOutboxRetry(retryHoliday, holidayMode ? 0 : retryableHoliday);
  const [queueIssue, setQueueIssue] = useState<string | null>(null);
  const blockedWorkouts = pendingWorkouts.filter((item) => item.blocked);
  const [personalRecords, setPersonalRecords] = useState<string[]>([]);
  const [personalRecordOpen, setPersonalRecordOpen] = useState(false);
  const [sessionSummaryOpen, setSessionSummaryOpen] = useState(false);
  const [sessionCelebrationPending, setSessionCelebrationPending] =
    useState(false);
  const [programOpen, setProgramOpen] = useState(false);
  const [programmeMenuOpen, setProgrammeMenuOpen] = useState(false);
  const [programSaving, setProgramSaving] = useState(false);
  const [programDraft, setProgramDraft] = useState<SessionExercise[]>([]);
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [dataActionLoading, setDataActionLoading] = useState(false);
  const dataActionRunning = useRef(false);
  const [backupData, setBackupData] = useState<unknown>(null);
  const [backupFileName, setBackupFileName] = useState('');
  const [backupSummary, setBackupSummary] = useState<BackupSummary | null>(
    null,
  );
  const [exerciseDemoOpen, setExerciseDemoOpen] = useState(false);
  const [phaseUnlockOpen, setPhaseUnlockOpen] = useState(false);
  const [activeTrainingTool, setActiveTrainingTool] =
    useState<TrainingTool | null>(null);
  const [schedule, setSchedule] = useState<ProgramSchedule>(defaultSchedule);
  const restTimerRef = useRef<RestTimerHandle>(null);
  const programmeMenuRef = useRef<HTMLDivElement>(null);
  const startupWeekApplied = useRef(false);
  const refreshSequence = useRef(0);
  const mutationSequence = useRef(0);
  const foregroundSaveRevision = useRef<string | null>(null);
  const initialRefreshPending = useRef(true);
  const latestLifecycle = useRef({
    blocked: false,
    draftDirty: false,
    refresh: async () => {},
  });
  const lifecycleRefresh = useRef<ReturnType<
    typeof createWorkoutRefreshCoordinator
  > | null>(null);
  const currentSelection = useRef('');
  currentSelection.current = `${programmeId}|${activeWeek}|${activeDay}|${activeIndex}`;

  const activePhase = phaseForWeek(activeWeek);
  const activeDisplayWeek = displayWeekNumber(activeWeek);
  const activeRoutine = routineForWeek(activeWeek);
  const activeTrainingTips =
    activePhase === 1 ? trainingTips : phase2TrainingTips;
  const phaseOneWeeks = useMemo(
    () =>
      phaseWeekOptions(
        1,
        [
          ...entries.map((entry) => entry.week),
          ...sessionExercises.map((entry) => entry.week),
        ],
        activeWeek,
      ),
    [entries, sessionExercises, activeWeek],
  );
  const activeWeekDates = useMemo(
    () =>
      weekRange(
        activePhase === 1 ? schedule.phase1StartDate : schedule.phase2StartDate,
        activeDisplayWeek - 1,
      ),
    [schedule, activePhase, activeDisplayWeek],
  );
  const entryIndex = useMemo(() => {
    const byWorkout = new Map<string, WorkoutEntry>();
    const completedByExercise = new Map<string, WorkoutEntry[]>();
    const completedBySession = new Map<string, WorkoutEntry[]>();
    const byPhase = new Map<1 | 2, WorkoutEntry[]>([
      [1, []],
      [2, []],
    ]);
    const completedByPhaseDay = new Map<string, WorkoutEntry[]>();

    entries.forEach((entry) => {
      const phase = phaseForWeek(entry.week);
      byWorkout.set(workoutKey(entry), entry);
      byPhase.get(phase)?.push(entry);
      if (!entry.completed) return;

      const exerciseKey = `${phase}|${entry.day}|${entry.exerciseOrder}`;
      const sessionKey = `${entry.week}|${entry.day}`;
      const phaseDayKey = `${phase}|${entry.day}`;
      const exerciseEntries = completedByExercise.get(exerciseKey);
      if (exerciseEntries) exerciseEntries.push(entry);
      else completedByExercise.set(exerciseKey, [entry]);
      const sessionEntries = completedBySession.get(sessionKey);
      if (sessionEntries) sessionEntries.push(entry);
      else completedBySession.set(sessionKey, [entry]);
      const phaseDayEntries = completedByPhaseDay.get(phaseDayKey);
      if (phaseDayEntries) phaseDayEntries.push(entry);
      else completedByPhaseDay.set(phaseDayKey, [entry]);
    });

    completedByExercise.forEach((indexedEntries) =>
      indexedEntries.sort((left, right) => right.week - left.week),
    );
    completedByPhaseDay.forEach((indexedEntries) =>
      indexedEntries.sort(
        (left, right) =>
          right.week - left.week ||
          Date.parse(right.completedAt ?? right.updatedAt ?? '') -
            Date.parse(left.completedAt ?? left.updatedAt ?? ''),
      ),
    );

    return {
      byWorkout,
      completedByExercise,
      completedBySession,
      byPhase,
      completedByPhaseDay,
    };
  }, [entries]);

  const dayExercises = useMemo(
    () => planForSession(sessionExercises, activeWeek, activeDay),
    [activeDay, activeWeek, sessionExercises],
  );
  const exercise = (dayExercises[activeIndex] ?? dayExercises[0])!;
  const slotEntry = exercise
    ? entryIndex.byWorkout.get(
        workoutKey({
          week: activeWeek,
          day: activeDay,
          exerciseOrder: exercise.order,
        }),
      )
    : undefined;
  const mismatchedEntry =
    slotEntry &&
    Boolean(slotEntry.completed || slotEntry.offlinePending) &&
    !exerciseNameMatches(slotEntry, exercise.name);
  const existingEntry = mismatchedEntry ? undefined : slotEntry;
  const draftKey = workoutDraftKey(
    activeWeek,
    activeDay,
    exercise,
    programmeId,
  );
  const dayProgress = useMemo(
    () =>
      Object.fromEntries(
        days.map((day) => [
          day,
          sessionProgress(
            planForSession(sessionExercises, activeWeek, day),
            entryIndex.completedBySession.get(`${activeWeek}|${day}`) ?? [],
          ),
        ]),
      ) as Record<TrainingDay, ReturnType<typeof sessionProgress>>,
    [activeWeek, entryIndex, sessionExercises],
  );
  const nextSessionDay =
    days
      .slice(days.indexOf(activeDay) + 1)
      .find((day) => dayProgress[day].total > 0) ??
    days.find(
      (day) =>
        day !== activeDay &&
        dayProgress[day].total > 0 &&
        !dayProgress[day].complete,
    );
  const daySkipped = dayProgress[activeDay].total === 0;
  const dayStatusLabel = (day: TrainingDay) => {
    const { count, total } = dayProgress[day];
    return total === 0
      ? `Day ${day}, skipped`
      : `Day ${day}, ${count} of ${total} exercises complete`;
  };
  const previousEntry = exercise
    ? entryIndex.completedByExercise
        .get(`${activePhase}|${activeDay}|${exercise.order}`)
        ?.find(
          (entry) =>
            entry.week < activeWeek &&
            exerciseNameMatches(entry, exercise.name),
        )
    : undefined;
  const pastDayWorkouts = useMemo(() => {
    if (!exercise) return [];
    const weeks = new Map<number, WorkoutEntry[]>();
    const past = (
      entryIndex.completedByExercise.get(
        `${activePhase}|${activeDay}|${exercise.order}`,
      ) ?? []
    ).filter(
      (entry) =>
        entry.week < activeWeek &&
        entry.exerciseOrder === exercise.order &&
        exerciseNameMatches(entry, exercise.name),
    );
    for (const entry of past)
      weeks.set(entry.week, [...(weeks.get(entry.week) ?? []), entry]);
    return [...weeks].map(([week, entries]) => ({ week, entries }));
  }, [activePhase, activeDay, activeWeek, entryIndex, exercise]);
  const activeSets = exercise ? workingSetsForWeek(exercise, activeWeek) : 1;
  const suggestedRestSeconds = exercise
    ? recommendedRestSeconds(exercise.rest)
    : 60;

  const refreshWorkoutData = useCallback(
    async (
      cachedEntries?: WorkoutEntry[],
      syncedAt?: string | null,
      cachedProgrammeId?: string,
      reconcileStartup = false,
    ) => {
      const requestSequence = ++refreshSequence.current;
      const mutation = mutationSequence.current;
      const matchingCache = cachedProgrammeId === programmeIdRef.current;
      const query =
        cachedEntries && syncedAt && matchingCache
          ? `?cursor=${encodeURIComponent(syncedAt)}&programmeId=${encodeURIComponent(programmeIdRef.current)}`
          : '';
      markStartup('refresh-start');
      const response = await fetch(`/api/workouts${query}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as {
        entries?: WorkoutEntry[];
        sessionExercises?: SessionExercise[];
        partial?: boolean;
        cursor?: string;
        schedule?: ProgramSchedule;
        error?: string;
        programmeId?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? 'Unable to load workouts.');
      markStartup('refresh-received');
      if (
        requestSequence !== refreshSequence.current ||
        mutation !== mutationSequence.current
      )
        return readCachedWorkoutEntries()?.entries ?? [];
      if (latestLifecycle.current.draftDirty) {
        // A clean-screen read may finish after typing starts. Defer applying
        // its plan/programme too, and retain one refresh intent until the
        // draft is saved; startup loading alone must not block the first GET.
        lifecycleRefresh.current?.trigger('resume');
        return readCachedWorkoutEntries()?.entries ?? [];
      }
      const incomingEntries = normaliseWorkoutEntries(data.entries ?? []);
      const nextProgrammeId = data.programmeId ?? 'initial';
      const programmeChanged = nextProgrammeId !== programmeIdRef.current;
      programmeIdRef.current = nextProgrammeId;
      setProgrammeId(nextProgrammeId);
      if (programmeChanged) {
        setLastSave(null);
        setSessionSummaryOpen(false);
        setPersonalRecordOpen(false);
      }
      const serverEntries =
        data.partial &&
        cachedEntries &&
        matchingCache &&
        cachedProgrammeId === nextProgrammeId &&
        !programmeChanged
          ? mergeWorkoutEntries(cachedEntries, incomingEntries)
          : incomingEntries;
      const freshEntries = programmeOverlay(
        serverEntries,
        refreshPendingWorkouts(),
        nextProgrammeId,
      );
      const freshSessionExercises = normaliseSessionExercises(
        data.sessionExercises ?? [],
      );
      if (programmeChanged || (reconcileStartup && startupUntouched.current)) {
        const unlocked = weeklySummariesForPhase(
          freshEntries,
          freshSessionExercises,
          1,
        ).every((week) => week.sessions === 3);
        const selection = startupSessionForWeek(
          freshEntries,
          freshSessionExercises,
          scheduledWeekForToday(
            data.schedule ?? defaultSchedule,
            unlocked && prefersPhaseTwo(freshEntries, nextProgrammeId),
          ),
        );
        setActiveWeek(selection.week);
        setActiveDay(selection.day);
        setActiveIndex(
          resumeDraftIndex(
            planForSession(
              freshSessionExercises,
              selection.week,
              selection.day,
            ),
            selection.week,
            selection.day,
            freshEntries,
            nextProgrammeId,
          ),
        );
      }
      setEntries(freshEntries);
      setSessionExercises(freshSessionExercises);
      if (data.schedule) {
        setSchedule(data.schedule);
        cacheSchedule(data.schedule);
      }
      serverSnapshot.current = {
        entries: serverEntries,
        syncedAt: data.cursor ?? null,
        programmeId: nextProgrammeId,
      };
      partialHistory.current = false;
      cacheSessionExercises(freshSessionExercises);
      cacheWorkoutEntries(serverEntries, data.cursor, nextProgrammeId);
      setRefreshIssue('');
      setStorageWarning((current) =>
        current.startsWith('Only recent workouts') ? '' : current,
      );
      setLastRefreshedAt(Date.now());
      return freshEntries;
    },
    [refreshPendingWorkouts],
  );

  const refreshChanges = useCallback(() => {
    // This is the last complete GET in this tab, never the optimistic UI or a
    // cursor copied from a different tab. The delta includes our own edits.
    const base = serverSnapshot.current;
    return refreshWorkoutData(base?.entries, base?.syncedAt, base?.programmeId);
  }, [refreshWorkoutData]);
  function scheduleSaveRefresh() {
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      if (latestLifecycle.current.blocked)
        lifecycleRefresh.current?.trigger('resume');
      else
        void refreshChanges().catch(() =>
          setRefreshIssue(
            'Couldn’t refresh workouts. Your saved exercise is safe.',
          ),
        );
    }, 3500);
  }

  const flushPendingWorkouts = useCallback(
    () =>
      singleFlight('workout-outbox', async () => {
        const queue = refreshPendingWorkouts();
        if (queue.length === 0 || !navigator.onLine) {
          return;
        }

        for (const item of queue) {
          if (item.blocked || item.revision === foregroundSaveRevision.current)
            continue;
          try {
            const response = await fetch('/api/workouts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...item.payload,
                expectedExercise:
                  item.payload.expectedExercise ?? item.record.exercise,
              }),
              signal: AbortSignal.timeout(15_000),
            });
            if (response.ok) {
              await confirmOutboxResponse(response, 'workout', item);
              acknowledgeOutbox('workout', item, window.localStorage);
            } else if (!retryableStatus(response.status)) {
              const data = (await response.json().catch(() => ({}))) as {
                error?: string;
                entry?: WorkoutEntry;
              };
              const message =
                data.error ??
                'This queued workout needs review before it can sync.';
              blockOutbox('workout', item, message, window.localStorage);
              if (
                response.status === 409 &&
                data.entry &&
                (item.payload.programmeId ?? 'initial') ===
                  programmeIdRef.current
              )
                setSaveConflicts((current) => ({
                  ...current,
                  [item.key]: normaliseWorkoutEntries([data.entry!])[0],
                }));
              setError(message);
            }
          } catch {
            // Timeouts and network failures stay durable for bounded automatic retry.
          }
        }
        const remaining = refreshPendingWorkouts();
        if (remaining.length === 0) {
          await refreshChanges();
          setNotice('Offline workouts are safely synced to Liftline.');
        }
      }),
    [refreshChanges, refreshPendingWorkouts],
  );
  useOutboxRetry(
    flushPendingWorkouts,
    pendingWorkoutCount - blockedWorkouts.length,
  );

  useEffect(() => {
    if (!programmeMenuOpen) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!programmeMenuRef.current?.contains(event.target as Node))
        setProgrammeMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProgrammeMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [programmeMenuOpen]);

  useLayoutEffect(() => {
    let cancelled = false;
    const touched = () => {
      startupUntouched.current = false;
    };
    const warn = (event: Event) =>
      setStorageWarning((event as CustomEvent<string>).detail);
    window.addEventListener(storageWarningEvent, warn);
    window.addEventListener('pointerdown', touched, true);
    window.addEventListener('keydown', touched, true);
    markStartup('cache-start');
    const cachedSnapshot = readCachedWorkoutEntries();
    const cachedEntries = cachedSnapshot?.entries ?? null;
    partialHistory.current = Boolean(cachedSnapshot?.resumeWeek);
    programmeIdRef.current = cachedSnapshot?.programmeId ?? 'initial';
    setProgrammeId(programmeIdRef.current);
    const cachedSessionExercises = readCachedSessionExercises();
    const cachedSchedule = readCachedSchedule();
    const pending = refreshPendingWorkouts();
    markStartup('cache-read');
    if (cachedSchedule) setSchedule(cachedSchedule);
    if (cachedEntries) {
      const recoveredEntries = programmeOverlay(
        cachedEntries,
        pending,
        programmeIdRef.current,
      );
      setEntries(recoveredEntries);
      const cachedPhaseTwoUnlocked = weeklySummariesForPhase(
        recoveredEntries,
        cachedSessionExercises,
        1,
      ).every((week) => week.sessions === 3);
      const startupSession = cachedSnapshot?.resumeWeek
        ? {
            week: cachedSnapshot.resumeWeek,
            day: firstIncompleteDayForWeek(
              recoveredEntries,
              cachedSessionExercises,
              cachedSnapshot.resumeWeek,
            ),
          }
        : startupSessionForWeek(
            recoveredEntries,
            cachedSessionExercises,
            scheduledWeekForToday(
              cachedSchedule ?? defaultSchedule,
              cachedPhaseTwoUnlocked &&
                prefersPhaseTwo(recoveredEntries, programmeIdRef.current),
            ),
          );
      setActiveWeek(startupSession.week);
      setActiveDay(startupSession.day);
      setActiveIndex(
        resumeDraftIndex(
          planForSession(
            cachedSessionExercises,
            startupSession.week,
            startupSession.day,
          ),
          startupSession.week,
          startupSession.day,
          recoveredEntries,
          programmeIdRef.current,
        ),
      );
      // Cached workouts are usable immediately; refresh the authoritative data
      // without holding logging behind a slow connection or changing its cursor.
      startupWeekApplied.current = true;
      markStartup('session-recovered');
      setLoading(false);
    } else if (pending.length) {
      setEntries(programmeOverlay([], pending, programmeIdRef.current));
      setLoading(false);
    }
    if (cachedSessionExercises.length > 0)
      setSessionExercises(cachedSessionExercises);
    setIsOnline(navigator.onLine);
    try {
      setQueueIssue(outboxStorageIssue(window.localStorage));
    } catch {
      setQueueIssue('Device storage unavailable. Stay online to save.');
    }
    const load = async () => {
      const mutation = mutationSequence.current;
      const cached = cachedSnapshot?.resumeWeek
        ? await expandHistory(cachedSnapshot)
        : cachedSnapshot;
      if (cancelled || mutation !== mutationSequence.current) return;
      if (cachedSnapshot?.resumeWeek && cached) {
        partialHistory.current = false;
        setEntries(
          programmeOverlay(
            cached.entries,
            refreshPendingWorkouts(),
            cached.programmeId,
          ),
        );
      }
      serverSnapshot.current = cached;
      await refreshWorkoutData(
        cached?.entries,
        cached?.syncedAt,
        cached?.programmeId,
        Boolean(cachedEntries),
      );
    };
    void load()
      .then(() => {
        if (!cancelled) setError('');
      })
      .catch((loadError: Error) => {
        if (!cancelled && !cachedEntries) setError(loadError.message);
        if (!cancelled && cachedEntries)
          setRefreshIssue(
            'Couldn’t refresh saved workouts. Showing device data; your inputs are kept.',
          );
      })
      .finally(() => {
        initialRefreshPending.current = false;
        if (!cancelled) setLoading(false);
        if (!cancelled) lifecycleRefresh.current?.resumePending();
      });
    const retryPending = () =>
      void flushPendingWorkouts().catch(() =>
        setRefreshIssue('Reconnect to refresh your saved workouts.'),
      );
    if (navigator.onLine && pending.length) retryPending();

    const handleOnline = () => {
      setIsOnline(true);
      retryPending();
    };
    const handleOffline = () => setIsOnline(false);
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        !event.key.startsWith('liftline.outbox.v2.') &&
        event.key !== 'liftline.pending-workouts.v1'
      )
        return;
      const pending = refreshPendingWorkouts();
      setQueueIssue(outboxStorageIssue(window.localStorage));
      setEntries((current) =>
        programmeOverlay(current, pending, programmeIdRef.current),
      );
      lifecycleRefresh.current?.trigger('storage');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer.current);
      window.removeEventListener(storageWarningEvent, warn);
      window.removeEventListener('pointerdown', touched, true);
      window.removeEventListener('keydown', touched, true);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('storage', handleStorage);
    };
  }, [
    flushPendingWorkouts,
    initialWeek,
    refreshWorkoutData,
    refreshPendingWorkouts,
  ]);

  latestLifecycle.current = {
    draftDirty: exerciseDraft.dirty,
    blocked:
      saving ||
      programSaving ||
      undoing ||
      backupBusy ||
      dataActionRunning.current ||
      exerciseDraft.dirty ||
      loading,
    refresh: async () => {
      // Read the snapshot at execution time, not when this listener mounted.
      const summary = readCachedWorkoutEntries();
      const cached = summary?.resumeWeek
        ? await expandHistory(summary)
        : summary;
      await refreshWorkoutData(
        cached?.entries,
        cached?.syncedAt,
        cached?.programmeId,
      );
    },
  };
  useEffect(() => {
    const coordinator = createWorkoutRefreshCoordinator({
      windowTarget: window,
      documentTarget: document,
      isOnline: () => navigator.onLine,
      isVisible: () => !document.hidden,
      isBlocked: () =>
        initialRefreshPending.current || latestLifecycle.current.blocked,
      refresh: () => latestLifecycle.current.refresh(),
      storageKeys: [workoutCacheKey, sessionExerciseCacheKey, scheduleCacheKey],
      onError: () =>
        setRefreshIssue(
          'Couldn’t refresh saved workouts. Showing device data; your inputs are kept.',
        ),
    });
    lifecycleRefresh.current = coordinator;
    return () => {
      lifecycleRefresh.current = null;
      coordinator.dispose();
    };
  }, []);
  useEffect(() => {
    // Re-attempt a coalesced event after a save or protected data operation.
    if (
      !loading &&
      !saving &&
      !programSaving &&
      !undoing &&
      !backupBusy &&
      !dataActionLoading &&
      !exerciseDraft.dirty
    )
      lifecycleRefresh.current?.resumePending();
  }, [
    loading,
    saving,
    programSaving,
    undoing,
    backupBusy,
    dataActionLoading,
    exerciseDraft.dirty,
  ]);

  useEffect(() => {
    if (
      isBundledApp() ||
      process.env.NODE_ENV !== 'production' ||
      !('serviceWorker' in navigator)
    )
      return;

    const register = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then(() => navigator.serviceWorker.ready)
        .then((registration) => {
          const worker = registration.active;
          if (!worker) return;
          const assets = performance
            .getEntriesByType('resource')
            .map((entry) => entry.name)
            .filter((url) => {
              try {
                const resource = new URL(url);
                return (
                  resource.origin === window.location.origin &&
                  resource.pathname.startsWith('/_next/static/')
                );
              } catch {
                return false;
              }
            });
          worker.postMessage({ type: 'WARM_ASSETS', assets });
        })
        .catch(() => {
          // Liftline still works normally when service workers are unavailable.
        });
    };

    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });

    return () => window.removeEventListener('load', register);
  }, []);

  useEffect(() => {
    if (loading || performance.getEntriesByName('liftline:ready').length)
      return;
    // Wait for an enabled logger after its draft has hydrated. The internal
    // marker survives changes to visible and accessible field labels.
    return observeWorkoutLoggerReady(() => {
      if (!performance.getEntriesByName('liftline:ready').length)
        performance.mark('liftline:ready');
      window.dispatchEvent(new Event('liftline:ready'));
    });
  }, [loading]);

  useEffect(() => {
    if (isBundledApp()) return;
    const installed =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!installed) return;
    let cancelled = false;
    let idle: number | undefined;
    let timer: number | undefined;
    const request = () => {
      window.removeEventListener('liftline:ready', schedule);
      if (typeof window.requestIdleCallback === 'function') {
        idle = window.requestIdleCallback(
          () => {
            if (!cancelled) void retainInstalledStorage(navigator.storage);
          },
          { timeout: 5000 },
        );
      } else {
        timer = window.setTimeout(() => {
          if (!cancelled) void retainInstalledStorage(navigator.storage);
        }, 1000);
      }
    };
    const schedule = () => request();
    if (performance.getEntriesByName('liftline:ready').length) request();
    else window.addEventListener('liftline:ready', schedule, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('liftline:ready', schedule);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let tipTimer: number | undefined;
    let cancelled = false;

    const scheduleNextTip = () => {
      const delay = 24_000 + Math.random() * 18_000;
      tipTimer = window.setTimeout(() => {
        if (cancelled) return;
        setActiveTipIndex((current) => {
          const offset =
            1 + Math.floor(Math.random() * (activeTrainingTips.length - 1));
          return (current + offset) % activeTrainingTips.length;
        });
        scheduleNextTip();
      }, delay);
    };

    scheduleNextTip();
    return () => {
      cancelled = true;
      if (tipTimer != null) window.clearTimeout(tipTimer);
    };
  }, [activeTrainingTips.length]);

  useLayoutEffect(() => {
    try {
      setWorkoutFocus(
        window.localStorage.getItem('liftline.workout-focus.v1') === 'true',
      );
    } catch {
      /* An optional device preference. */
    }
  }, []);

  function toggleWorkoutFocus() {
    const next = !workoutFocus;
    setWorkoutFocus(next);
    try {
      window.localStorage.setItem('liftline.workout-focus.v1', String(next));
    } catch {
      /* Focus still works without storage. */
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  const phaseOneWeeklySummaries = useMemo(
    () => weeklySummariesForPhase(entries, sessionExercises, 1, phaseOneWeeks),
    [entries, sessionExercises, phaseOneWeeks],
  );
  const phaseTwoWeeklySummaries = useMemo(
    () => weeklySummariesForPhase(entries, sessionExercises, 13),
    [entries, sessionExercises],
  );
  const weeklySummaries =
    activePhase === 1 ? phaseOneWeeklySummaries : phaseTwoWeeklySummaries;
  const phaseOneSessions = phaseOneWeeklySummaries
    .filter((week) => week.week <= 12)
    .reduce((sum, week) => sum + week.sessions, 0);
  const phaseTwoUnlocked = phaseOneSessions === 36;

  useLayoutEffect(() => {
    if (loading || startupWeekApplied.current) return;
    startupWeekApplied.current = true;
    const scheduledWeek = scheduledWeekForToday(
      schedule,
      phaseTwoUnlocked && prefersPhaseTwo(entries, programmeIdRef.current),
    );
    const startupSession = startupSessionForWeek(
      entries,
      sessionExercises,
      scheduledWeek,
    );
    setActiveWeek(startupSession.week);
    setActiveDay(startupSession.day);
    const startupPlan = planForSession(
      sessionExercises,
      startupSession.week,
      startupSession.day,
    );
    setActiveIndex(
      resumeDraftIndex(
        startupPlan,
        startupSession.week,
        startupSession.day,
        entries,
        programmeId,
      ),
    );
    markStartup('session-recovered');
  }, [
    entries,
    loading,
    phaseTwoUnlocked,
    programmeId,
    schedule,
    sessionExercises,
  ]);

  const currentSummary = weeklySummaries.find(
    (week) => week.storageWeek === activeWeek,
  )!;
  const sessionsDone = currentSummary.sessions;
  const sessionsLeft = days.filter(
    (day) => dayProgress[day].total > 0 && !dayProgress[day].complete,
  ).length;
  const weeklyPercent = Math.round((sessionsDone / 3) * 100);
  const totalVolume = weeklySummaries.reduce(
    (sum, week) => sum + week.volume,
    0,
  );
  const totalRows = weeklySummaries.reduce((sum, week) => sum + week.rows, 0);
  const totalSessions = weeklySummaries.reduce(
    (sum, week) => sum + week.sessions,
    0,
  );
  const phaseEntries = useMemo(
    () => entryIndex.byPhase.get(activePhase) ?? [],
    [activePhase, entryIndex],
  );
  const totalRecords = useMemo(
    () => (view === 'progress' ? totalPersonalRecords(phaseEntries) : 0),
    [phaseEntries, view],
  );
  const currentSessionEntries = useMemo(
    () => entryIndex.completedBySession.get(`${activeWeek}|${activeDay}`) ?? [],
    [activeDay, activeWeek, entryIndex],
  );
  const currentSessionVolume = currentSessionEntries.reduce(
    (sum, entry) => sum + entryVolume(entry),
    0,
  );
  const currentSessionSets = currentSessionEntries.reduce(
    (sum, entry) => sum + loggedSets(entry).length,
    0,
  );
  const currentSessionRecords = useMemo(
    () =>
      sessionSummaryOpen
        ? currentSessionEntries.reduce(
            (sum, entry) =>
              sum + personalRecordsFor(entry, phaseEntries).length,
            0,
          )
        : 0,
    [sessionSummaryOpen, currentSessionEntries, phaseEntries],
  );
  const previousSessionVolume =
    activeDisplayWeek > 1
      ? (
          entryIndex.completedBySession.get(
            `${previousTrainingWeek(activeWeek)}|${activeDay}`,
          ) ?? []
        ).reduce((sum, entry) => sum + entryVolume(entry), 0)
      : 0;
  const sessionTimes = currentSessionEntries
    .map((entry) => Date.parse(entry.completedAt ?? ''))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const sessionDurationMinutes =
    sessionTimes.length > 1
      ? Math.max(
          1,
          Math.round((sessionTimes.at(-1)! - sessionTimes[0]) / 60_000),
        )
      : null;
  const currentSessionComplete = dayProgress[activeDay].complete;

  function selectPhase(phase: 1 | 2) {
    if (phase === 2 && !phaseTwoUnlocked) {
      setPhaseUnlockOpen(true);
      return;
    }
    try {
      window.localStorage.setItem(
        `liftline.selected-phase.v1:${programmeId}`,
        String(phase),
      );
    } catch {
      /* Selection still works without device storage. */
    }
    if (phase === activePhase) return;
    const nextWeek =
      phase === 1
        ? startupSessionForWeek(
            entries,
            sessionExercises,
            scheduledWeekForToday(schedule, false),
          ).week
        : 13;
    setActiveWeek(nextWeek);
    setActiveDay(
      firstIncompleteDayForWeek(entries, sessionExercises, nextWeek),
    );
    setActiveIndex(0);
    setActiveTipIndex(0);
    setView('today');
    setNotice(
      phase === 1
        ? 'Phase 1 is open-ended. Keep building at your own pace.'
        : 'Phase 2 unlocked. Your specialized full-body block is ready.',
    );
  }

  function selectWeek(week: number) {
    setActiveWeek(week);
    setActiveDay(firstIncompleteDayForWeek(entries, sessionExercises, week));
    setActiveIndex(0);
  }

  function chooseDay(day: TrainingDay) {
    setActiveDay(day);
    setActiveIndex(0);
    setView('today');
  }

  function advanceToNextSession() {
    if (nextSessionDay) {
      setActiveDay(nextSessionDay);
    } else {
      const nextWeek = nextTrainingWeek(activeWeek);
      if (nextWeek === null) {
        setNotice(
          'Phase 2 is complete. You can return to ongoing Phase 1 from the menu.',
        );
        return;
      }
      setActiveWeek(nextWeek);
      setActiveDay(
        firstIncompleteDayForWeek(entries, sessionExercises, nextWeek),
      );
    }

    setActiveIndex(0);
    setActiveTipIndex(0);
    setView('today');
  }

  function closeSessionSummary() {
    const shouldAdvance = sessionCelebrationPending;
    setSessionSummaryOpen(false);
    setSessionCelebrationPending(false);
    if (shouldAdvance) advanceToNextSession();
  }

  function closePersonalRecord() {
    setPersonalRecordOpen(false);
    if (sessionCelebrationPending) setSessionSummaryOpen(true);
  }

  async function saveExercise(
    draft: Draft,
    visibleSetCount: number,
    clearDraft: () => void,
  ) {
    const inputError = validateWorkoutNumbers({
      weights: draft.sets.map((set) => set.weight),
      values: draft.sets.map((set) => set.reps),
      setCount: visibleSetCount,
      rir: draft.rir,
      setRirs: draft.sets.map((set) => set.rir),
    });
    const readyToSave = inputError === null;
    if (!readyToSave) {
      setError(inputError ?? 'Review your inputs before saving.');
      return;
    }
    setSaving(true);
    mutationSequence.current++;
    const savedSelection = currentSelection.current;
    setError('');
    setNotice('');
    const now = workoutSaveTimestamp(draft.expectedUpdatedAt);
    const payload: WorkoutPayload = {
      ...(Object.hasOwn(draft, 'expectedUpdatedAt')
        ? { expectedUpdatedAt: draft.expectedUpdatedAt }
        : {}),
      programmeId,
      week: activeWeek,
      day: activeDay,
      exerciseOrder: exercise.order,
      expectedExercise: exercise.name,
      set1Weight: numberOrNull(draft.sets[0].weight),
      set1Reps: numberOrNull(draft.sets[0].reps),
      set2Weight: numberOrNull(draft.sets[1].weight),
      set2Reps: numberOrNull(draft.sets[1].reps),
      set3Weight: numberOrNull(draft.sets[2].weight),
      set3Reps: numberOrNull(draft.sets[2].reps),
      set4Weight: numberOrNull(draft.sets[3].weight),
      set4Reps: numberOrNull(draft.sets[3].reps),
      set5Weight: numberOrNull(draft.sets[4].weight),
      set5Reps: numberOrNull(draft.sets[4].reps),
      setCount: visibleSetCount,
      rir: numberOrNull(draft.rir),
      set1Rir: visibleSetCount >= 1 ? numberOrNull(draft.sets[0].rir) : null,
      set2Rir: visibleSetCount >= 2 ? numberOrNull(draft.sets[1].rir) : null,
      set3Rir: visibleSetCount >= 3 ? numberOrNull(draft.sets[2].rir) : null,
      set4Rir: visibleSetCount >= 4 ? numberOrNull(draft.sets[3].rir) : null,
      set5Rir: visibleSetCount >= 5 ? numberOrNull(draft.sets[4].rir) : null,
      notes: draft.notes,
      completed: true,
      completedAt: existingEntry?.completedAt ?? now,
      clientUpdatedAt: now,
    };
    const localEntry = optimisticEntry(payload, exercise);
    const queuedSave: PendingWorkout = {
      key: programmeOutboxKey(payload, programmeId),
      revision: crypto.randomUUID(),
      payload,
      record: localEntry,
    };
    foregroundSaveRevision.current = queuedSave.revision;
    let staged = false;
    try {
      staged = enqueueOutbox('workout', queuedSave, window.localStorage);
    } catch {
      // Some browsers also block access to localStorage itself.
    }
    if (staged) refreshPendingWorkouts();
    if (!staged && !navigator.onLine) {
      setError(
        'Device storage is unavailable. Your inputs have not been logged. Keep this page open and reconnect before saving.',
      );
      foregroundSaveRevision.current = null;
      setSaving(false);
      return;
    }
    const records = personalRecordsFor(localEntry, phaseEntries);
    const nextEntries = replaceWorkoutEntry(entries, localEntry);
    if (staged) setEntries(nextEntries);
    const sessionComplete = sessionProgress(
      dayExercises,
      nextEntries.filter(
        (entry) => entry.week === activeWeek && entry.day === activeDay,
      ),
    ).complete;
    const sessionJustCompleted = sessionComplete && !currentSessionComplete;
    if (sessionJustCompleted) setSessionCelebrationPending(true);
    if (records.length > 0) {
      setPersonalRecords(records);
      setPersonalRecordOpen(true);
    }

    const advance = () => {
      if (currentSelection.current !== savedSelection) return;
      if (sessionJustCompleted && records.length === 0)
        setSessionSummaryOpen(true);
      else if (activeIndex < dayExercises.length - 1)
        setActiveIndex((index) => index + 1);
    };

    if (!navigator.onLine && staged) {
      setIsOnline(false);
      clearDraft();
      setNotice(`${exercise.name} saved offline. It will sync automatically.`);
      foregroundSaveRevision.current = null;
      setSaving(false);
      advance();
      return;
    }

    try {
      const response = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as {
        entry?: WorkoutEntry;
        sheetSyncQueued?: boolean;
        error?: string;
      };
      if ((payload.programmeId ?? 'initial') !== programmeIdRef.current) {
        if (response.ok && data.entry && staged)
          acknowledgeOutbox('workout', queuedSave, window.localStorage);
        else if (!response.ok && !retryableStatus(response.status) && staged)
          blockOutbox(
            'workout',
            queuedSave,
            data.error ?? 'This workout belongs to another programme.',
            window.localStorage,
          );
        refreshPendingWorkouts();
        setError(
          'The programme changed while saving. Old drafts remain available in device recovery.',
        );
        void refreshWorkoutData().catch(() => undefined);
        return;
      }
      if (!response.ok && !retryableStatus(response.status)) {
        if (staged) {
          discardOutboxRevision('workout', queuedSave, window.localStorage);
          refreshPendingWorkouts();
        }
        // Roll back only this workout; a different queued save may have
        // completed while this request was in flight.
        setEntries((current) => {
          const restored = data.entry
            ? normaliseWorkoutEntries([data.entry])[0]
            : existingEntry;
          const next = restored
            ? replaceWorkoutEntry(current, restored)
            : current.filter(
                (entry) => workoutKey(entry) !== workoutKey(payload),
              );
          if (!partialHistory.current)
            cacheWorkoutEntries(next, undefined, programmeId);
          return next;
        });
        if (response.status === 409 && data.entry)
          setSaveConflicts((current) => ({
            ...current,
            [programmeOutboxKey(payload, programmeId)]: normaliseWorkoutEntries(
              [data.entry!],
            )[0],
          }));
        setSessionCelebrationPending(false);
        setPersonalRecordOpen(false);
        setError(data.error ?? 'Review your inputs before saving again.');
        return;
      }
      if (!response.ok || !data.entry)
        throw new Error(data.error ?? 'Unable to save exercise.');
      const saved = {
        ...data.entry,
        completed: Boolean(data.entry.completed),
        offlinePending: false,
      };
      setLastSave({ saved, before: existingEntry });
      setSaveConflicts((current) => {
        const next = { ...current };
        delete next[programmeOutboxKey(payload, programmeId)];
        return next;
      });
      if (staged) acknowledgeOutbox('workout', queuedSave, window.localStorage);
      refreshPendingWorkouts();
      setEntries((current) => {
        const refreshed = replaceWorkoutEntry(current, saved);
        if (!partialHistory.current)
          cacheWorkoutEntries(refreshed, undefined, programmeId);
        return refreshed;
      });
      setNotice(
        `${exercise.name} saved to Liftline${data.sheetSyncQueued ? ' · Sheet sync queued' : ''}`,
      );
      clearDraft();
      scheduleSaveRefresh();
      advance();
    } catch (saveError) {
      if (!staged) {
        setSessionCelebrationPending(false);
        setPersonalRecordOpen(false);
        setError(
          'Unable to save online or keep an offline queue on this device. Your inputs remain here; keep this page open and try saving again.',
        );
        return;
      }
      setIsOnline(navigator.onLine);
      clearDraft();
      setNotice(
        `${exercise.name} is safe on this device and will retry automatically.`,
      );
      if (navigator.onLine)
        setError(
          saveError instanceof Error
            ? `${saveError.message} Saved locally for retry.`
            : 'Saved locally for retry.',
        );
      advance();
    } finally {
      foregroundSaveRevision.current = null;
      setSaving(false);
    }
  }

  async function reviewPendingWorkout(item: PendingWorkout) {
    if ((item.payload.programmeId ?? 'initial') !== programmeIdRef.current) {
      setError(
        'This queued workout belongs to an archived programme. Export device recovery to keep its inputs; it cannot overwrite the current programme.',
      );
      return;
    }
    setActiveWeek(item.record.week);
    setActiveDay(item.record.day);
    setActiveIndex(
      Math.max(
        0,
        planForSession(
          sessionExercises,
          item.record.week,
          item.record.day,
        ).findIndex((exercise) => exercise.order === item.record.exerciseOrder),
      ),
    );
    setView('today');
    try {
      const response = await fetch('/api/workouts', {
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as {
        entries?: WorkoutEntry[];
        programmeId?: string;
        error?: string;
      };
      if (!response.ok)
        throw Error(data.error ?? 'Unable to load the saved version.');
      if ((data.programmeId ?? 'initial') !== programmeIdRef.current)
        throw Error(
          'The programme changed. Your local inputs are kept; refresh and review before continuing.',
        );
      const saved = data.entries?.find(
        (entry) =>
          entry.week === item.record.week &&
          entry.day === item.record.day &&
          entry.exerciseOrder === item.record.exerciseOrder,
      );
      if (!saved)
        throw Error(
          'The saved record was removed. Your queued input is kept; export device recovery before making a new record.',
        );
      setSaveConflicts((current) => ({
        ...current,
        [item.key]: normaliseWorkoutEntries([saved])[0],
      }));
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Reconnect to review the saved version. Your local inputs are kept.',
      );
    }
  }

  const saveHistoryEdit: SaveHistoryEdit = async (original, fields) => {
    const editingProgramme = original.programmeId ?? 'initial';
    if (editingProgramme !== programmeIdRef.current)
      throw Error(
        'The programme changed. Close the editor and refresh before editing history.',
      );
    if (
      !navigator.onLine ||
      hasPendingOutbox(window.localStorage) ||
      saving ||
      programSaving ||
      undoing ||
      backupBusy ||
      dataActionLoading
    )
      throw Error(
        'Reconnect and finish syncing or saving before correcting history. Your edits remain here.',
      );
    if (exerciseDraft.dirty)
      throw Error(
        'Finish or discard your current workout draft in Today before correcting history.',
      );
    mutationSequence.current++;
    try {
      const response = await fetch('/api/workouts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...fields,
          programmeId: editingProgramme,
          id: original.id,
          expectedUpdatedAt: original.updatedAt,
          expectedServerRevision: original.serverRevision,
          expectedContent: workoutContent(original),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as {
        entry?: WorkoutEntry;
        sheetSyncQueued?: boolean;
        error?: string;
      };
      mutationSequence.current++;
      if (!response.ok || !data.entry) {
        throw Error(
          data.error ??
            'Unable to confirm this correction. Close the editor and refresh before retrying; your edits remain here.',
        );
      }
      if (
        editingProgramme !== programmeIdRef.current ||
        data.entry.programmeId !== editingProgramme ||
        data.entry.id !== original.id
      )
        throw Error(
          'The programme changed while saving. Close the editor and refresh to review history.',
        );
      const saved = normaliseWorkoutEntries([
        { ...data.entry, offlinePending: false },
      ])[0];
      setEntries((current) => {
        const next = replaceWorkoutEntry(current, saved);
        if (!partialHistory.current)
          cacheWorkoutEntries(next, undefined, editingProgramme);
        return next;
      });
      setLastSave(null);
      setNotice(
        `History corrected · original date preserved${data.sheetSyncQueued ? ' · Sheet sync queued' : ' · Liftline only'}`,
      );
      scheduleSaveRefresh();
    } finally {
      mutationSequence.current++;
      // Reconcile an ambiguous network failure as well as a confirmed save.
      // Start after invalidating refreshes launched during the correction.
      void refreshChanges().catch(() => undefined);
    }
  };

  async function undoLastSave() {
    if (
      !lastSave ||
      !navigator.onLine ||
      readPendingWorkouts().some(
        (item) => item.key === programmeOutboxKey(lastSave.saved, programmeId),
      )
    ) {
      setError('Reconnect and sync pending changes before undoing this save.');
      return;
    }
    setUndoing(true);
    mutationSequence.current++;
    try {
      const response = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...undoWorkoutPayload(lastSave.saved, lastSave.before),
          programmeId,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = (await response.json()) as {
        entry?: WorkoutEntry;
        error?: string;
      };
      if (!response.ok || !result.entry)
        throw Error(result.error ?? 'Unable to undo this save.');
      const restored = {
        ...result.entry,
        completed: Boolean(result.entry.completed),
      };
      setEntries((current) => {
        const next = replaceWorkoutEntry(current, restored);
        if (!partialHistory.current)
          cacheWorkoutEntries(next, undefined, programmeId);
        return next;
      });
      setPersonalRecordOpen(false);
      setSessionSummaryOpen(false);
      setSessionCelebrationPending(false);
      setActiveWeek(restored.week);
      setActiveDay(restored.day);
      setActiveIndex(
        Math.max(
          0,
          planForSession(
            sessionExercises,
            restored.week,
            restored.day,
          ).findIndex((item) => item.order === restored.exerciseOrder),
        ),
      );
      setView('today');
      setLastSave(null);
      setError('');
      setNotice('Last save undone. Any newer device drafts have been kept.');
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to undo. Your saved workout has been kept.',
      );
    } finally {
      setUndoing(false);
    }
  }

  async function runDataAction(
    action: DataActionName,
    event?: ChangeEvent<HTMLInputElement>,
  ) {
    if (dataActionRunning.current) return;
    dataActionRunning.current = true;
    setDataActionLoading(true);
    const context: DataActionContext = {
      hasPendingOutbox: () => hasPendingOutbox(window.localStorage),
      programmeId,
      getCurrentProgrammeId: () => programmeIdRef.current,
      backupData,
      selectedImportKeys,
      importPreview,
      exerciseDraft,
      saving,
      programSaving,
      refreshWorkoutData,
      setError,
      setNotice,
      setSyncingSheet,
      setImportOpen,
      setLoadingImport,
      setImportingSheet,
      setImportPreview,
      setSelectedImportKeys,
      setSheetImportError,
      setBackupBusy,
      setBackupSummary,
      setBackupFileName,
      setBackupData,
      setBackupOpen,
    };
    try {
      const { createDataActions } = await import('./workout-data-actions');
      if (context.getCurrentProgrammeId() !== context.programmeId)
        throw new Error(
          'The programme changed. Reload before using this Data action.',
        );
      const actions = createDataActions(context);
      if (action === 'previewBackupFile') {
        if (event) await actions.previewBackupFile(event);
      } else await actions[action]();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to load Data tools. Reconnect and try again.',
      );
    } finally {
      dataActionRunning.current = false;
      setDataActionLoading(false);
    }
  }
  const syncGoogleSheet = () => runDataAction('syncGoogleSheet');
  const previewGoogleSheetImport = () =>
    runDataAction('previewGoogleSheetImport');
  const importSelectedSheetEntries = () =>
    runDataAction('importSelectedSheetEntries');
  const downloadBackup = () => runDataAction('downloadBackup');
  function downloadDeviceRecovery() {
    try {
      const content = deviceRecoverySnapshot(window.localStorage);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(content, null, 2)], {
          type: 'application/json',
        }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `liftline-device-recovery-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 120000);
      setNotice(
        'Device recovery exported. Keep it private: it contains drafts and unsynced records, not a complete backup.',
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Cannot export device recovery. Storage has not been changed.',
      );
    }
  }
  const previewBackupFile = (event: ChangeEvent<HTMLInputElement>) =>
    runDataAction('previewBackupFile', event);
  const restoreBackup = () => runDataAction('restoreBackup');
  function toggleImportItem(key: string, checked: boolean) {
    setSelectedImportKeys((current) =>
      checked
        ? [...new Set([...current, key])]
        : current.filter((item) => item !== key),
    );
  }

  function openProgramEditor(day: TrainingDay = activeDay) {
    const selectedPlan = planForSession(sessionExercises, activeWeek, day);
    setProgramDraft(
      selectedPlan.map((item, index) => ({
        week: activeWeek,
        day,
        exerciseOrder: item.order,
        displayOrder: index + 1,
        name: item.name,
        targetSets: item.targetSets,
        repRange: item.repRange,
        rest: item.rest,
        muscles: item.muscles,
        alternative: item.alternative,
        skipped: item.skipped,
        custom: item.custom,
      })),
    );
    setProgramOpen(true);
  }

  function moveProgramExercise(index: number, direction: -1 | 1) {
    const destination = index + direction;
    if (destination < 0 || destination >= programDraft.length) return;
    setProgramDraft((current) => {
      const next = [...current];
      [next[index], next[destination]] = [next[destination], next[index]];
      return next.map((item, itemIndex) => ({
        ...item,
        displayOrder: itemIndex + 1,
      }));
    });
  }

  function addProgramExercise() {
    if (programDraft.length >= 10) return;
    const used = new Set(programDraft.map((item) => item.exerciseOrder));
    let exerciseOrder = 100;
    while (used.has(exerciseOrder)) exerciseOrder += 1;
    setProgramDraft((current) => [
      ...current,
      {
        week: activeWeek,
        day: activeDay,
        exerciseOrder,
        displayOrder: current.length + 1,
        name: 'New exercise',
        targetSets: 3,
        repRange: '8–12',
        rest: '90 sec',
        muscles: 'Custom exercise',
        alternative: 'None',
        skipped: false,
        custom: true,
      },
    ]);
  }

  async function saveProgram() {
    setProgramSaving(true);
    mutationSequence.current++;
    setError('');
    try {
      const response = await fetch('/api/workouts/program', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          week: activeWeek,
          day: activeDay,
          exercises: programDraft,
          programmeId,
        }),
      });
      const result = (await response.json()) as {
        ok?: boolean;
        sessionExercises?: SessionExercise[];
        error?: string;
      };
      if (!response.ok || !result.ok)
        throw new Error(result.error ?? 'Unable to update this session.');
      const saved = normaliseSessionExercises(result.sessionExercises ?? []);
      setSessionExercises((current) => {
        const next = [
          ...current.filter(
            (item) => !(item.week === activeWeek && item.day === activeDay),
          ),
          ...saved,
        ];
        cacheSessionExercises(next);
        return next;
      });
      setActiveIndex(0);
      setProgramOpen(false);
      setNotice(
        saved.length > 0 && saved.every((item) => item.skipped)
          ? `Day ${activeDay} skipped for Week ${activeDisplayWeek}.`
          : `Phase ${activePhase} · Week ${activeDisplayWeek} · Day ${activeDay} updated.`,
      );
    } catch (programError) {
      setError(
        programError instanceof Error
          ? programError.message
          : 'Unable to update this session.',
      );
    } finally {
      setProgramSaving(false);
    }
  }

  if (holidayMode) {
    return (
      <Suspense
        fallback={
          <main className="grid min-h-screen place-items-center bg-[linear-gradient(180deg,#ecfdf8,#fff8eb)] text-teal-800">
            <span className="flex items-center gap-2 font-sans text-sm font-semibold">
              <Loader2 className="size-4 animate-spin" /> Opening Holiday mode
            </span>
          </main>
        }
      >
        <HolidayWorkout
          mainPending={pendingWorkoutCount}
          storageWarning={storageWarning}
          appVersion={appVersion}
          isOnline={isOnline}
          onExit={() => setHolidayMode(false)}
        />
      </Suspense>
    );
  }

  return (
    <main
      className={`liftline-beta ${workoutFocus ? 'beta-workout-focus' : ''} min-h-screen bg-background pb-[calc(6rem+env(safe-area-inset-bottom))] font-sans text-foreground md:pb-10`}
    >
      <header className="beta-app-header sticky top-0 z-30 border-b border-border/70 bg-card/90 backdrop-blur-xl">
        <div className="beta-header-inner mx-auto flex min-h-18 max-w-6xl items-center justify-between gap-3 pb-3 pt-[calc(.75rem+env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={() => setView('today')}
            className="beta-brand flex items-center gap-3 text-left"
          >
            <img
              src={brandMarkHref}
              alt=""
              width={192}
              height={192}
              className="beta-brand-mark"
              aria-hidden="true"
            />
            <span>
              <span className="flex items-center gap-2 font-sans text-lg font-bold tracking-tight">
                Liftline
              </span>
              <span
                className={`flex items-center gap-1.5 font-sans text-xs ${refreshIssue ? 'text-amber-700' : isOnline ? 'text-success' : 'text-destructive'}`}
                aria-label={`${isOnline ? 'Online' : 'Offline'}. ${
                  totalPending > 0
                    ? `${totalPending} changes pending`
                    : exerciseDraft.dirty
                      ? exerciseDraft.persisted
                        ? 'Draft saved on this device'
                        : 'Unsaved draft'
                      : refreshIssue
                        ? 'Showing device data. Refresh unavailable'
                        : 'Saved in Liftline'
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${refreshIssue ? 'bg-amber-600' : isOnline ? 'bg-success' : 'bg-destructive'}`}
                  aria-hidden="true"
                />
                {totalPending > 0
                  ? `${totalPending} pending`
                  : exerciseDraft.dirty
                    ? exerciseDraft.persisted
                      ? 'Draft on device'
                      : 'Unsaved draft'
                    : refreshIssue
                      ? 'Refresh unavailable'
                      : 'Saved in Liftline'}
              </span>
            </span>
          </button>
          <div
            id="rest-header-slot"
            className="absolute top-full right-3 z-10 md:hidden"
          />
          <div className="hidden items-center gap-1 md:flex">
            <NavButton
              view="today"
              active={view === 'today'}
              icon={Home}
              label="Today"
              onChange={setView}
            />
            <NavButton
              view="plan"
              active={view === 'plan'}
              icon={CalendarDays}
              label="Plan"
              onChange={setView}
            />
            <NavButton
              view="progress"
              active={view === 'progress'}
              icon={BarChart3}
              label="Progress"
              onChange={setView}
            />
          </div>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <Button
              type="button"
              variant="outline"
              className="shrink-0 border-teal-800/20 bg-teal-50 font-sans text-teal-800 hover:bg-teal-100 hover:text-teal-900"
              aria-label="Open Holiday mode"
              onClick={() => setHolidayMode(true)}
            >
              <TreePalm /> <span className="hidden sm:inline">Holiday</span>
            </Button>
            <div ref={programmeMenuRef} className="relative">
              <Button
                type="button"
                variant="outline"
                className="shrink-0 font-sans"
                aria-label="Open programme and tools menu"
                aria-haspopup="menu"
                aria-expanded={programmeMenuOpen}
                aria-controls="programme-tools-menu"
                onClick={() => setProgrammeMenuOpen((open) => !open)}
              >
                Menu{' '}
                <ChevronDown
                  className={`transition-transform ${programmeMenuOpen ? 'rotate-180' : ''}`}
                />
              </Button>
              {programmeMenuOpen && (
                <div
                  id="programme-tools-menu"
                  role="menu"
                  className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-7rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl bg-popover p-2 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
                >
                  <div className="space-y-1 px-2 py-2">
                    <span className="block font-sans text-sm font-semibold text-foreground">
                      Training programme
                    </span>
                    <span className="block font-sans text-sm font-normal text-muted-foreground">
                      {activePhase === 1
                        ? `${totalSessions} Phase 1 sessions logged · ongoing`
                        : 'Specialized full-body progression'}
                    </span>
                    {activePhase === 2 && (
                      <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.min(100, (phaseOneSessions / 36) * 100)}%`,
                          }}
                        />
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left font-sans text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onClick={() => {
                      setProgrammeMenuOpen(false);
                      selectPhase(1);
                    }}
                  >
                    {activePhase === 1 ? (
                      <Check className="size-4" />
                    ) : (
                      <Dumbbell className="size-4" />
                    )}{' '}
                    Phase 1
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left font-sans text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onClick={() => {
                      setProgrammeMenuOpen(false);
                      selectPhase(2);
                    }}
                  >
                    {phaseTwoUnlocked ? (
                      <UnlockKeyhole className="size-4" />
                    ) : (
                      <LockKeyhole className="size-4" />
                    )}
                    Phase 2
                    {!phaseTwoUnlocked && (
                      <span className="ml-auto text-xs text-muted-foreground">
                        Locked
                      </span>
                    )}
                  </button>
                  <ProgrammeToolsMenu
                    view={view}
                    onSelect={(destination) => {
                      setProgrammeMenuOpen(false);
                      if (destination === 'schedule') {
                        setActiveTrainingTool('schedule');
                      } else {
                        setView(destination);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="beta-app-content mx-auto max-w-6xl py-5 md:py-8">
        {storageWarning && (
          <output className="mb-3 block rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            {storageWarning}
          </output>
        )}
        {refreshIssue && (
          <div
            role="status"
            className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <p>{refreshIssue}</p>
            {lastRefreshedAt && (
              <p className="mt-1 text-xs">
                Last refreshed: {formatWorkoutDate(new Date(lastRefreshedAt))}
              </p>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={
                loading ||
                saving ||
                programSaving ||
                undoing ||
                backupBusy ||
                dataActionLoading ||
                exerciseDraft.dirty
              }
              title={
                exerciseDraft.dirty
                  ? 'Finish the current draft before refreshing.'
                  : undefined
              }
              onClick={() => lifecycleRefresh.current?.trigger('online')}
            >
              Try refresh
            </Button>
            {exerciseDraft.dirty && (
              <p className="mt-1 text-xs">
                Refresh will resume after your current draft is saved.
              </p>
            )}
          </div>
        )}
        {queueIssue && (
          <Alert variant="destructive" className="mb-3">
            <AlertTitle>Offline data needs attention</AlertTitle>
            <AlertDescription>{queueIssue}</AlertDescription>
          </Alert>
        )}
        {blockedWorkouts.map((item) => (
          <div
            key={item.key}
            className="mb-3 rounded-xl border border-destructive/30 bg-card p-3 text-sm"
          >
            <p className="font-semibold break-words">
              {item.record.exercise} · Week{' '}
              {displayWeekNumber(item.record.week)} · Day {item.record.day}
            </p>
            <p>
              {loggedSets(item.record)
                .map((set) => formatSet(item.record, set))
                .join(' · ')}
            </p>
            <p>{item.blocked} Your local inputs are kept.</p>
            <Button
              variant="outline"
              className="mt-2 mr-2"
              disabled={loading || saving || exerciseDraft.dirty}
              onClick={() => {
                if (
                  !window.confirm(
                    'Move this unsynced exercise to device recovery only? This keeps a local copy and stops retries.',
                  )
                )
                  return;
                try {
                  setAsideBlocked('workout', item, localStorage);
                  const remaining = refreshPendingWorkouts();
                  setSaveConflicts((current) => {
                    const next = { ...current };
                    delete next[item.key];
                    return next;
                  });
                  const base = serverSnapshot.current;
                  setEntries((current) => {
                    const withoutPending = current.filter(
                      (entry) => !entry.offlinePending,
                    );
                    const confirmed =
                      base?.programmeId === programmeId
                        ? base.entries.filter(
                            (entry) =>
                              workoutKey(entry) === workoutKey(item.record),
                          )
                        : [];
                    const restored =
                      confirmed.length &&
                      !withoutPending.some(
                        (entry) =>
                          workoutKey(entry) === workoutKey(item.record),
                      )
                        ? [...withoutPending, ...confirmed]
                        : withoutPending;
                    return programmeOverlay(restored, remaining, programmeId);
                  });
                  setNotice(
                    'Moved to device recovery. Export it from Progress → Data.',
                  );
                  void refreshChanges().catch(() =>
                    setRefreshIssue('Reconnect to load saved workouts.'),
                  );
                } catch {
                  setError(
                    'Could not set this record aside. Export device recovery first.',
                  );
                }
              }}
            >
              Move to recovery
            </Button>
            <Button
              variant="outline"
              className="mt-2"
              disabled={loading || saving}
              onClick={() => void reviewPendingWorkout(item)}
            >
              Review pending workout
            </Button>
          </div>
        ))}
        {lastSave && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border bg-card p-3 text-sm">
            <span>Last saved: {lastSave.saved.exercise}</span>
            <Button
              variant="outline"
              disabled={undoing || saving || !isOnline}
              onClick={() => void undoLastSave()}
            >
              <RotateCcw />
              {undoing ? 'Undoing…' : 'Undo last save'}
            </Button>
          </div>
        )}
        {holidayQueue.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 text-sm">
            <span>
              {holidayQueue.length} pending in Holiday
              {holidayQueue.some((item) => item.blocked)
                ? ' · Review needed'
                : ''}
            </span>
            <Button variant="outline" onClick={() => setHolidayMode(true)}>
              Review Holiday
            </Button>
          </div>
        )}
        {(pendingWorkoutCount > blockedWorkouts.length ||
          retryableHoliday > 0) && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/15 bg-secondary/60 p-3 text-sm">
            <span>
              {totalPending} changes saved only on this device. Keep Liftline
              open to sync.
            </span>
            <Button
              variant="outline"
              onClick={() =>
                void Promise.all([
                  flushPendingWorkouts(),
                  retryHoliday(),
                ]).catch((error: Error) => setError(error.message))
              }
            >
              Retry sync
            </Button>
          </div>
        )}
        {(error || notice) && (
          <Alert
            className={`mb-5 ${error ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-success/25 bg-success-soft text-success'}`}
          >
            {error ? <AlertCircle /> : <CheckCircle2 />}
            <AlertTitle>
              {error ? 'Something needs attention' : 'All set'}
            </AlertTitle>
            <AlertDescription
              className={error ? 'text-destructive/85' : 'text-success/85'}
            >
              {error || notice}
            </AlertDescription>
          </Alert>
        )}

        {view === 'today' && (
          <div
            className={`beta-today-layout grid gap-5 ${workoutFocus ? 'mx-auto max-w-3xl' : 'lg:grid-cols-[minmax(0,1fr)_320px]'}`}
          >
            <section className="beta-workout-column min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-muted-foreground">
                  Phase {activePhase} · Week {activeDisplayWeek} · Day{' '}
                  {activeDay}
                </p>
                <Button
                  type="button"
                  variant={workoutFocus ? 'default' : 'secondary'}
                  aria-pressed={workoutFocus}
                  onClick={toggleWorkoutFocus}
                >
                  <Focus /> {workoutFocus ? 'Show overview' : 'Workout focus'}
                </Button>
              </div>
              {workoutFocus && (
                <div
                  className="grid grid-cols-3 gap-2"
                  aria-label="Training days"
                >
                  {days.map((day) => (
                    <Button
                      key={day}
                      type="button"
                      variant={day === activeDay ? 'default' : 'outline'}
                      onClick={() => chooseDay(day)}
                      aria-label={dayStatusLabel(day)}
                      aria-current={activeDay === day ? 'step' : undefined}
                    >
                      Day {day}{' '}
                      <span className="text-xs">
                        {dayProgress[day].total === 0
                          ? 'Skipped'
                          : dayProgress[day].complete
                            ? '✓'
                            : `${dayProgress[day].count}/${dayProgress[day].total}`}
                      </span>
                    </Button>
                  ))}
                </div>
              )}
              {!workoutFocus && (
                <>
                  <div className="beta-dashboard-intro flex flex-wrap items-end justify-between gap-4">
                    <div className="min-w-0">
                      <p className="beta-eyebrow">Training dashboard</p>
                      <h1 className="font-sans text-2xl font-bold tracking-tight sm:text-3xl">
                        Ready for your next set?
                      </h1>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Pick up exactly where you left off.
                      </p>
                      <div className="beta-week-picker mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <label
                          htmlFor="week"
                          className="text-xs font-bold uppercase tracking-[0.14em] text-primary"
                        >
                          WEEK
                        </label>
                        <span className="relative inline-flex">
                          <select
                            id="week"
                            value={activeWeek}
                            onChange={(event) =>
                              selectWeek(Number(event.target.value))
                            }
                            className="h-11 appearance-none rounded-2xl border bg-card py-2 pl-4 pr-12 text-base font-semibold shadow-sm outline-none focus:ring-3 focus:ring-ring/30"
                          >
                            {(activePhase === 1
                              ? phaseOneWeeks
                              : phaseWeekOptions(2, [])
                            ).map((week) => (
                              <option key={week} value={week}>
                                Week {displayWeekNumber(week)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            aria-hidden="true"
                            className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                          />
                        </span>
                        <span className="text-sm font-medium text-muted-foreground">
                          · {activeWeekDates}
                        </span>
                      </div>
                    </div>
                    <Badge
                      variant="secondary"
                      className="h-7 bg-success-soft px-3 text-success"
                    >
                      <CheckCircle2 /> {sessionsDone} of 3 sessions
                    </Badge>
                  </div>

                  <div className="beta-training-spotlight">
                    <div className="beta-training-spotlight-copy [overflow-wrap:anywhere]">
                      <p className="beta-eyebrow">Move well today</p>
                      <h2 className="font-sans text-base font-bold tracking-tight sm:text-lg">
                        {exercise.name}
                      </h2>
                      <p className="mt-1 max-w-sm font-sans text-sm text-muted-foreground">
                        {targetLabel(exercise)}
                      </p>
                    </div>
                    <div
                      className="beta-training-spotlight-art"
                      aria-hidden="true"
                    >
                      <img
                        src="/illustrations/goblet-squat.webp"
                        alt=""
                        width={512}
                        height={768}
                        loading="eager"
                        fetchPriority="high"
                        decoding="async"
                      />
                    </div>
                  </div>

                  <div
                    className="beta-metrics-grid"
                    aria-label="Training overview"
                  >
                    <DashboardMetric
                      icon={Activity}
                      label="This week"
                      value={`${sessionsDone}/3`}
                      detail="sessions"
                      progress={weeklyPercent}
                      accent="#2164f3"
                    />
                    <DashboardMetric
                      icon={TrendingUp}
                      label="Volume"
                      value={Math.round(currentSummary.volume).toLocaleString()}
                      detail="kg logged"
                      progress={Math.min(
                        100,
                        (currentSummary.volume / 12000) * 100,
                      )}
                      accent="#7357f6"
                    />
                    <DashboardMetric
                      icon={Medal}
                      label="Phase"
                      value={
                        activePhase === 1
                          ? String(totalSessions)
                          : `${totalSessions}/36`
                      }
                      detail="sessions"
                      progress={
                        activePhase === 1
                          ? undefined
                          : (totalSessions / 36) * 100
                      }
                      accent="#9a4ff4"
                    />
                  </div>

                  <Card className="beta-week-card border-0 text-primary-foreground ring-0 shadow-xl shadow-primary/10 [background:var(--hero)]">
                    <CardHeader className="pb-1">
                      <CardTitle className="font-sans text-lg font-semibold text-primary-foreground">
                        Phase {activePhase} · Week {activeDisplayWeek} progress
                      </CardTitle>
                      <CardDescription className="font-sans text-primary-foreground/90">
                        {sessionsDone === 3
                          ? 'Week complete—excellent consistency.'
                          : sessionsLeft === 0
                            ? 'No sessions left this week.'
                            : `${sessionsLeft} session${sessionsLeft === 1 ? '' : 's'} left this week.`}
                      </CardDescription>
                      <CardAction className="rounded-xl bg-black/15 px-3 py-2 text-right backdrop-blur-sm">
                        <p className="font-sans text-xl font-bold text-primary-foreground">
                          {weeklyPercent}%
                        </p>
                        <p className="font-sans text-sm text-primary-foreground/90">
                          complete
                        </p>
                      </CardAction>
                    </CardHeader>
                    <CardContent>
                      <progress
                        aria-label="Week progress"
                        max={100}
                        value={weeklyPercent}
                        className="h-2 w-full appearance-none overflow-hidden rounded-full bg-black/20 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-white [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-black/20 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-white"
                      />
                      <div className="mt-3 grid grid-cols-3 gap-2 text-sm font-medium">
                        {days.map((day) => {
                          const { complete, count, total } = dayProgress[day];
                          return (
                            <button
                              key={day}
                              type="button"
                              onClick={() => chooseDay(day)}
                              aria-label={dayStatusLabel(day)}
                              aria-current={
                                activeDay === day ? 'step' : undefined
                              }
                              className={`rounded-lg px-3 py-2 text-left font-sans transition-colors ${activeDay === day ? 'bg-white text-primary' : 'bg-black/15 text-white hover:bg-black/20'}`}
                            >
                              Day {day}
                              <span className="float-right">
                                {total === 0
                                  ? '−'
                                  : complete
                                    ? '✓'
                                    : count > 0
                                      ? `${count}/${total}`
                                      : activeDay === day
                                        ? '→'
                                        : '·'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}
              <div className="beta-exercise-heading flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <p className="font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Day {activeDay}
                    {daySkipped
                      ? ''
                      : ` · Exercise ${activeIndex + 1} of ${dayExercises.length}`}
                  </p>
                  <h2 className="mt-1 break-words font-sans text-xl font-bold [overflow-wrap:anywhere]">
                    {daySkipped ? `Day ${activeDay} skipped` : exercise.name}
                  </h2>
                </div>
                <div className="flex shrink-0 flex-nowrap justify-end gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    className="sm:w-auto sm:px-3"
                    aria-label="Edit session"
                    onClick={() => openProgramEditor()}
                  >
                    <Settings2 />
                    <span className="hidden sm:inline">Edit session</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Previous exercise"
                    disabled={daySkipped || dayExercises.length <= 1}
                    onClick={() =>
                      setActiveIndex((index) =>
                        dayExercises.length > 0
                          ? (index - 1 + dayExercises.length) %
                            dayExercises.length
                          : 0,
                      )
                    }
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Next exercise"
                    disabled={daySkipped || dayExercises.length <= 1}
                    onClick={() =>
                      setActiveIndex((index) =>
                        dayExercises.length > 0
                          ? (index + 1) % dayExercises.length
                          : 0,
                      )
                    }
                  >
                    <ChevronRight />
                  </Button>
                </div>
              </div>

              <ExerciseDraftBoundary
                key={draftKey}
                draftKey={draftKey}
                baseline={{
                  ...draftFromEntry(existingEntry),
                  ...workoutDraftBase(
                    existingEntry,
                    pendingWorkouts.find(
                      (item) =>
                        item.key ===
                        programmeOutboxKey(
                          {
                            week: activeWeek,
                            day: activeDay,
                            exerciseOrder: exercise.order,
                          },
                          programmeId,
                        ),
                    )?.payload,
                  ),
                  setCount: visibleSetsForEntry(
                    existingEntry,
                    exercise.targetSets,
                  ),
                }}
                ready={!loading}
                onStatus={setDraftStatus}
                onSnapshot={onDraftSnapshot}
              >
                {(exerciseDraft) => {
                  const { showNotes, setShowNotes } = exerciseDraft;
                  const draft = exerciseDraft.value;
                  const visibleSetCount = draft.setCount;
                  const conflictKey = programmeOutboxKey(
                    {
                      week: activeWeek,
                      day: activeDay,
                      exerciseOrder: exercise.order,
                    },
                    programmeId,
                  );
                  const conflict = saveConflicts[conflictKey];
                  const reviewConflict = (useSaved: boolean) => {
                    if (!conflict || !conflict.updatedAt) return;
                    if (
                      !window.confirm(
                        useSaved
                          ? 'Replace the inputs shown here with the saved version? Any queued copy is retained until you confirm a successful save.'
                          : 'Have you compared the saved version below with your inputs? Your next save will intentionally update that version.',
                      )
                    )
                      return;
                    exerciseDraft.setValue((current) =>
                      useSaved
                        ? {
                            ...draftFromEntry(conflict),
                            expectedUpdatedAt: conflict.updatedAt,
                            setCount: visibleSetsForEntry(
                              conflict,
                              exercise.targetSets,
                            ),
                          }
                        : { ...current, expectedUpdatedAt: conflict.updatedAt },
                    );
                    setSaveConflicts((current) => {
                      const next = { ...current };
                      delete next[conflictKey];
                      return next;
                    });
                    setError('');
                    setNotice(
                      'Version reviewed. Press Save or Update to confirm; nothing has been written to the server yet.',
                    );
                  };
                  function setDraft(
                    update: Draft | ((current: Draft) => Draft),
                  ) {
                    exerciseDraft.setValue((current) => ({
                      ...current,
                      ...(typeof update === 'function'
                        ? update(current)
                        : update),
                      expectedUpdatedAt: current.expectedUpdatedAt,
                      setCount: current.setCount,
                    }));
                  }
                  function setVisibleSetCount(
                    update: number | ((current: number) => number),
                  ) {
                    exerciseDraft.setValue((current) => ({
                      ...current,
                      setCount:
                        typeof update === 'function'
                          ? update(current.setCount)
                          : update,
                    }));
                  }

                  const advice = progressionAdvice(
                    exercise,
                    draft,
                    visibleSetCount,
                  );
                  const inputError = validateWorkoutNumbers({
                    weights: draft.sets.map((set) => set.weight),
                    values: draft.sets.map((set) => set.reps),
                    setCount: visibleSetCount,
                    rir: draft.rir,
                    setRirs: draft.sets.map((set) => set.rir),
                  });
                  const readyToSave = inputError === null;

                  function updateSet(
                    index: number,
                    key: 'weight' | 'reps' | 'rir',
                    value: string,
                  ) {
                    setDraft((current) => ({
                      ...current,
                      sets: current.sets.map((set, setIndex) =>
                        setIndex === index
                          ? updateWorkoutSet(set, key, value)
                          : set,
                      ),
                    }));
                  }

                  function stepSet(
                    index: number,
                    key: 'weight' | 'reps',
                    amount: number,
                  ) {
                    updateSet(
                      index,
                      key,
                      stepWorkoutSetValue(draft.sets[index][key], key, amount),
                    );
                  }

                  function addSet() {
                    exerciseDraft.setRemovedSets([]);
                    setVisibleSetCount((count) => Math.min(5, count + 1));
                  }

                  function removeSet() {
                    if (visibleSetCount <= 1) return;
                    const removal = removeLastDraftSet(draft);
                    if (!removal.removed) return;
                    exerciseDraft.setRemovedSets((current) => [
                      ...current,
                      removal.removed!,
                    ]);
                    exerciseDraft.setValue(removal.draft);
                  }

                  function undoRemoveSet() {
                    const removed = exerciseDraft.removedSets.at(-1);
                    if (!removed) return;
                    exerciseDraft.setValue((current) =>
                      restoreRemovedDraftSet(current, removed),
                    );
                    exerciseDraft.setRemovedSets((current) =>
                      current.slice(0, -1),
                    );
                  }

                  function toggleSetComplete(index: number) {
                    const set = draft.sets[index];
                    const invalidSet = validateWorkoutNumbers({
                      weights: [set.weight],
                      values: [set.reps],
                      setCount: 1,
                      rir: null,
                      setRirs: [set.rir],
                    });
                    if (!set.done && invalidSet) {
                      setError(invalidSet);
                      return;
                    }
                    setError('');
                    setDraft((current) => ({
                      ...current,
                      sets: current.sets.map((currentSet, setIndex) =>
                        setIndex === index
                          ? { ...currentSet, done: !currentSet.done }
                          : currentSet,
                      ),
                    }));
                    if (!set.done) restTimerRef.current?.start();
                  }

                  return (
                    <Card className="beta-workout-card gap-0 border-0 py-0 shadow-sm shadow-slate-900/5 ring-border">
                      <CardHeader className="border-b bg-muted/35 pt-(--card-spacing)">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            className={`font-sans ${dayPresentation[activeDay].badge}`}
                          >
                            Day {activeDay}
                          </Badge>
                          <Badge variant="outline" className="font-sans">
                            <Target /> {targetLabel(exercise)}
                          </Badge>
                          <Badge variant="outline" className="font-sans">
                            <Clock3 /> Rest {exercise.rest}
                          </Badge>
                          {existingEntry?.completed && (
                            <Badge className="bg-success-soft font-sans text-success">
                              <Check /> Logged
                            </Badge>
                          )}
                          {exercise.skipped && (
                            <Badge className="bg-warning-soft font-sans text-warning-foreground">
                              Skipped this session
                            </Badge>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <CardDescription className="font-sans">
                            {exercise.muscles} · Alternative:{' '}
                            {exercise.alternative}
                          </CardDescription>
                          <Button
                            type="button"
                            variant="outline"
                            aria-label={`Show an animated movement guide for ${exercise.name}`}
                            onClick={() => setExerciseDemoOpen(true)}
                            className="border-primary/20 bg-background font-sans text-sm font-semibold text-primary hover:bg-accent hover:text-primary"
                          >
                            <CirclePlay className="size-4" /> See movement
                          </Button>
                        </div>
                        <RestTimer
                          key={`${activeWeek}|${activeDay}|${exercise.order}|${suggestedRestSeconds}`}
                          ref={restTimerRef}
                          exerciseName={exercise.name}
                          contextKey={`main:${activeWeek}:${activeDay}:${exercise.order}:${exercise.name}${daySkipped ? ':skipped' : ''}`}
                          hidden={daySkipped}
                          restLabel={exercise.rest}
                          suggestedSeconds={suggestedRestSeconds}
                          notificationIconHref={notificationIconHref}
                        />
                        {(!workoutFocus ||
                          previousEntry ||
                          pastDayWorkouts.length > 0) && (
                          <details
                            key={`${activeWeek}|${activeDay}|${exercise.order}|${workoutFocus}`}
                            open={!workoutFocus}
                            className="mt-3 min-w-0 max-w-full rounded-xl border border-primary/15 bg-background/90 p-3"
                          >
                            <summary className="grid min-w-0 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 [&::-webkit-details-marker]:hidden">
                              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                                <History className="size-4" />
                              </span>
                              <div className="grid min-w-0 gap-1 sm:flex sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-x-3">
                                <p className="font-sans text-sm font-semibold">
                                  Previous session
                                </p>
                                {previousEntry && (
                                  <p className="min-w-0 font-sans text-xs font-medium text-muted-foreground [overflow-wrap:anywhere] sm:text-sm">
                                    {formatWorkoutDate(
                                      previousEntry.completedAt ??
                                        previousEntry.updatedAt,
                                    )}{' '}
                                    · Week{' '}
                                    {displayWeekNumber(previousEntry.week)}
                                  </p>
                                )}
                              </div>
                              <ChevronDown
                                className="size-4 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                            </summary>
                            {previousEntry ? (
                              <div className="mt-2.5">
                                <div className="flex flex-wrap gap-1.5">
                                  {loggedSets(previousEntry).map((set) => (
                                    <span
                                      key={set.set}
                                      className="max-w-full rounded-lg bg-secondary px-2 py-1.5 font-sans text-sm font-medium tabular-nums [overflow-wrap:anywhere]"
                                    >
                                      Set {set.set}:{' '}
                                      {formatSet(previousEntry, set)}
                                      {previousEntry[
                                        `set${set.set as 1 | 2 | 3 | 4 | 5}Rir`
                                      ] != null &&
                                        ` · RIR ${previousEntry[`set${set.set as 1 | 2 | 3 | 4 | 5}Rir`]}`}
                                    </span>
                                  ))}
                                </div>
                                {previousEntry.rir != null && (
                                  <span className="mt-2 inline-flex rounded-lg bg-success-soft px-2.5 py-1.5 font-sans text-xs font-medium text-success">
                                    Exercise RIR {previousEntry.rir}
                                  </span>
                                )}
                                {(previousEntry.notes ?? '').trim() && (
                                  <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-primary/10 bg-background/65 px-3 py-2.5">
                                    <NotebookPen
                                      className="mt-0.5 size-4 shrink-0 text-primary"
                                      aria-hidden="true"
                                    />
                                    <p className="min-w-0 break-words font-sans text-sm leading-relaxed text-muted-foreground">
                                      <span className="font-semibold text-foreground">
                                        Previous note:
                                      </span>{' '}
                                      {previousEntry.notes.trim()}
                                    </p>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <p className="mt-2 font-sans text-sm leading-relaxed text-muted-foreground">
                                No earlier session for this exercise in the
                                current phase yet.
                              </p>
                            )}
                            {pastDayWorkouts.length > 0 && (
                              <PastSessionDisclosure
                                name={exercise.name}
                                count={pastDayWorkouts.length}
                              >
                                {(limit) => (
                                  <div className="space-y-2 border-t border-primary/10 p-2.5">
                                    {pastDayWorkouts
                                      .slice(0, limit)
                                      .map((workout) => {
                                        const sessionDate =
                                          workout.entries.find(
                                            (entry) =>
                                              entry.completedAt ||
                                              entry.updatedAt,
                                          );
                                        return (
                                          <section
                                            key={workout.week}
                                            className="rounded-lg bg-muted/60 p-3"
                                          >
                                            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                              <h3 className="font-sans text-sm font-semibold">
                                                Phase{' '}
                                                {phaseForWeek(workout.week)}
                                                {' · Week '}
                                                {displayWeekNumber(
                                                  workout.week,
                                                )}
                                              </h3>
                                              <p className="font-sans text-xs text-muted-foreground">
                                                {formatWorkoutDate(
                                                  sessionDate?.completedAt ??
                                                    sessionDate?.updatedAt,
                                                )}
                                              </p>
                                            </div>
                                            <ul className="mt-2 space-y-2">
                                              {workout.entries.map((entry) => {
                                                const sets = loggedSets(entry);
                                                return (
                                                  <li
                                                    key={entry.exerciseOrder}
                                                    className="min-w-0 border-t border-border/70 pt-2 first:border-0 first:pt-0"
                                                  >
                                                    <p className="break-words font-sans text-sm font-medium">
                                                      {entry.exercise}
                                                    </p>
                                                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                                                      {sets.map((set) => {
                                                        const rir =
                                                          entry[
                                                            `set${set.set as 1 | 2 | 3 | 4 | 5}Rir`
                                                          ];
                                                        return (
                                                          <span
                                                            key={set.set}
                                                            className="rounded-md bg-background px-2 py-1 font-sans text-xs font-medium tabular-nums text-foreground"
                                                          >
                                                            Set {set.set}:{' '}
                                                            {formatSet(
                                                              entry,
                                                              set,
                                                            )}
                                                            {rir != null &&
                                                              ` · RIR ${rir}`}
                                                          </span>
                                                        );
                                                      })}
                                                      {sets.length === 0 && (
                                                        <span className="font-sans text-xs text-muted-foreground">
                                                          No sets recorded
                                                        </span>
                                                      )}
                                                      {entry.rir != null && (
                                                        <span className="rounded-md bg-success-soft px-2 py-1 font-sans text-xs font-medium text-success">
                                                          Exercise RIR{' '}
                                                          {entry.rir}
                                                        </span>
                                                      )}
                                                    </div>
                                                    {(
                                                      entry.notes ?? ''
                                                    ).trim() && (
                                                      <p className="mt-1.5 break-words font-sans text-xs leading-relaxed text-muted-foreground">
                                                        {entry.notes.trim()}
                                                      </p>
                                                    )}
                                                  </li>
                                                );
                                              })}
                                            </ul>
                                          </section>
                                        );
                                      })}
                                  </div>
                                )}
                              </PastSessionDisclosure>
                            )}
                          </details>
                        )}
                      </CardHeader>
                      <CardContent className="py-(--card-spacing)">
                        {conflict && (
                          <div
                            role="alert"
                            className="mb-4 min-w-0 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"
                          >
                            <p className="font-semibold">
                              This workout has a different saved version
                            </p>
                            <p className="mt-1">
                              Your inputs are kept. Compare them before choosing
                              which values to save.
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {loggedSets(conflict).map((set) => (
                                <span
                                  key={set.set}
                                  className="rounded-lg border border-amber-200 bg-white px-2 py-1"
                                >
                                  Saved set {set.set}:{' '}
                                  {formatSet(conflict, set)}
                                  {conflict[`set${set.set}Rir`] != null
                                    ? ` · RIR ${conflict[`set${set.set}Rir`]}`
                                    : ''}
                                </span>
                              ))}
                            </div>
                            {conflict.rir != null && (
                              <p className="mt-2">
                                Saved exercise RIR: {conflict.rir}
                              </p>
                            )}
                            {conflict.notes && (
                              <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                Saved note: {conflict.notes}
                              </p>
                            )}
                            <div className="mt-3 flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={loading || saving}
                                onClick={() => reviewConflict(true)}
                              >
                                Use saved values
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={loading || saving}
                                onClick={() => reviewConflict(false)}
                              >
                                Keep my inputs after review
                              </Button>
                            </div>
                          </div>
                        )}
                        {mismatchedEntry && (
                          <p
                            role="alert"
                            className="mb-3 text-sm text-destructive"
                          >
                            This slot has a record for {slotEntry.exercise}.
                            Review pending saves or the session plan before
                            logging {exercise.name}.
                          </p>
                        )}
                        <fieldset
                          disabled={loading || saving || mismatchedEntry}
                          className="min-w-0"
                          aria-label={`Log ${exercise.name}`}
                        >
                          {exercise.skipped ? (
                            <div className="grid min-h-52 place-items-center py-8 text-center">
                              <div className="max-w-sm">
                                <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-warning-soft text-warning-foreground">
                                  <Minus className="size-5" />
                                </span>
                                <h3 className="mt-3 font-sans text-lg font-semibold">
                                  {daySkipped
                                    ? `Day ${activeDay} skipped for Week ${activeDisplayWeek}`
                                    : `Skipped for Week ${activeDisplayWeek}`}
                                </h3>
                                <p className="mt-1 font-sans text-sm leading-relaxed text-muted-foreground">
                                  {daySkipped
                                    ? 'Use Edit session to restore exercises for this day.'
                                    : 'Use Edit session to restore this exercise.'}
                                </p>
                                <Button
                                  className="mt-4"
                                  variant="outline"
                                  onClick={() => {
                                    const next = dayExercises.findIndex(
                                      (item, index) =>
                                        index > activeIndex && !item.skipped,
                                    );
                                    if (daySkipped || currentSessionComplete)
                                      advanceToNextSession();
                                    else if (next >= 0) setActiveIndex(next);
                                    else
                                      setActiveIndex(
                                        resumeDraftIndex(
                                          dayExercises,
                                          activeWeek,
                                          activeDay,
                                          entries,
                                          programmeId,
                                        ),
                                      );
                                  }}
                                >
                                  Continue <ChevronRight />
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              {draft.sets
                                .slice(0, visibleSetCount)
                                .map((set, index) => (
                                  <WorkoutSetCard
                                    key={`${activeWeek}|${activeDay}|${exercise.order}|${exercise.name}|${index}`}
                                    number={index + 1}
                                    set={set}
                                    setLabel={
                                      index >= exercise.targetSets
                                        ? 'Extra'
                                        : index >= activeSets
                                          ? 'Optional'
                                          : ''
                                    }
                                    timed={isTimedEntry({
                                      exercise: exercise.name,
                                      target: exercise.repRange,
                                    })}
                                    showValidation={
                                      exerciseDraft.showValidation
                                    }
                                    onChange={(field, value) =>
                                      updateSet(index, field, value)
                                    }
                                    onStep={(field, amount) =>
                                      stepSet(index, field, amount)
                                    }
                                    onToggleDone={() =>
                                      toggleSetComplete(index)
                                    }
                                  />
                                ))}

                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/55 p-2.5">
                                <p className="px-1 font-sans text-xs text-muted-foreground">
                                  <strong className="text-foreground">
                                    {visibleSetCount}{' '}
                                    {visibleSetCount === 1 ? 'set' : 'sets'}
                                  </strong>{' '}
                                  · {activeSets} recommended this week
                                </p>
                                <div className="flex gap-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={visibleSetCount <= 1}
                                    onClick={removeSet}
                                  >
                                    <Minus /> Remove set
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={visibleSetCount >= 5}
                                    onClick={addSet}
                                  >
                                    <Plus /> Add set
                                  </Button>
                                </div>
                              </div>

                              {exerciseDraft.removedSets.length > 0 && (
                                <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-sm">
                                  <span
                                    role="status"
                                    className="text-muted-foreground"
                                  >
                                    Set{' '}
                                    {exerciseDraft.removedSets.at(-1)!.index +
                                      1}{' '}
                                    removed.
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    className="h-11"
                                    onClick={undoRemoveSet}
                                  >
                                    Undo remove
                                  </Button>
                                </div>
                              )}

                              <div className="mt-3 font-sans text-sm text-muted-foreground">
                                <p>
                                  RIR is optional per set: 0 means no reps left;
                                  10 means 10 or more.{' '}
                                  {activeWeek <= 2
                                    ? 'Aim for about 3 during ramp-in.'
                                    : 'Aim for 1–2 with clean form.'}
                                </p>
                                {draft.rir !== '' && (
                                  <p className="mt-1">
                                    Previously recorded exercise RIR:{' '}
                                    {draft.rir}.
                                  </p>
                                )}
                              </div>

                              <div className="mt-4 flex items-center justify-between rounded-xl bg-secondary/70 p-3">
                                <div>
                                  <p className="font-sans text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                    Next time
                                  </p>
                                  <p className="font-sans text-sm font-semibold">
                                    {advice}
                                  </p>
                                </div>
                                <TrendingUp className="size-5 text-primary" />
                              </div>

                              {exerciseDraft.dirty && (
                                <p
                                  className="mt-3 text-xs text-muted-foreground"
                                  role="status"
                                >
                                  {exerciseDraft.persisted
                                    ? `${exerciseDraft.recovered ? 'Draft recovered. ' : ''}Your inputs are saved on this device. Save & next to log this exercise.`
                                    : 'Device storage is unavailable. Keep this page open until you save the exercise.'}
                                </p>
                              )}
                              {showNotes || Boolean(draft.notes) ? (
                                <div className="mt-4">
                                  <label
                                    htmlFor="notes"
                                    className="mb-1.5 block font-sans text-sm font-medium"
                                  >
                                    Notes
                                  </label>
                                  <Textarea
                                    id="notes"
                                    value={draft.notes}
                                    onChange={(event) =>
                                      setDraft((current) => ({
                                        ...current,
                                        notes: event.target.value,
                                      }))
                                    }
                                    placeholder="Form cues, machine settings, anything to remember…"
                                    className="font-sans"
                                  />
                                </div>
                              ) : (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="mt-3 font-sans text-muted-foreground"
                                  onClick={() => setShowNotes(true)}
                                >
                                  <NotebookPen /> Add notes
                                </Button>
                              )}

                              <Button
                                size="lg"
                                className="mt-4 h-12 w-full rounded-xl font-sans text-base shadow-md shadow-primary/20"
                                disabled={saving || loading}
                                onClick={() => {
                                  exerciseDraft.setShowValidation(true);
                                  void saveExercise(
                                    draft,
                                    visibleSetCount,
                                    exerciseDraft.clear,
                                  );
                                }}
                              >
                                {saving ? (
                                  <Loader2 className="animate-spin" />
                                ) : existingEntry?.completed ? (
                                  <RotateCcw />
                                ) : (
                                  <CheckCircle2 />
                                )}
                                {saving
                                  ? 'Saving…'
                                  : existingEntry?.completed
                                    ? 'Update & continue'
                                    : 'Save & next'}
                                {!saving && (
                                  <ChevronRight data-icon="inline-end" />
                                )}
                              </Button>
                            </>
                          )}
                        </fieldset>
                      </CardContent>
                    </Card>
                  );
                }}
              </ExerciseDraftBoundary>
            </section>

            {!workoutFocus && (
              <aside className="beta-side-rail space-y-5">
                <Card>
                  <CardHeader>
                    <CardTitle className="font-sans">
                      Phase {activePhase} · Week {activeDisplayWeek}
                    </CardTitle>
                    <CardDescription className="font-sans">
                      {activeWeekDates}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {days.map((day) => {
                      const { count, total, complete } = dayProgress[day];
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => chooseDay(day)}
                          className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${activeDay === day ? 'border-primary/35 bg-accent/45' : 'border-border/80 hover:bg-muted/60'}`}
                        >
                          <span
                            className={`grid size-10 place-items-center rounded-xl font-sans font-bold ${complete ? 'bg-success-soft text-success' : dayPresentation[day].badge}`}
                          >
                            {day}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-sans font-semibold">
                              Day {day}
                            </span>
                            <span className="block font-sans text-sm text-muted-foreground">
                              {total === 0
                                ? 'Skipped'
                                : `${count} of ${total} exercises`}
                            </span>
                          </span>
                          {complete ? (
                            <CheckCircle2 className="size-5 text-success" />
                          ) : (
                            <ChevronRight className="size-5 text-muted-foreground" />
                          )}
                        </button>
                      );
                    })}
                  </CardContent>
                </Card>
                {currentSessionEntries.length > 0 && (
                  <Card className="bg-accent/35 ring-primary/15">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 font-sans">
                        <Sparkles className="size-4 text-primary" /> Day{' '}
                        {activeDay} summary
                      </CardTitle>
                      <CardDescription className="font-sans">
                        {currentSessionEntries.length} exercises ·{' '}
                        {currentSessionSets} sets ·{' '}
                        {Math.round(currentSessionVolume).toLocaleString()} kg
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button
                        className="w-full"
                        variant="outline"
                        onClick={() => setSessionSummaryOpen(true)}
                      >
                        View session summary <ChevronRight />
                      </Button>
                    </CardContent>
                  </Card>
                )}
                <Card
                  className="min-h-32 bg-warning-soft ring-warning/20"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  <CardHeader key={activeTrainingTips[activeTipIndex].title}>
                    <CardTitle className="flex items-center gap-2 font-sans text-warning-foreground">
                      <Target className="size-4" />{' '}
                      {activeTrainingTips[activeTipIndex].title}
                    </CardTitle>
                    <CardDescription className="font-sans leading-relaxed text-warning-foreground/80">
                      {activeTrainingTips[activeTipIndex].body}
                    </CardDescription>
                  </CardHeader>
                </Card>
              </aside>
            )}
          </div>
        )}

        {view === 'plan' && (
          <Suspense
            fallback={
              <section
                aria-label="Loading training plan"
                className="min-h-[32rem] animate-pulse rounded-3xl bg-card/70"
              />
            }
          >
            <PlanView
              activePhase={activePhase}
              activeDisplayWeek={activeDisplayWeek}
              activeWeek={activeWeek}
              sessionExercises={sessionExercises}
              onChooseDay={chooseDay}
              onEditDay={(day) => {
                setActiveDay(day);
                setActiveIndex(0);
                openProgramEditor(day);
              }}
            />
          </Suspense>
        )}

        {view === 'progress' && (
          <Suspense
            fallback={
              <section
                aria-label="Loading progress"
                className="min-h-[34rem] animate-pulse rounded-3xl bg-card/70"
              />
            }
          >
            <ProgressView
              programmeId={programmeId}
              onSaveHistory={saveHistoryEdit}
              activeWeek={activeWeek}
              key={`${programmeId}|${activePhase}`}
              activePhase={activePhase}
              activeRoutine={activeRoutine}
              phaseEntries={phaseEntries}
              allEntries={entries}
              entryIndex={entryIndex}
              weeklySummaries={weeklySummaries}
              totalRows={totalRows}
              totalVolume={totalVolume}
              totalSessions={totalSessions}
              totalRecords={totalRecords}
              loadingImport={loadingImport}
              importingSheet={importingSheet}
              loading={loading}
              syncingSheet={syncingSheet}
              backupBusy={backupBusy || dataActionLoading}
              previewGoogleSheetImport={previewGoogleSheetImport}
              syncGoogleSheet={syncGoogleSheet}
              downloadBackup={downloadBackup}
              sheetAvailable={programmeId === 'initial'}
              onDeviceRecovery={downloadDeviceRecovery}
              onProgrammes={() => setProgrammesOpen(true)}
              onRestoreBackup={() => {
                setBackupOpen(true);
                setBackupSummary(null);
                setBackupData(null);
                setBackupFileName('');
              }}
              selectWeek={selectWeek}
              setView={setView}
            />
          </Suspense>
        )}

        {view === 'nutrition' && (
          <Suspense
            fallback={
              <section
                aria-label="Loading nutrition guide"
                className="min-h-[34rem] animate-pulse rounded-3xl bg-card/70"
              />
            }
          >
            <NutritionView />
          </Suspense>
        )}

        {view === 'guide' && (
          <Suspense
            fallback={
              <section
                aria-label="Loading training guide"
                className="min-h-[30rem] animate-pulse rounded-3xl bg-card/70"
              />
            }
          >
            <TrainingGuideView activePhase={activePhase} />
          </Suspense>
        )}
      </div>

      <footer
        aria-label={`Liftline version ${appVersion}`}
        className="mx-auto max-w-6xl px-4 pb-1 text-center font-sans text-xs text-muted-foreground/75 sm:px-6"
      >
        Liftline v{appVersion}
      </footer>

      {phaseUnlockOpen && (
        <Suspense fallback={null}>
          <Dialog open={phaseUnlockOpen} onOpenChange={setPhaseUnlockOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 font-sans text-xl">
                  <span className="grid size-9 place-items-center rounded-xl bg-accent text-primary">
                    <LockKeyhole className="size-5" />
                  </span>
                  Optional Phase 2
                </DialogTitle>
                <DialogDescription className="font-sans leading-relaxed">
                  Phase 1 keeps going for as many weeks as you like. Phase 2 is
                  optional and unlocks after the first 12 weeks are complete.
                  Your existing workout history will remain available when the
                  next programme opens.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="rounded-2xl bg-secondary/65 p-4">
                  <div className="flex items-end justify-between gap-3 font-sans">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">
                        Phase 1 progress
                      </p>
                      <p className="mt-1 text-2xl font-bold">
                        {phaseOneSessions} of 36 sessions
                      </p>
                    </div>
                    <p className="text-sm font-semibold text-primary">
                      {Math.round((phaseOneSessions / 36) * 100)}%
                    </p>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-[width]"
                      style={{
                        width: `${Math.min(100, (phaseOneSessions / 36) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
                <div className="space-y-2 font-sans text-sm">
                  <p className="font-semibold">Waiting in Phase 2</p>
                  {[
                    'Day A · Chest + quad emphasis · 7 exercises',
                    'Day B · Back + posterior-chain emphasis · 7 exercises',
                    'Day C · Shoulders + arms emphasis · 9 exercises',
                  ].map((item) => (
                    <p
                      key={item}
                      className="rounded-xl border border-border/70 px-3 py-2 text-muted-foreground"
                    >
                      {item}
                    </p>
                  ))}
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={() => setPhaseUnlockOpen(false)}
                >
                  Keep training Phase 1
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Suspense>
      )}

      {exerciseDemoOpen && (
        <Suspense fallback={null}>
          <ExerciseDemoDialog
            exerciseName={exercise.name}
            open={exerciseDemoOpen}
            onOpenChange={setExerciseDemoOpen}
          />
        </Suspense>
      )}

      {activeTrainingTool && (
        <Suspense fallback={null}>
          <TrainingToolsDialog
            programmeId={programmeId}
            tool={activeTrainingTool}
            schedule={schedule}
            activeWeek={activeWeek}
            activeDay={activeDay}
            currentWeight={numberOrNull(
              loggerSnapshot.current?.sets[0]?.weight ?? '',
            )}
            onScheduleChange={(next) => {
              setSchedule(next);
              cacheSchedule(next);
            }}
            onClose={() => setActiveTrainingTool(null)}
          />
        </Suspense>
      )}

      {programOpen && (
        <Suspense fallback={null}>
          <ProgramEditorDialog
            programOpen={programOpen}
            programSaving={programSaving}
            setProgramOpen={setProgramOpen}
            activeDisplayWeek={activeDisplayWeek}
            activeDay={activeDay}
            activeWeek={activeWeek}
            programDraft={programDraft}
            entries={entries}
            setProgramDraft={setProgramDraft}
            moveProgramExercise={moveProgramExercise}
            addProgramExercise={addProgramExercise}
            saveProgram={saveProgram}
          />
        </Suspense>
      )}

      {sessionSummaryOpen && (
        <Suspense fallback={null}>
          <SessionSummaryDialog
            sessionSummaryOpen={sessionSummaryOpen}
            setSessionSummaryOpen={setSessionSummaryOpen}
            closeSessionSummary={closeSessionSummary}
            sessionCelebrationPending={sessionCelebrationPending}
            activeDay={activeDay}
            activePhase={activePhase}
            activeDisplayWeek={activeDisplayWeek}
            activeWeek={activeWeek}
            nextDay={nextSessionDay}
            currentSessionEntries={currentSessionEntries}
            currentSessionSets={currentSessionSets}
            currentSessionVolume={currentSessionVolume}
            currentSessionRecords={currentSessionRecords}
            sessionDurationMinutes={sessionDurationMinutes}
            previousSessionVolume={previousSessionVolume}
          />
        </Suspense>
      )}

      {personalRecordOpen && (
        <Suspense fallback={null}>
          <PersonalRecordDialog
            personalRecordOpen={personalRecordOpen}
            setPersonalRecordOpen={setPersonalRecordOpen}
            closePersonalRecord={closePersonalRecord}
            exerciseName={exercise.name}
            personalRecords={personalRecords}
          />
        </Suspense>
      )}

      {programmesOpen && (
        <Suspense fallback={null}>
          <ProgrammeManager
            programmeId={programmeId}
            onClose={() => setProgrammesOpen(false)}
            onBeforeStart={() => {
              if (
                hasPendingOutbox(window.localStorage) ||
                exerciseDraft.dirty ||
                saving ||
                programSaving ||
                undoing ||
                backupBusy ||
                dataActionLoading
              )
                throw new Error(
                  'Sync queued saves and finish the current draft before starting another programme. Export device recovery if a record needs review.',
                );
            }}
            onStarted={async () => {
              mutationSequence.current++;
              await refreshWorkoutData();
              setView('today');
              setNotice(
                'Previous programme archived safely. New programme starts at Phase 1, Week 1.',
              );
            }}
          />
        </Suspense>
      )}
      {(backupOpen || importOpen) && (
        <Suspense fallback={null}>
          <DataManagementDialogs
            backup={{
              open: backupOpen,
              busy: backupBusy,
              fileName: backupFileName,
              summary: backupSummary,
              onOpenChange: setBackupOpen,
              onPreviewFile: previewBackupFile,
              onRestore: restoreBackup,
            }}
            sheetImport={{
              open: importOpen,
              loading: loadingImport,
              importing: importingSheet,
              preview: importPreview,
              selectedKeys: selectedImportKeys,
              error: sheetImportError,
              onOpenChange: setImportOpen,
              onToggleItem: toggleImportItem,
              onImportSelected: importSelectedSheetEntries,
            }}
          />
        </Suspense>
      )}

      <nav
        aria-label="Primary navigation"
        className="beta-bottom-nav fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-2 pb-[max(.5rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_30px_rgb(15_23_42/7%)] backdrop-blur md:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-3">
          <NavButton
            view="today"
            active={view === 'today'}
            icon={Home}
            label="Today"
            onChange={setView}
            compact
          />
          <NavButton
            view="plan"
            active={view === 'plan'}
            icon={CalendarDays}
            label="Plan"
            onChange={setView}
            compact
          />
          <NavButton
            view="progress"
            active={view === 'progress'}
            icon={BarChart3}
            label="Progress"
            onChange={setView}
            compact
          />
        </div>
      </nav>
    </main>
  );
}
