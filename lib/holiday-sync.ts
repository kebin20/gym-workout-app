import {
  acknowledgeOutbox,
  blockOutbox,
  confirmOutboxResponse,
  readOutbox,
  retryableStatus,
  singleFlight,
} from './workout-outbox';
import type { HolidayWorkoutEntry } from './holiday-workout-types';

export function pendingHoliday() {
  try {
    return readOutbox<HolidayWorkoutEntry>('holiday', localStorage);
  } catch {
    return [];
  }
}

export const activeHolidaySaves = new Set<string>();
export function syncHolidayQueue() {
  return singleFlight('holiday-outbox', async () => {
    if (!navigator.onLine) return;
    for (const item of pendingHoliday()) {
      if (item.blocked || activeHolidaySaves.has(item.revision)) continue;
      try {
        const response = await fetch('/api/holiday-workouts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload),
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) {
          await confirmOutboxResponse(response, 'holiday', item);
          acknowledgeOutbox('holiday', item, localStorage);
        } else if (!retryableStatus(response.status)) {
          const data = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          blockOutbox(
            'holiday',
            item,
            data.error ?? 'Review this Holiday save before syncing.',
            localStorage,
          );
        }
      } catch {
        /* Retry on reconnect, keeping the original request intact. */
      }
    }
  });
}
