import type { Request } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { studentToday } from '../src/interface/http/validation';

/** Audit C6: "today" is the student's own day (FR-51, FR-76), also around midnight UTC. */
const req = (zone?: string) => ({ get: (h: string) => (h.toLowerCase() === 'x-time-zone' ? zone : undefined) }) as unknown as Request;

describe("the student's today", () => {
  afterEach(() => vi.useRealTimers());

  it('is already the next day in Riyadh (UTC+3) at 22:30 UTC', () => {
    vi.useFakeTimers({ now: new Date('2026-11-06T22:30:00Z') });
    expect(studentToday(req('Asia/Riyadh'))).toBe('2026-11-07');
    expect(studentToday(req('UTC'))).toBe('2026-11-06');
    expect(studentToday(req('America/Los_Angeles'))).toBe('2026-11-06');
  });

  it('just after midnight UTC is still the previous day in the Americas', () => {
    vi.useFakeTimers({ now: new Date('2026-11-07T00:05:00Z') });
    expect(studentToday(req('America/New_York'))).toBe('2026-11-06');
    expect(studentToday(req('Asia/Riyadh'))).toBe('2026-11-07');
  });

  it('falls back to UTC for a missing or unknown zone', () => {
    vi.useFakeTimers({ now: new Date('2026-11-06T22:30:00Z') });
    expect(studentToday(req())).toBe('2026-11-06');
    expect(studentToday(req('Mars/Olympus_Mons'))).toBe('2026-11-06');
  });
});
