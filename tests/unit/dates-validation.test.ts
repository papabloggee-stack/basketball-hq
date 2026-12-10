import { describe, expect, it } from 'vitest';
import { addDays, isLocalDate, isoWeekNumber, monthRange, todayLocal, weekStartOf } from '../../src/domain/dates';
import { parseCount, validateCounts } from '../../src/domain/validation';
import { newId } from '../../src/domain/ids';

describe('dates / ISO weeks', () => {
  it('Monday week start incl. year boundary', () => {
    expect(weekStartOf('2026-12-10')).toBe('2026-12-07'); // Thu -> Mon
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // Mon
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // Sun
    expect(weekStartOf('2027-01-03')).toBe('2026-12-28');
    expect(weekStartOf('2024-03-01')).toBe('2024-02-26'); // leap year
  });
  it('ISO week 53 and DST dates', () => {
    expect(isoWeekNumber('2026-12-31')).toBe(53);
    expect(isoWeekNumber('2027-01-04')).toBe(1);
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // EU DST change weekend
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
  });
  it('validates dates', () => {
    expect(isLocalDate('2026-02-29')).toBe(false);
    expect(isLocalDate('2024-02-29')).toBe(true);
    expect(isLocalDate('2026-13-01')).toBe(false);
    expect(monthRange('2024-02-10')).toEqual(['2024-02-01', '2024-02-29']);
    expect(todayLocal(new Date(2026, 11, 10, 23, 59))).toBe('2026-12-10');
  });
  it('ids are unique UUID v4', () => {
    const s = new Set(Array.from({ length: 1000 }, newId));
    expect(s.size).toBe(1000);
    expect([...s][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('Example D — input validation', () => {
  it.each([
    ['11', '10', "Makes can't be more than attempts."],
    ['3.5', '10', 'Use whole numbers of 0 or more.'],
    ['-1', '10', 'Use whole numbers of 0 or more.'],
    ['abc', '10', 'Use whole numbers of 0 or more.'],
    ['4', '', 'Enter attempts.'],
    ['', '10', 'Enter makes.'],
    ['1', '1e3', 'Use whole numbers of 0 or more.'],
    ['1', '6000', "Attempts can't be more than 5000 in one set."],
  ])('makes=%s attempts=%s rejected', (m, a, msg) => {
    expect(validateCounts(m, a)).toEqual({ ok: false, error: msg });
  });
  it('accepts valid counts incl. 0/0 and 0/12', () => {
    expect(validateCounts('0', '0')).toEqual({ ok: true, makes: 0, attempts: 0 });
    expect(validateCounts(' 7 ', '10')).toEqual({ ok: true, makes: 7, attempts: 10 });
    expect(validateCounts(0, 12)).toEqual({ ok: true, makes: 0, attempts: 12 });
    expect(validateCounts(3, 600)).toMatchObject({ ok: true, warning: expect.any(String) });
  });
  it('blank is "not entered", not 0', () => {
    expect(parseCount('')).toBeNull();
    expect(parseCount(null)).toBeNull();
    expect(parseCount(2.5)).toBe('invalid');
  });
});
