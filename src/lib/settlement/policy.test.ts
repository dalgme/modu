import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

import { withholdingFrom } from './policy';

describe('원천징수 방식 고르기 (검수 대기열 일괄 계산과 한 건 계산 공용)', () => {
  const program = { default_withholding_method: 'other_income', withholding_params: { other_income: { expense_rate: 0.6, tax_rate: 0.2, local_rate: 0.1 }, business_income: { tax_rate: 0.03, local_rate: 0.1 } } };
  it('멘토별 그룹 설정 → 그룹 설정 → 행사 기본 순서', () => {
    expect(withholdingFrom(program, 'business_income', 'none').source).toBe('mentor_in_group');
    expect(withholdingFrom(program, 'business_income', null).source).toBe('group');
    expect(withholdingFrom(program, null, null).source).toBe('program');
    expect(withholdingFrom(program, null, null).policy.method).toBe('other_income');
  });
});
