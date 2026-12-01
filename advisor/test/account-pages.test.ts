import { describe, expect, it } from 'vitest';
import { lastMonths, monthStatus } from '../src/accounts/pages.js';
import { sourceLabel, subjectKey } from '../src/gmail/sources.js';
import { accountLink, webAppLink } from '../src/notify.js';

describe('mail sources', () => {
  it('keys a subject by its stable words', () => {
    expect(subjectKey('Extrato da fatura do Cartão Nubank - Novembro/2026')).toBe('extrato da fatura do cartão nubank');
    expect(subjectKey('Extrato da fatura do Cartão Nubank - dezembro/2026')).toBe(subjectKey('Extrato da fatura do Cartão Nubank - Novembro/2026'));
    expect(subjectKey('Fwd: Nota de Liquidação 30/10/2026 R$ 0,08')).toBe('nota de liquidação');
    expect(subjectKey('Fatura Visa final 8916')).toBe('fatura visa final');
    expect(subjectKey(null)).toBe('');
  });
  it('labels a source by domain and subject unless named', () => {
    expect(sourceLabel({ sender: 'todomundo@nubank.com.br', subject_key: 'extrato da fatura', label: null })).toBe('nubank.com.br · extrato da fatura');
    expect(sourceLabel({ sender: 'x@xp.com.br', subject_key: '', label: null })).toBe('xp.com.br');
    expect(sourceLabel({ sender: 'x@xp.com.br', subject_key: 'nota', label: 'XP notas' })).toBe('XP notas');
  });
});

describe('account months', () => {
  const base = { pendingPlan: false, reconciliation: null, statementsApplied: 0, statementsWaiting: 0 } as const;
  it('ranks what needs the household first', () => {
    expect(monthStatus({ ...base, pendingPlan: true, reconciliation: 'balanced' })).toBe('review');
    expect(monthStatus({ ...base, reconciliation: 'open', statementsWaiting: 1 })).toBe('diff');
    expect(monthStatus({ ...base, statementsWaiting: 1, statementsApplied: 1 })).toBe('arrived');
    expect(monthStatus({ ...base, reconciliation: 'adjusted' })).toBe('ok');
    expect(monthStatus({ ...base, statementsApplied: 2 })).toBe('ok');
    expect(monthStatus(base)).toBe('none');
  });
  it('lists the last months oldest first, across years', () => {
    expect(lastMonths('2026-02-15', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(lastMonths('2026-12-01', 1)).toEqual(['2026-12']);
  });
});

describe('web links', () => {
  it('points at the account page and month', () => {
    expect(accountLink('https://app.example', 'abc', '2026-12')).toBe('https://app.example/?view=accounts&account=abc&month=2026-12');
    expect(accountLink(undefined, 'abc')).toBeNull();
    expect(webAppLink('https://app.example/x', { view: 'accounts', tab: 'sources', month: null })).toBe('https://app.example/x?view=accounts&tab=sources');
  });
});
