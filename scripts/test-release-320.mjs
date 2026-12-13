import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routeFixture } from './route-test-harness.mjs';

function fixture(t, options) {
  const f = routeFixture(options);
  t.after(async () => {
    await f.settled();
    f.close();
  });
  return f;
}
const request = (body, method = 'POST') =>
  new Request('https://liftline.test/', {
    method: method === 'PATCH' ? 'PATCH' : 'POST',
    body: JSON.stringify(body),
  });
const time = '2026-10-01T06:00:00.000Z';
const base = {
  week: 1,
  day: 'A',
  exerciseOrder: 1,
  setCount: 1,
  set1Weight: 40,
  set1Reps: 8,
  completed: true,
  expectedExercise: 'Back Squat or Hack Squat',
  clientUpdatedAt: time,
  completedAt: time,
  expectedUpdatedAt: null,
};
async function success(response) {
  assert.equal(
    response.status,
    200,
    response.ok ? '' : await response.clone().text(),
  );
  return response.json();
}
async function save(f, payload = base) {
  const data = await success(
    await f.load('app/api/workouts/route.ts').POST(request(payload)),
  );
  await f.settled();
  return data.entry;
}

test('offline saves cannot attach to a substituted exercise or rename a logged exercise', async (t) => {
  const f = fixture(t);
  const plan = f.load('lib/session-plan.ts').defaultSessionPlan(1, 'A');
  const update = () =>
    f
      .load('app/api/workouts/program/route.ts')
      .POST(request({ week: 1, day: 'A', exercises: plan }));
  plan[0].name = 'Goblet Squat';
  await success(await update());
  assert.equal(
    (await f.load('app/api/workouts/route.ts').POST(request(base))).status,
    409,
  );
  assert.equal(
    f.sqlite.prepare('SELECT count(*) AS n FROM workout_entries').get().n,
    0,
  );
  await save(f, { ...base, expectedExercise: plan[0].name });
  plan[0].name = base.expectedExercise;
  assert.equal((await update()).status, 409);
});

test('a workout logged during a plan change leaves the original plan intact', async (t) => {
  const f = fixture(t, {
    beforeBatch(statements, db) {
      if (
        !statements.some((s) => s.sql.includes('DELETE FROM session_exercises'))
      )
        return;
      db.prepare(
        "INSERT INTO workout_entries (week,day,exercise_order,exercise,target,completed,updated_at) VALUES (1,'A',1,?,'1 × 8',1,?)",
      ).run(base.expectedExercise, time);
    },
  });
  const plan = f.load('lib/session-plan.ts').defaultSessionPlan(1, 'A');
  plan[0].name = 'Replacement';
  const result = await f
    .load('app/api/workouts/program/route.ts')
    .POST(request({ week: 1, day: 'A', exercises: plan }));
  assert.equal(result.status, 409);
  assert.equal(
    f.sqlite.prepare('SELECT COUNT(*) AS n FROM session_exercises').get().n,
    0,
  );
  assert.equal(
    f.sqlite.prepare('SELECT exercise FROM workout_entries').get().exercise,
    base.expectedExercise,
  );
});

test('Holiday confirms identical retries, refuses same-time collisions and requires the reviewed version for edits', async (t) => {
  const f = fixture(t);
  const holiday = f.load('app/api/holiday-workouts/route.ts');
  const payload = {
    sessionId: 'holiday-test-0001',
    sessionDate: '2026-10-01',
    sessionType: 'A',
    exerciseOrder: 1,
    metric: 'reps',
    exercise: 'Squat',
    target: '1 × 8',
    set1Value: 8,
    completed: true,
    setCount: 1,
    clientUpdatedAt: time,
    completedAt: time,
    expectedUpdatedAt: null,
  };
  const send = (fields = {}) =>
    holiday.POST(request({ ...payload, ...fields }));
  const first = await success(await send());
  await f.settled();
  await success(await send());
  assert.equal((await send({ set1Value: 9 })).status, 409);
  const later = { set1Value: 10, clientUpdatedAt: '2026-10-02T06:00:00.000Z' };
  assert.equal((await send(later)).status, 409);
  await success(
    await send({ ...later, expectedUpdatedAt: first.entry.updatedAt }),
  );
  assert.equal(
    (
      await send({
        ...later,
        expectedUpdatedAt: time,
        clientUpdatedAt: '2026-10-03T06:00:00.000Z',
        set1Value: 12,
      })
    ).status,
    409,
  );
  assert.equal(
    f.sqlite.prepare('SELECT set1_value FROM holiday_workout_entries').get()
      .set1_value,
    10,
  );
});

test('history accepts a Sheet-only revision but rejects stale edits to the same workout', async (t) => {
  let racing = true;
  const f = fixture(t, {
    beforeRun(sql, db) {
      if (racing && sql.includes('UPDATE workout_entries SET set1_weight')) {
        racing = false;
        db.exec(
          "UPDATE workout_entries SET sheet_synced_at='2026-11-04T06:00:00.000Z'",
        );
      }
    },
  });
  const orig = await save(f);
  const fields = f.load('lib/workout-history-edit.ts');
  const correction = {
    ...fields.historyFields(fields.historyValues(orig)),
    id: orig.id,
    expectedUpdatedAt: orig.updatedAt,
    expectedContent: f.load('lib/workout-types.ts').workoutContent(orig),
    expectedServerRevision: orig.serverRevision,
    programmeId: 'initial',
    set1Weight: 88,
  };
  const patch = () =>
    f.load('app/api/workouts/route.ts').PATCH(request(correction, 'PATCH'));
  assert.notEqual(
    f.sqlite.prepare('SELECT server_revision FROM workout_entries').get()
      .server_revision,
    orig.serverRevision,
  );
  const updated = await success(await patch());
  assert.equal(racing, false);
  assert.equal(updated.entry.set1Weight, 88);
  assert.equal(updated.entry.completedAt, orig.completedAt);
  assert.equal((await patch()).status, 409);
});

test('manual Sheet overwrite retains extra sets and rejects stale previews even during the write', async (t) => {
  let racing = false;
  const sheetEntries = [
    { ...base, set1Weight: 77, set4Rir: null, set5Rir: null },
  ];
  const f = fixture(t, {
    sheetEntries,
    beforeBatch(_, db) {
      if (racing) {
        racing = false;
        db.exec("UPDATE workout_entries SET notes='device change'");
      }
    },
  });
  await save(f, {
    ...base,
    setCount: 5,
    set2Reps: 8,
    set3Reps: 8,
    set4Weight: 80,
    set4Reps: 6,
    set4Rir: 0,
    set5Weight: 81,
    set5Reps: 5,
    set5Rir: 1,
  });
  const route = f.load('app/api/workouts/import-sheet/route.ts');
  const preview = async () =>
    (await success(await route.GET())).items[0].revision;
  const write = async (revision, source) =>
    success(
      await route.POST(
        request({
          keys: ['1|A|1'],
          overwriteKeys: ['1|A|1'],
          revisions: { '1|A|1': revision },
          reviewed: source ? { '1|A|1': source } : undefined,
        }),
      ),
    );
  const version = await preview();
  const source = (await success(await route.GET())).items[0].source;
  assert.equal((await write(version, source)).imported, 1);
  const read = () => f.sqlite.prepare('SELECT * FROM workout_entries').get();
  const row = read();
  assert.deepEqual(
    [
      row.set_count,
      row.set4_weight,
      row.set4_reps,
      row.set4_rir,
      row.set5_weight,
      row.set5_reps,
      row.set5_rir,
    ],
    [5, 80, 6, 0, 81, 5, 1],
  );
  sheetEntries[0].set1Weight = 105;
  assert.equal((await write(version)).protected, 1);
  const current = await preview();
  const reviewed = (await success(await route.GET())).items[0].source;
  sheetEntries[0].set1Weight = 106;
  const changedSource = await success(
    await route.POST(
      request({
        keys: ['1|A|1'],
        overwriteKeys: ['1|A|1'],
        revisions: { '1|A|1': current },
        reviewed: { '1|A|1': reviewed },
      }),
    ),
  );
  assert.equal(changedSource.protected, 1);
  assert.equal(read().set1_weight, 77);
  racing = true;
  assert.equal((await write(current)).protected, 1);
  assert.equal(read().notes, 'device change');
  assert.equal(read().set1_weight, 77);
});

test('timed records use seconds and never contribute kg × seconds to volume or estimated strength', (t) => {
  const f = fixture(t);
  const metrics = f.load('lib/workout-metrics.ts');
  const hold = {
    ...base,
    exercise: 'Weighted plank',
    target: '2 × 45 sec',
    set1Reps: 45,
    set1Weight: 10,
  };
  const result = metrics.workoutMetrics(hold);
  assert.deepEqual(
    [result.longestHold, result.estimatedMax, result.volume, result.maxReps],
    [45, 0, 0, 0],
  );
  const longer = { ...hold, week: 2, set1Reps: 50 };
  assert.deepEqual(
    [...metrics.personalRecordsFor(longer, [hold])],
    ['Longest hold'],
  );
  assert.equal(metrics.totalPersonalRecords([longer, hold]), 1);
  assert.equal(
    metrics.workoutMetrics({ ...base, exercise: 'Squat', target: '3 × 8' })
      .volume,
    320,
  );
});

test('setting aside a blocked save keeps every revision and never removes it on quota failure', (t) => {
  const f = fixture(t);
  const outbox = f.load('lib/workout-outbox.ts');
  const map = new Map();
  let quota = false;
  const storage = {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i],
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) {
      if (quota) throw Error('Quota');
      map.set(key, value);
    },
    removeItem: (key) => map.delete(key),
  };
  const item = { key: 'A|1', payload: base, record: base, revision: 'a' };
  for (const revision of ['a', 'b'])
    outbox.enqueueOutbox(
      'workout',
      { ...item, revision, blocked: 'conflict' },
      storage,
    );
  const latest = outbox.readOutbox('workout', storage)[0];
  quota = true;
  assert.throws(
    () => outbox.setAsideBlocked('workout', latest, storage),
    /Quota/,
  );
  assert.equal(map.size, 2);
  quota = false;
  outbox.setAsideBlocked('workout', latest, storage);
  assert.equal(outbox.readOutbox('workout', storage).length, 0);
  assert.equal(
    Object.keys(JSON.parse(map.get('liftline.set-aside.v1.workout.b'))).length,
    2,
  );
});

test('large programme archive survives preview and restore without double-encoding the snapshot', async (t) => {
  const f = fixture(t);
  const routine = f.load('lib/routine.ts').routine;
  const insert = f.sqlite.prepare(
    "INSERT INTO workout_entries (week,day,exercise_order,exercise,target,set1_weight,set1_reps,set_count,completed,completed_at,updated_at,sync_status,notes) VALUES (?,?,?,?,'1 × 8',50,8,1,1,?,?,'synced',?)",
  );
  for (let i = 1; i <= 156; i++)
    for (const exercise of routine)
      insert.run(
        i > 12 ? i + 12 : i,
        exercise.day,
        exercise.order,
        exercise.name,
        time,
        time,
        'a'.repeat(40),
      );
  const archive = () =>
    f.load('app/api/programmes/route.ts').POST(
      request({
        programmeId: 'initial',
        startDate: '2027-01-04',
        confirm: 'ARCHIVE',
      }),
    );
  f.sqlite.exec("UPDATE workout_entries SET notes=printf('%0800d',1)");
  assert.equal((await archive()).status, 409);
  assert.equal(
    f.sqlite.prepare('SELECT count(*) AS n FROM workout_entries').get().n,
    156 * routine.length,
  );
  f.sqlite.exec("UPDATE workout_entries SET notes=printf('%040d',1)");
  await success(await archive());
  const backup = await success(
    await f.load('app/api/workouts/backup/route.ts').GET(),
  );
  const raw = backup.archives[0].snapshot;
  assert.ok(
    Buffer.byteLength(JSON.stringify(raw)) > 1900000,
    Buffer.byteLength(raw).toString(),
  );
  const other = fixture(t);
  const restore = (mode) =>
    other
      .load('app/api/workouts/backup/route.ts')
      .POST(request({ mode, backup }));
  await success(await restore('preview'));
  assert.equal(
    other.sqlite.prepare('SELECT count(*) AS n FROM programme_archives').get()
      .n,
    0,
  );
  await success(await restore('restore'));
  assert.equal(
    other.sqlite.prepare('SELECT snapshot FROM programme_archives').get()
      .snapshot === raw,
    true,
  );
});
