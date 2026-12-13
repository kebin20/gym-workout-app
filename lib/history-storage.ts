import type { WorkoutEntry } from './workout-types';
import { previousTrainingWeek } from './training-weeks';

export type HistorySnapshot = {
  entries: WorkoutEntry[];
  programmeId: string;
  syncedAt: string | null;
  cachedAt: number;
  resumeWeek?: number;
  totalRows?: number;
  // For cross-tab change detection only. A partial snapshot is never a delta base.
  historyRevision?: string | null;
};

export const historyStorageKey = 'liftline.workout-entries.v1';
export const storageWarningEvent = 'liftline:storage-warning';
export function warnStorage(message: string) {
  window.dispatchEvent(
    new CustomEvent(storageWarningEvent, { detail: message }),
  );
}

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('liftline-history', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('confirmed');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('History storage blocked'));
    request.onsuccess = () => resolve(request.result);
  });
}

async function accessHistory(
  write?: HistorySnapshot,
): Promise<HistorySnapshot | undefined> {
  const db = await openHistory();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('confirmed', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('confirmed');
      const result = write ? store.put(write, 'latest') : store.get('latest');
      tx.oncomplete = () => resolve(write ? undefined : result.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function expandHistory(summary: HistorySnapshot) {
  try {
    const full = await Promise.race([
      accessHistory(),
      new Promise<undefined>((resolve) => setTimeout(resolve, 2500)),
    ]);
    if (
      full?.programmeId === summary.programmeId &&
      full.cachedAt === summary.cachedAt &&
      full.entries?.length === summary.totalRows
    )
      return full;
  } catch {
    /* The network can still recover the complete snapshot. */
  }
  warnStorage(
    'Only recent workouts are cached. Reconnect to refresh your full history.',
  );
  return null;
}

let generation = 0;
let writes = Promise.resolve();
export function storeHistory(snapshot: HistorySnapshot, resumeWeek?: number) {
  const revision = ++generation;
  const saveLocal = (value: HistorySnapshot) =>
    localStorage.setItem(historyStorageKey, JSON.stringify(value));
  if (!resumeWeek) {
    try {
      saveLocal(snapshot);
      return;
    } catch {
      /* Use IndexedDB on low quota too. */
    }
  }
  const keepWeek = resumeWeek ?? snapshot.entries.at(-1)?.week ?? 1;
  // Serialize writes. Never replace the old complete cache with a partial
  // launch copy until the complete new snapshot has committed.
  writes = writes.then(async () => {
    if (revision !== generation) return;
    try {
      await accessHistory(snapshot);
      if (revision !== generation) return;
      const previous = previousTrainingWeek(keepWeek);
      saveLocal({
        ...snapshot,
        syncedAt: null,
        historyRevision: snapshot.syncedAt,
        totalRows: snapshot.entries.length,
        resumeWeek: keepWeek,
        entries: snapshot.entries.filter(
          (entry) => entry.week === keepWeek || entry.week === previous,
        ),
      });
    } catch {
      if (revision !== generation) return;
      try {
        saveLocal(snapshot);
      } catch {
        warnStorage(
          'Workout history could not be cached on this device. Stay online and export a backup.',
        );
      }
    }
  });
}
