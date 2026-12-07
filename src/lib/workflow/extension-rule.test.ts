import { describe, expect, it } from 'vitest';

import { caseExtensionOf, EXTENSION_REOPEN_STATUSES, extensionBadgeText, extensionForceEndPlan, extensionHoursError, extensionSelectBlock, extensionUsed, groupExtensionOf, hoursText, mentorChangedSinceSelection, minutesOf } from './extension-rule';
import { mentorHistoryStatus } from '@/lib/data/mentor-history-shared';

const group = groupExtensionOf({ extension_label: '1기 3라운드', extension_extra_hours: 3, extension_total_hours: 15 });

describe('라운드 연장 선정 (1기 3라운드)', () => {
  it('선정된 케이스만 회차 칸·시간 상한이 생긴다', () => {
    expect(caseExtensionOf(group, null)).toMatchObject({ available: true, active: false, extraRounds: 0, capMinutes: null });
    expect(caseExtensionOf(group, '2026-11-25T00:00:00Z')).toMatchObject({ active: true, label: '1기 3라운드', extraRounds: 3, capMinutes: 900 });
    expect(caseExtensionOf(groupExtensionOf({ extension_label: ' ' }), '2026-11-25T00:00:00Z')).toMatchObject({ available: false, active: false });
  });

  it('총 15시간을 넘는 회차는 막는다(미선정은 상한 없음)', () => {
    const on = caseExtensionOf(group, 'x');
    expect(extensionHoursError(on, 12 * 60, 3 * 60)).toBeNull();
    expect(extensionHoursError(on, 13 * 60, 3 * 60)).toContain('남은 시간 2시간');
    expect(extensionHoursError(caseExtensionOf(group, null), 40 * 60, 3 * 60)).toBeNull();
  });

  it('연장분을 쓰기 시작하면 해제할 수 없다', () => {
    expect(extensionUsed({ roundCount: 4, baseRounds: 4, totalMinutes: 12 * 60, group })).toBe(false);
    expect(extensionUsed({ roundCount: 5, baseRounds: 4, totalMinutes: 13 * 60, group })).toBe(true);
    expect(extensionUsed({ roundCount: 4, baseRounds: 4, totalMinutes: 13 * 60, group })).toBe(true);
  });

  it('검수 이후 단계는 다시 열고, 중도 종료는 선정 불가', () => {
    expect(EXTENSION_REOPEN_STATUSES).toEqual(['closure_requested', 'settlement_pending', 'settlement_batched', 'closed']);
    expect(extensionSelectBlock('withdrawn')).toBeTruthy();
    expect(extensionSelectBlock('closed')).toBeNull();
  });

  it('시간 표기', () => {
    expect(minutesOf('2026-11-25T01:00:00Z', '2026-11-25T04:00:00Z')).toBe(180);
    expect(hoursText(180)).toBe('3시간');
    expect(hoursText(90)).toBe('1.5시간');
  });
});

describe('멘토 끝난 멘토링 내역 상태', () => {
  it('가장 덜 진행된 정산 단계를 대표로', () => {
    expect(mentorHistoryStatus([])).toBe('none');
    expect(mentorHistoryStatus(['paid', 'paid'])).toBe('paid');
    expect(mentorHistoryStatus(['paid', 'confirmed'])).toBe('confirmed');
    expect(mentorHistoryStatus(['paid', 'batched'])).toBe('batched');
    expect(mentorHistoryStatus(['batched', 'pending'])).toBe('pending');
  });
});

describe('연장 선정 뒤 멘토 변경 판정', () => {
  const sel = '2026-11-25T03:00:00Z';
  it('선정 전 배정만 있으면 변경 아님(선정 때 되살린 종결 배정 포함)', () => {
    expect(mentorChangedSinceSelection([{ assigned_at: '2026-09-01T00:00:00Z', ended_at: null, is_active: true }], sel)).toBe(false);
  });
  it('선정 뒤 새 배정이 생기거나 기존 배정이 끝나면 변경', () => {
    expect(mentorChangedSinceSelection([
      { assigned_at: '2026-09-01T00:00:00Z', ended_at: '2026-11-26T01:00:00+00:00', is_active: false },
      { assigned_at: '2026-11-26T01:00:00+00:00', ended_at: null, is_active: true },
    ], sel)).toBe(true);
    expect(mentorChangedSinceSelection([{ assigned_at: '2026-09-01T00:00:00Z', ended_at: '2026-11-26T01:00:00Z', is_active: false }], sel)).toBe(true);
    expect(mentorChangedSinceSelection([{ assigned_at: '2026-11-26T01:00:00Z', ended_at: null, is_active: true }], null)).toBe(false);
  });
});

describe('라운드 연장 강제종료 (2026-12-07)', () => {
  const base = { label: '1기 3라운드', selected: true, ended: false, baseRounds: 4 };
  const settledLogs = [1, 2, 3, 4].map((n) => ({ id: `l${n}`, reported: true, settled: true }));
  it('2라운드 정산이 품의 중인 검수 대기 케이스 → 품의 단계로, 검수·정산 없이', () => {
    const p = extensionForceEndPlan({ ...base, status: 'closure_requested', prevStatus: 'settlement_batched', logs: settledLogs, settlementStatuses: ['batched'] });
    expect(p).toEqual({ block: null, back: 'settlement_batched', dropLogIds: [] });
  });
  it('정산이 모두 확인·지급이면 종결, 남은 예정 회차(연장분)는 지운다', () => {
    const p = extensionForceEndPlan({ ...base, status: 'in_progress', prevStatus: 'closed', logs: [...settledLogs, { id: 'p5', reported: false, settled: false }], settlementStatuses: ['paid', 'confirmed'] });
    expect(p).toEqual({ block: null, back: 'closed', dropLogIds: ['p5'] });
  });
  it('연장 회차를 이미 보고서까지 올렸으면(정산 전) 강제종료 대신 검수로 정산하게 막는다', () => {
    const p = extensionForceEndPlan({ ...base, status: 'closure_requested', prevStatus: 'settlement_batched', logs: [...settledLogs, { id: 'r5', reported: true, settled: false }], settlementStatuses: ['batched'] });
    expect(p.block).toBe('기본 회차(4회)를 넘는 1기 3라운드 추가 회차가 등록돼 있습니다. 그 회차를 삭제하거나 검수로 정산한 뒤 강제종료하세요.');
  });
  it('2라운드 진행 중 선정 → 단계 유지, 추가 시간만 닫음', () => {
    const p = extensionForceEndPlan({ ...base, status: 'in_progress', prevStatus: 'in_progress', logs: [{ id: 'a', reported: true, settled: false }, { id: 'b', reported: false, settled: false }], settlementStatuses: [] });
    expect(p).toEqual({ block: null, back: null, dropLogIds: [] });
  });
  it('미선정·이미 종료·중도 종료는 막는다', () => {
    expect(extensionForceEndPlan({ ...base, selected: false, status: 'in_progress', prevStatus: null, logs: [], settlementStatuses: [] }).block).toContain('선정자가 아닙니다');
    expect(extensionForceEndPlan({ ...base, ended: true, status: 'closed', prevStatus: 'closed', logs: [], settlementStatuses: [] }).block).toContain('이미');
    expect(extensionForceEndPlan({ ...base, status: 'withdrawn', prevStatus: 'closed', logs: [], settlementStatuses: [] }).block).toContain('중도 종료');
  });
  it('종료되면 추가 칸·시간 상한이 사라지고 이력(selected·ended)은 남는다', () => {
    const g = groupExtensionOf({ extension_label: '1기 3라운드', extension_extra_hours: 3, extension_total_hours: 15 });
    const e = caseExtensionOf(g, '2026-11-26T00:00:00Z', '2026-12-07T00:00:00Z');
    expect(e).toMatchObject({ active: false, selected: true, ended: true, extraRounds: 0, capMinutes: null });
    expect(extensionBadgeText(e.label, e.ended)).toBe('1기 3라운드 강제종료');
  });
});
