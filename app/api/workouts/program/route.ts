import { validTrainingWeek } from '@/lib/training-weeks';
import { env } from 'cloudflare:workers';
import {
  activeProgrammeId,
  programmeGuardSql,
  programmeMatches,
} from '@/lib/programme-storage';

import {
  correctedExerciseName,
  routineForWeek,
  type TrainingDay,
} from '@/lib/routine';
import {
  sessionExerciseSelectColumns,
  type SessionExercise,
} from '@/lib/workout-types';

type ProgramPayload = {
  programmeId?: string;
  week?: unknown;
  day?: unknown;
  exercises?: unknown;
};

function cleanText(value: unknown, fallback: string, maxLength = 120) {
  const text = (
    typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  )
    .trim()
    .slice(0, maxLength);
  return text || fallback;
}

function normalizedExercise(
  value: unknown,
  week: number,
  day: TrainingDay,
  index: number,
): SessionExercise | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<SessionExercise>;
  const exerciseOrder = Number(candidate.exerciseOrder);
  const targetSets = Number(candidate.targetSets);
  const base = routineForWeek(week).find(
    (item) => item.day === day && item.order === exerciseOrder,
  );
  const custom = Boolean(candidate.custom) || exerciseOrder >= 100;
  if (
    !Number.isInteger(exerciseOrder) ||
    exerciseOrder < 1 ||
    exerciseOrder > 199 ||
    (!custom && !base) ||
    !Number.isInteger(targetSets) ||
    targetSets < 1 ||
    targetSets > 5
  )
    return null;

  return {
    week,
    day,
    exerciseOrder,
    displayOrder: index + 1,
    name: cleanText(candidate.name, base?.name ?? 'Custom exercise'),
    targetSets,
    repRange: cleanText(candidate.repRange, base?.repRange ?? '8–12', 40),
    rest: cleanText(candidate.rest, base?.rest ?? '90 sec', 40),
    muscles: cleanText(candidate.muscles, base?.muscles ?? 'Custom exercise'),
    alternative: cleanText(candidate.alternative, base?.alternative ?? 'None'),
    skipped: Boolean(candidate.skipped),
    custom,
    updatedAt: new Date().toISOString(),
  };
}

export async function POST(request: Request) {
  try {
    if (!env.DB) throw new Error('Workout database is unavailable.');
    const body = (await request.json()) as ProgramPayload;
    const programmeId = await activeProgrammeId(env.DB);
    if (!programmeMatches(body.programmeId, programmeId))
      return Response.json(
        {
          error:
            'This edit belongs to another programme. Reload before editing.',
        },
        { status: 409 },
      );
    const week = Number(body.week);
    const day = (
      typeof body.day === 'string' ? body.day : ''
    ).toUpperCase() as TrainingDay;
    if (!validTrainingWeek(week) || !['A', 'B', 'C'].includes(day)) {
      return Response.json(
        { error: 'Invalid workout session.' },
        { status: 400 },
      );
    }
    if (
      !Array.isArray(body.exercises) ||
      body.exercises.length < 1 ||
      body.exercises.length > 10
    ) {
      return Response.json(
        { error: 'A session must contain between 1 and 10 exercises.' },
        { status: 400 },
      );
    }

    const exercises = body.exercises.map((value, index) =>
      normalizedExercise(value, week, day, index),
    );
    if (exercises.some((exercise) => !exercise)) {
      return Response.json(
        { error: 'One or more session exercises are invalid.' },
        { status: 400 },
      );
    }
    const validExercises = exercises as SessionExercise[];
    if (
      new Set(validExercises.map((exercise) => exercise.exerciseOrder)).size !==
      validExercises.length
    ) {
      return Response.json(
        { error: 'Exercise identifiers must be unique.' },
        { status: 400 },
      );
    }

    const logged = await env.DB.prepare(
      `SELECT exercise_order AS exerciseOrder,exercise FROM workout_entries
       WHERE week = ? AND day = ? AND completed = 1`,
    )
      .bind(week, day)
      .all<{ exerciseOrder: number; exercise: string }>();
    if (
      logged.results.some((entry) => {
        const next = validExercises.find(
          (item) => item.exerciseOrder === entry.exerciseOrder,
        );
        return (
          !next ||
          (next.name !== entry.exercise &&
            next.name !==
              correctedExerciseName(
                week,
                day,
                entry.exerciseOrder,
                entry.exercise,
              ))
        );
      })
    ) {
      return Response.json(
        {
          error:
            'A logged exercise cannot be renamed or removed. Mark it skipped instead.',
        },
        { status: 409 },
      );
    }

    // Recheck the logged identities in the same transaction as the plan
    // replacement. A second device may have saved after the read above.
    const gate = `${programmeGuardSql} AND NOT EXISTS (
      SELECT 1 FROM workout_entries w WHERE w.week=? AND w.day=? AND w.completed=1
      AND NOT EXISTS (SELECT 1 FROM json_each(?) e
        WHERE json_extract(e.value,'$.exerciseOrder')=w.exercise_order
          AND json_extract(e.value,'$.exercise')=w.exercise))`;
    const args = [programmeId, week, day, JSON.stringify(logged.results)];
    const statements = [
      env.DB.prepare(`SELECT 1 WHERE ${gate}`).bind(...args),
      env.DB.prepare(
        `DELETE FROM session_exercises WHERE week = ? AND day = ? AND ${gate}`,
      ).bind(week, day, ...args),
      ...validExercises.map((exercise) =>
        env
          .DB!.prepare(`INSERT INTO session_exercises (
        week, day, exercise_order, display_order, name, target_sets, rep_range, rest,
        muscles, alternative, skipped, custom, updated_at
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${gate}`)
          .bind(
            exercise.week,
            exercise.day,
            exercise.exerciseOrder,
            exercise.displayOrder,
            exercise.name,
            exercise.targetSets,
            exercise.repRange,
            exercise.rest,
            exercise.muscles,
            exercise.alternative,
            exercise.skipped ? 1 : 0,
            exercise.custom ? 1 : 0,
            exercise.updatedAt,
            ...args,
          ),
      ),
    ];
    const [check] = await env.DB.batch(statements);
    if (!check.results.length)
      return Response.json(
        {
          error:
            'A workout or programme changed. Reload before editing the plan.',
        },
        { status: 409 },
      );
    if (!programmeMatches(programmeId, await activeProgrammeId(env.DB)))
      return Response.json(
        { error: 'The programme changed while editing. Reload.' },
        { status: 409 },
      );

    const saved = await env.DB.prepare(
      `SELECT ${sessionExerciseSelectColumns} FROM session_exercises WHERE week = ? AND day = ? ORDER BY display_order`,
    )
      .bind(week, day)
      .all<SessionExercise>();
    return Response.json({ ok: true, sessionExercises: saved.results });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Unable to update this session.',
      },
      { status: 500 },
    );
  }
}
