import { correctedExerciseName, type TrainingDay } from '@/lib/routine';

export type SyncStatus = 'pending' | 'synced' | 'failed' | 'not_applicable';

export type SetRirValues = {
  set1Rir?: number | null;
  set2Rir?: number | null;
  set3Rir?: number | null;
  set4Rir?: number | null;
  set5Rir?: number | null;
};

export type WorkoutEntry = SetRirValues & {
  programmeId?: string;
  id?: number;
  week: number;
  day: TrainingDay;
  exerciseOrder: number;
  exercise: string;
  target: string;
  set1Weight: number | null;
  set1Reps: number | null;
  set2Weight: number | null;
  set2Reps: number | null;
  set3Weight: number | null;
  set3Reps: number | null;
  set4Weight?: number | null;
  set4Reps?: number | null;
  set5Weight?: number | null;
  set5Reps?: number | null;
  setCount?: number | null;
  rir: number | null;
  notes: string;
  completed: boolean | number;
  completedAt?: string | null;
  syncStatus?: SyncStatus;
  sheetSyncedAt?: string | null;
  syncError?: string | null;
  updatedAt?: string;
  offlinePending?: boolean;
  serverRevision?: number;
};

export type SessionExercise = {
  id?: number;
  week: number;
  day: TrainingDay;
  exerciseOrder: number;
  displayOrder: number;
  name: string;
  targetSets: number;
  repRange: string;
  rest: string;
  muscles: string;
  alternative: string;
  skipped: boolean | number;
  custom: boolean | number;
  updatedAt?: string;
};

export const workoutSelectColumns = `id, week, day, exercise_order AS exerciseOrder, exercise, target,
  set1_weight AS set1Weight, set1_reps AS set1Reps, set2_weight AS set2Weight,
  set2_reps AS set2Reps, set3_weight AS set3Weight, set3_reps AS set3Reps,
  set4_weight AS set4Weight, set4_reps AS set4Reps, set5_weight AS set5Weight,
  set5_reps AS set5Reps, set_count AS setCount,
  rir, set1_rir AS set1Rir, set2_rir AS set2Rir, set3_rir AS set3Rir,
  set4_rir AS set4Rir, set5_rir AS set5Rir,
  notes, completed, completed_at AS completedAt, sync_status AS syncStatus,
  sheet_synced_at AS sheetSyncedAt, sync_error AS syncError, updated_at AS updatedAt, server_revision AS serverRevision`;

export const sessionExerciseSelectColumns = `id, week, day, exercise_order AS exerciseOrder,
  display_order AS displayOrder, name, target_sets AS targetSets, rep_range AS repRange,
  rest, muscles, alternative, skipped, custom, updated_at AS updatedAt`;

// A sync status update changes the delivery revision, but not workout content.
export function workoutContent(entry: WorkoutEntry) {
  return JSON.stringify([
    entry.week,
    entry.day,
    entry.exerciseOrder,
    correctedExerciseName(
      entry.week,
      entry.day,
      entry.exerciseOrder,
      entry.exercise,
    ),
    entry.target,
    entry.setCount,
    Boolean(entry.completed),
    entry.completedAt,
    entry.rir,
    entry.notes,
    ...([1, 2, 3, 4, 5] as const).flatMap((n) => [
      entry[`set${n}Weight`],
      entry[`set${n}Reps`],
      entry[`set${n}Rir`],
    ]),
  ]);
}
