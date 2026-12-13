import type { WorkoutEntry } from '@/lib/workout-types';
import { exerciseIdentity, isTimedEntry } from './exercise-identity';

const setNumbers = [1, 2, 3, 4, 5] as const;

export function workoutMetrics(entry: WorkoutEntry) {
  let maxWeight = 0;
  let maxReps = 0;
  let volume = 0;
  let estimatedMax = 0;
  const timed = isTimedEntry(entry);
  let longestHold = 0;
  let sets = 0;

  for (const set of setNumbers) {
    const weight = Number(entry[`set${set}Weight`] ?? 0);
    const reps = Number(entry[`set${set}Reps`] ?? 0);
    if (reps <= 0) continue;
    sets += 1;
    if (timed) {
      longestHold = Math.max(longestHold, reps);
      continue;
    }
    maxWeight = Math.max(maxWeight, weight);
    maxReps = Math.max(maxReps, reps);
    volume += weight * reps;
    if (weight > 0)
      estimatedMax = Math.max(estimatedMax, weight * (1 + reps / 30));
  }

  return {
    sets,
    timed,
    longestHold,
    maxWeight: Math.round(maxWeight * 10) / 10,
    maxReps,
    volume: Math.round(volume * 10) / 10,
    estimatedMax: Math.round(estimatedMax * 10) / 10,
  };
}

type Metrics = ReturnType<typeof workoutMetrics>;

const recordMetrics = [
  ['maxWeight', 'Heaviest weight'],
  ['longestHold', 'Longest hold'],
  ['maxReps', 'Most reps'],
  ['volume', 'Exercise volume'],
  ['estimatedMax', 'Estimated strength'],
] as const;

function compareRecords(current: Metrics, best: Metrics | undefined) {
  return best && current.sets > 0
    ? recordMetrics.filter(([metric]) => current[metric] > best[metric])
    : [];
}

function updateBests(best: Metrics | undefined, current: Metrics): Metrics {
  if (!best) return { ...current };
  for (const [metric] of recordMetrics) {
    best[metric] = Math.max(best[metric], current[metric]);
  }
  return best;
}

export function personalRecordsFor(
  entry: WorkoutEntry,
  history: WorkoutEntry[],
) {
  const identity = exerciseIdentity(entry);
  let best: Metrics | undefined;
  for (const candidate of history) {
    if (
      candidate.completed &&
      candidate.week < entry.week &&
      exerciseIdentity(candidate) === identity
    )
      best = updateBests(best, workoutMetrics(candidate));
  }
  return compareRecords(workoutMetrics(entry), best).map(([, label]) => label);
}

export function totalPersonalRecords(entries: WorkoutEntry[]) {
  const sorted = entries
    .filter((entry) => entry.completed)
    .sort((left, right) => left.week - right.week);
  const previous = new Map<string, Metrics>();
  const currentWeek = new Map<string, Metrics>();
  let week: number | undefined;
  let count = 0;

  for (const entry of sorted) {
    if (entry.week !== week) {
      // An entry can only set a record against strictly earlier weeks.
      for (const [identity, metrics] of currentWeek)
        previous.set(identity, updateBests(previous.get(identity), metrics));
      currentWeek.clear();
      week = entry.week;
    }
    const identity = exerciseIdentity(entry);
    const metrics = workoutMetrics(entry);
    count += compareRecords(metrics, previous.get(identity)).length;
    currentWeek.set(identity, updateBests(currentWeek.get(identity), metrics));
  }
  return count;
}
