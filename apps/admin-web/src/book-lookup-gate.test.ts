import { describe, expect, it } from 'vitest';
import { createBookLookupGate } from './book-lookup-gate';

describe('HQ ISBN lookup request freshness', () => {
  it('rejects older replies when a newer ISBN search has started', async () => {
    const gate = createBookLookupGate();
    const oldRequest = gate.start();
    const newRequest = gate.start();
    const newer = await Promise.resolve({ title: 'New ISBN result' });
    const older = await Promise.resolve({ title: 'Old ISBN result' });
    let title = '';
    if (gate.current(newRequest)) title = newer.title;
    if (gate.current(oldRequest)) title = older.title;
    expect(title).toBe('New ISBN result');
  });

  it('rejects pending reply after manual ISBN, title or price edit and unmount', () => {
    const gate = createBookLookupGate();
    const pending = gate.start();
    gate.invalidate();
    expect(gate.current(pending)).toBe(false);
    const next = gate.start();
    expect(gate.current(next)).toBe(true);
    gate.invalidate();
    expect(gate.current(next)).toBe(false);
  });

  it('keeps the newest A request active when the first A finishes during A-B-A', () => {
    const gate = createBookLookupGate();
    const firstA = gate.start('A');
    gate.invalidate();
    const b = gate.start('B');
    gate.invalidate();
    const newestA = gate.start('A');
    expect(gate.current(firstA)).toBe(false);
    expect(gate.finish(firstA)).toBe(false);
    expect(gate.finish(b)).toBe(false);
    expect(gate.isInFlight('A')).toBe(true);
    expect(gate.current(newestA)).toBe(true);
    expect(gate.finish(newestA)).toBe(true);
    expect(gate.isInFlight('A')).toBe(false);
    expect(gate.finish(firstA)).toBe(false);
  });

  it('allows a replacement for an invalidated ISBN and rejects stale cleanup', () => {
    const gate = createBookLookupGate();
    const first = gate.start('A');
    expect(gate.isInFlight('A')).toBe(true);
    gate.invalidate();
    expect(gate.isInFlight('A')).toBe(false);
    const replacement = gate.start('A');
    expect(gate.current(first)).toBe(false);
    expect(gate.finish(first)).toBe(false);
    expect(gate.isInFlight('A')).toBe(true);
    expect(gate.finish(replacement)).toBe(true);
    expect(gate.isInFlight('A')).toBe(false);
  });
});
