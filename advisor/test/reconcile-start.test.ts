import { describe, expect, it } from 'vitest';
import { dayAfter, reconciliationStart } from '../src/plan/reconcile.js';

describe('reconciliationStart', () => {
  const october = { period_start: '2026-10-01', period_end: '2026-10-31', opening: 663.78 };

  it('starts after a period already reconciled inside the statement, from its closing figure', () => {
    expect(reconciliationStart(october, { period_end: '2026-10-11', statement_closing: 6776.43 })).toEqual({ start: '2026-10-12', opening: 6776.43 });
  });

  it('keeps the statement period when nothing earlier overlaps it', () => {
    expect(reconciliationStart(october, null)).toEqual({ start: '2026-10-01', opening: 663.78 });
    expect(reconciliationStart(october, { period_end: '2026-09-30', statement_closing: 663.78 })).toEqual({ start: '2026-10-01', opening: 663.78 });
  });

  it('keeps the statement period when the earlier reconciliation already reaches its end', () => {
    expect(reconciliationStart(october, { period_end: '2026-10-31', statement_closing: 13.3 })).toEqual({ start: '2026-10-01', opening: 663.78 });
  });

  it('crosses month and year ends', () => {
    expect(dayAfter('2026-10-31')).toBe('2026-11-01');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
  });
});
