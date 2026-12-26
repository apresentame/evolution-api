import { drainPendingWork, trackPendingWork } from '@utils/pendingWork';
import { expect, it } from 'vitest';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

it('waits for tracked work, including what starts meanwhile and what fails', async () => {
  const done: string[] = [];
  trackPendingWork(
    wait(10).then(() => {
      trackPendingWork(wait(10).then(() => done.push('second')));
      done.push('first');
    }),
  );
  trackPendingWork(Promise.reject(new Error('webhook down'))).catch(() => done.push('failed'));

  expect(await drainPendingWork(2000)).toBe(0);
  expect(done.sort()).toEqual(['failed', 'first', 'second']);
});

it('gives up at the deadline and tells how many were left', async () => {
  trackPendingWork(wait(300));
  expect(await drainPendingWork(20)).toBe(1);
  expect(await drainPendingWork(2000)).toBe(0);
});
