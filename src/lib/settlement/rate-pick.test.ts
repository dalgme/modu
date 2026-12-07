import { describe, expect, it } from 'vitest';

import { ratesOnDate, type RateRowLite } from './rate-pick';

const G = 'group-b';
const row = (id: string, mode: string, price: number, from: string, group: string | null): RateRowLite => ({
  id, mode, unit_price: price, daily_cap_amount: price * 3, effective_from: from, support_type_id: group, created_at: null,
});
// 2026-12-07 사례: B그룹 온라인 10만원은 10-30 부터, 그 이전은 행사 기본 8만원
const rows = [
  row('p-on-1', 'online', 80000, '2026-01-01', null),
  row('p-on-2', 'online', 100000, '2026-10-30', null),
  row('p-off', 'offline', 100000, '2026-01-01', null),
  row('g-on', 'online', 100000, '2026-10-30', G),
];

describe('ratesOnDate — 등록 화면 단가 = 서버와 같은 회차 날짜 기준', () => {
  it('그룹 단가 적용일 이전 날짜는 행사 기본 단가', () => {
    expect(ratesOnDate(rows, G, '2026-10-25')).toEqual({ online: 80000, offline: 100000 });
  });
  it('적용일 이후는 그룹 단가', () => {
    expect(ratesOnDate(rows, G, '2026-11-01')).toEqual({ online: 100000, offline: 100000 });
  });
  it('단가가 없는 날은 null', () => {
    expect(ratesOnDate(rows, G, '2025-12-31')).toEqual({ online: null, offline: null });
  });
});
