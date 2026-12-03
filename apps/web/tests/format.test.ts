import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  cn,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatRelative,
  titleCase,
} from '../lib/format';

describe('format helpers', () => {
  it('formats currency and numbers deterministically', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
    expect(formatCurrency(null)).toBe('$0.00');
    expect(formatNumber(1234.567, 2)).toBe('1,234.57');
    expect(formatNumber(1234.567, 0)).toBe('1,235');
  });

  it('renders a fallback for empty or invalid dates', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDate('2026-12-03T00:00:00Z')).toMatch(/2026/);
  });

  it('produces relative time labels', () => {
    expect(formatRelative(new Date(Date.now() - 5_000))).toBe('just now');
    expect(formatRelative(new Date(Date.now() - 3 * 24 * 3600 * 1000))).toMatch(/days ago/);
  });

  it('humanises enum values', () => {
    expect(titleCase('QUALITY_HOLD')).toBe('Quality Hold');
    expect(titleCase('PRODUCTION-PLANNER')).toBe('Production Planner');
    expect(titleCase(null)).toBe('—');
  });

  it('joins conditional class names', () => {
    expect(cn('a', false, null, 'b', undefined)).toBe('a b');
  });

  it('returns ISO dates offset from today', () => {
    expect(addDaysIso(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(addDaysIso(1) > addDaysIso(0)).toBe(true);
  });
});
