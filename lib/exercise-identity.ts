import { phaseForWeek } from './training-weeks';
import { correctedExerciseName } from './routine';
import type { WorkoutEntry } from './workout-types';

function normalizeExerciseName(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function exerciseSlotIdentity(day: string, order: number, name: string) {
  return `${day}|${order}|${normalizeExerciseName(name)}`;
}

function recordedExerciseName(entry: WorkoutEntry) {
  return correctedExerciseName(
    entry.week,
    entry.day,
    entry.exerciseOrder,
    entry.exercise,
  );
}

export function exerciseIdentity(entry: WorkoutEntry) {
  return `${phaseForWeek(entry.week)}|${exerciseSlotIdentity(entry.day, entry.exerciseOrder, recordedExerciseName(entry))}`;
}

export function exerciseNameMatches(entry: WorkoutEntry, name: string) {
  return (
    normalizeExerciseName(recordedExerciseName(entry)) ===
    normalizeExerciseName(name)
  );
}

// Per-set effort is authoritative when present. Preserve zero and never copy
// legacy aggregate effort into individual sets. Only recorded working sets count.
export function effortValues(entry: WorkoutEntry): number[] {
  const values = ([1, 2, 3, 4, 5] as const).flatMap((set) => {
    const rir = entry[`set${set}Rir`];
    return (entry[`set${set}Reps`] ?? 0) > 0 &&
      rir != null &&
      Number.isFinite(rir) &&
      rir >= 0 &&
      rir <= 10
      ? [rir]
      : [];
  });
  return values.length
    ? values
    : entry.rir != null && entry.rir >= 0 && entry.rir <= 10
      ? [entry.rir]
      : [];
}

export function isTimedEntry(entry: Pick<WorkoutEntry, 'exercise' | 'target'>) {
  return (
    /\bsec(?:onds?)?\b/i.test(entry.target) || /\bplank\b/i.test(entry.exercise)
  );
}
export function formatSet(
  entry: WorkoutEntry,
  set: { weight?: number | null; reps: number },
) {
  const timed = isTimedEntry(entry);
  const unit = timed ? ' sec' : set.weight == null ? ' reps' : '';
  return (set.weight == null ? '' : set.weight + ' kg × ') + set.reps + unit;
}
