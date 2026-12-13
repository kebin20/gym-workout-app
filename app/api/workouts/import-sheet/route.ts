import { env } from 'cloudflare:workers';
import { activeProgrammeId } from '@/lib/programme-storage';

import {
  readWorkoutEntriesFromSheet,
  type WorkoutSheetEntry,
} from '@/lib/google-sheet-sync';
import { routine, targetLabel, type TrainingDay } from '@/lib/routine';
import { workoutSelectColumns } from '@/lib/workout-types';

type ImportRequest = {
  keys?: unknown;
  overwriteKeys?: unknown;
  revisions?: Record<string, number | null>;
  reviewed?: Record<string, WorkoutSheetEntry>;
};

function entryKey(
  entry: Pick<WorkoutSheetEntry, 'week' | 'day' | 'exerciseOrder'>,
) {
  return `${Number(entry.week)}|${String(entry.day).toUpperCase()}|${Number(entry.exerciseOrder)}`;
}

function nullableNumber(value: unknown) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizedEntry(entry: WorkoutSheetEntry): WorkoutSheetEntry | null {
  for (const set of [1, 2, 3, 4, 5] as const) {
    const effort = entry[`set${set}Rir`];
    if (
      effort != null &&
      (!Number.isInteger(effort) || effort < 0 || effort > 10)
    )
      return null;
  }
  const week = Number(entry.week);
  const day = String(entry.day).trim().toUpperCase() as TrainingDay;
  const exerciseOrder = Number(entry.exerciseOrder);
  const exercise = routine.find(
    (item) => item.day === day && item.order === exerciseOrder,
  );
  if (!Number.isInteger(week) || week < 1 || week > 12 || !exercise)
    return null;

  return {
    ...entry,
    // The Sheet has no weight/reps columns for sets 4–5. Empty effort
    // cells must not clear the only record of effort for those sets.
    set4Rir: entry.set4Rir ?? undefined,
    set5Rir: entry.set5Rir ?? undefined,
    week,
    day,
    exerciseOrder,
    exercise: exercise.name,
    target: targetLabel(exercise),
    set1Weight: nullableNumber(entry.set1Weight),
    set1Reps: nullableNumber(entry.set1Reps),
    set2Weight: nullableNumber(entry.set2Weight),
    set2Reps: nullableNumber(entry.set2Reps),
    set3Weight: nullableNumber(entry.set3Weight),
    set3Reps: nullableNumber(entry.set3Reps),
    set4Weight: null,
    set4Reps: null,
    set5Weight: null,
    set5Reps: null,
    setCount: Math.max(
      exercise.targetSets,
      entry.set3Reps != null ? 3 : entry.set2Reps != null ? 2 : 1,
    ),
    rir: nullableNumber(entry.rir),
    notes: String(entry.notes ?? '').slice(0, 1000),
    completed: Boolean(entry.completed),
    completedAt: entry.completedAt || null,
  };
}

function workoutValuesMatch(left: WorkoutSheetEntry, right: WorkoutSheetEntry) {
  return (
    left.set1Weight === right.set1Weight &&
    left.set1Reps === right.set1Reps &&
    left.set2Weight === right.set2Weight &&
    left.set2Reps === right.set2Reps &&
    left.set3Weight === right.set3Weight &&
    left.set3Reps === right.set3Reps &&
    left.rir === right.rir &&
    [1, 2, 3, 4, 5].every(
      (set) =>
        // Old connectors cannot represent per-set RIR. Do not interpret missing
        // fields as a request to clear effort already recorded in Liftline.
        left[`set${set}Rir` as keyof WorkoutSheetEntry] === undefined ||
        (left[`set${set}Rir` as keyof WorkoutSheetEntry] ?? null) ===
          (right[`set${set}Rir` as keyof WorkoutSheetEntry] ?? null),
    ) &&
    String(left.notes ?? '') === String(right.notes ?? '') &&
    Boolean(left.completed) === Boolean(right.completed)
  );
}

function validKeys(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (key): key is string =>
          typeof key === 'string' && /^([1-9]|1[0-2])\|[ABC]\|[1-7]$/.test(key),
      ),
    ),
  ];
}

async function loadComparison() {
  if (!env.DB) throw new Error('Workout database is unavailable.');
  if ((await activeProgrammeId(env.DB)) !== 'initial')
    throw new Error(
      'The Google Sheet belongs to the original programme. Later programmes use JSON backups and PDF reports.',
    );
  const sheetResult = await readWorkoutEntriesFromSheet();
  if (!sheetResult.ok)
    throw new Error(sheetResult.message ?? 'Unable to read the Google Sheet.');

  const localResults = await env.DB.prepare(
    `SELECT ${workoutSelectColumns} FROM workout_entries WHERE week BETWEEN 1 AND 12 AND exercise_order < 100`,
  ).all<WorkoutSheetEntry & { serverRevision: number }>();
  const localByKey = new Map(
    localResults.results.map((entry) => [entryKey(entry), entry]),
  );
  const sourceEntries = sheetResult.entries
    .map(normalizedEntry)
    .filter((entry): entry is WorkoutSheetEntry => Boolean(entry?.completed))
    .sort(
      (left, right) =>
        left.week - right.week ||
        left.day.localeCompare(right.day) ||
        left.exerciseOrder - right.exerciseOrder,
    );

  const items = sourceEntries.map((source) => {
    const key = entryKey(source);
    const existing = localByKey.get(key);
    const status = !existing
      ? 'new'
      : workoutValuesMatch(source, existing)
        ? 'unchanged'
        : 'protected';
    return {
      key,
      status,
      source,
      liftlineUpdatedAt: existing?.updatedAt ?? null,
      revision: existing?.serverRevision ?? null,
      sheetCompletedAt: source.completedAt ?? null,
    };
  });

  return {
    items,
    localByKey,
    sourceByKey: new Map(
      sourceEntries.map((entry) => [entryKey(entry), entry]),
    ),
  };
}

export async function GET() {
  try {
    const { items } = await loadComparison();
    return Response.json({
      ok: true,
      items,
      summary: {
        new: items.filter((item) => item.status === 'new').length,
        unchanged: items.filter((item) => item.status === 'unchanged').length,
        protected: items.filter((item) => item.status === 'protected').length,
      },
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        items: [],
        message:
          error instanceof Error
            ? error.message
            : 'Unable to preview the Google Sheet.',
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!env.DB) throw new Error('Workout database is unavailable.');
    const body = (await request.json()) as ImportRequest;
    const keys = validKeys(body.keys);
    const overwriteKeys = new Set(validKeys(body.overwriteKeys));
    if (keys.length === 0)
      return Response.json({
        ok: true,
        imported: 0,
        protected: 0,
        unchanged: 0,
      });

    const { localByKey, sourceByKey } = await loadComparison();
    const now = new Date().toISOString();
    const statements = [];
    let protectedCount = 0;
    let unchanged = 0;

    for (const key of keys) {
      const source = sourceByKey.get(key);
      const reviewed = body.reviewed?.[key];
      // Re-reading Sheets must not silently substitute different values for
      // the ones selected on the preview screen.
      if (
        !source ||
        (body.reviewed &&
          (!reviewed ||
            !workoutValuesMatch(source, reviewed) ||
            !workoutValuesMatch(reviewed, source) ||
            reviewed.completedAt !== source.completedAt))
      ) {
        protectedCount += 1;
        continue;
      }
      const existing = localByKey.get(key);
      if (existing && workoutValuesMatch(source, existing)) {
        unchanged += 1;
        continue;
      }
      if (
        (existing &&
          (!overwriteKeys.has(key) ||
            existing.serverRevision !== body.revisions?.[key])) ||
        (!existing && overwriteKeys.has(key))
      ) {
        protectedCount += 1;
        continue;
      }

      statements.push(
        env.DB.prepare(`INSERT INTO workout_entries (
        week, day, exercise_order, exercise, target, set1_weight, set1_reps, set2_weight,
        set2_reps, set3_weight, set3_reps, set4_weight, set4_reps, set5_weight, set5_reps,
        set_count, rir, notes, completed, completed_at, sync_status, sheet_synced_at, sync_error, updated_at,
        set1_rir, set2_rir, set3_rir, set4_rir, set5_rir
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'synced', ?, NULL, ?, ?, ?, ?, ?, ? WHERE COALESCE((SELECT value FROM app_settings WHERE key='programmeId'),'initial')='initial'
      AND (? IS NULL OR EXISTS(SELECT 1 FROM workout_entries WHERE week=? AND day=? AND exercise_order=? AND server_revision=?))
      ON CONFLICT(week, day, exercise_order) DO UPDATE SET
        set1_weight = excluded.set1_weight, set1_reps = excluded.set1_reps,
        set2_weight = excluded.set2_weight, set2_reps = excluded.set2_reps,
        set3_weight = excluded.set3_weight, set3_reps = excluded.set3_reps,
        set_count = MAX(COALESCE(workout_entries.set_count,1),excluded.set_count,
          CASE WHEN workout_entries.set5_reps IS NOT NULL THEN 5 WHEN workout_entries.set4_reps IS NOT NULL THEN 4 ELSE 1 END),
        rir = excluded.rir, notes = excluded.notes, completed = 1,
        completed_at = COALESCE(workout_entries.completed_at,excluded.completed_at), sync_status = 'synced',
        sheet_synced_at = excluded.sheet_synced_at, sync_error = NULL,
        updated_at = excluded.updated_at,
        set1_rir = CASE WHEN ? THEN excluded.set1_rir ELSE workout_entries.set1_rir END,
        set2_rir = CASE WHEN ? THEN excluded.set2_rir ELSE workout_entries.set2_rir END,
        set3_rir = CASE WHEN ? THEN excluded.set3_rir ELSE workout_entries.set3_rir END,
        set4_rir = CASE WHEN ? THEN excluded.set4_rir ELSE workout_entries.set4_rir END,
        set5_rir = CASE WHEN ? THEN excluded.set5_rir ELSE workout_entries.set5_rir END
        WHERE workout_entries.server_revision = ?`).bind(
          source.week,
          source.day,
          source.exerciseOrder,
          source.exercise,
          source.target,
          source.set1Weight,
          source.set1Reps,
          source.set2Weight,
          source.set2Reps,
          source.set3Weight,
          source.set3Reps,
          source.set4Weight ?? null,
          source.set4Reps ?? null,
          source.set5Weight ?? null,
          source.set5Reps ?? null,
          source.setCount ?? null,
          source.rir,
          source.notes ?? '',
          source.completedAt ?? null,
          now,
          now,
          source.set1Rir ?? null,
          source.set2Rir ?? null,
          source.set3Rir ?? null,
          source.set4Rir ?? null,
          source.set5Rir ?? null,
          existing?.serverRevision ?? null,
          source.week,
          source.day,
          source.exerciseOrder,
          existing?.serverRevision ?? null,
          source.set1Rir === undefined ? 0 : 1,
          source.set2Rir === undefined ? 0 : 1,
          source.set3Rir === undefined ? 0 : 1,
          source.set4Rir === undefined ? 0 : 1,
          source.set5Rir === undefined ? 0 : 1,
          existing?.serverRevision ?? null,
        ),
      );
    }

    const results = statements.length ? await env.DB.batch(statements) : [];
    const imported = results.filter((row) => row.meta.changes > 0).length;
    protectedCount += statements.length - imported;
    if ((await activeProgrammeId(env.DB)) !== 'initial')
      return Response.json(
        {
          ok: false,
          imported: 0,
          message:
            'The programme changed while importing. Reload; Sheet records have not been applied to the new programme.',
        },
        { status: 409 },
      );
    return Response.json({
      ok: true,
      imported,
      protected: protectedCount,
      unchanged,
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        imported: 0,
        message:
          error instanceof Error
            ? error.message
            : 'Unable to import the Google Sheet.',
      },
      { status: 502 },
    );
  }
}
