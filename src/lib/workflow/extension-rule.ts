/**
 * 라운드 연장 선정 규칙 (2026-11-25) — 서버·화면·테스트 공용 순수 함수.
 * "1기 3라운드" 진출자는 1기 2라운드 케이스의 연장으로 멘토링을 더 받는다(별도 케이스 없음).
 *  - 그룹 설정: extension_label(이름) · extension_extra_hours(추가 시간 = 더 등록할 수 있는 회차 칸 수) · extension_total_hours(총 시간 상한)
 *  - 선정된 케이스: 회차 칸 = 필수 회차 + 승인 추가 회차 + 추가 시간 수, 모든 회차 운영시간 합계 ≤ 총 시간 상한
 *  - 미선정 케이스는 지금과 같다(시간 상한 없음)
 * 수당 단가·보고서 기준은 그룹 설정 그대로 — 연장 회차도 같은 시간당 단가·같은 보고서 규칙.
 */

export interface GroupExtensionConfig {
  label: string | null;
  extraHours: number;
  totalHours: number | null;
}

export interface CaseExtension {
  /** 그룹에 연장 기능이 있는가 */
  available: boolean;
  /** 이 케이스가 선정됐고 아직 진행 중인가 (강제종료되면 false — 추가 회차 칸·시간 상한 없음) */
  active: boolean;
  /** 선정된 적이 있는가 (강제종료돼도 true — 이력 표시용) */
  selected: boolean;
  /** 강제종료됐는가 (2026-12-07) */
  ended: boolean;
  label: string;
  /** 선정 시 더 열리는 회차 칸 수 */
  extraRounds: number;
  /** 선정 시 총 시간 상한(분), 미선정·상한 없음이면 null */
  capMinutes: number | null;
}

export function groupExtensionOf(row: { extension_label?: string | null; extension_extra_hours?: number | null; extension_total_hours?: number | null } | null | undefined): GroupExtensionConfig {
  const label = (row?.extension_label ?? '').trim();
  return { label: label || null, extraHours: Math.max(0, Number(row?.extension_extra_hours ?? 0)), totalHours: row?.extension_total_hours ? Number(row.extension_total_hours) : null };
}

export function caseExtensionOf(group: GroupExtensionConfig, selectedAt: string | null | undefined, endedAt?: string | null): CaseExtension {
  const available = !!group.label;
  const selected = available && !!selectedAt;
  const ended = selected && !!endedAt;
  const active = selected && !ended;
  return {
    available,
    active,
    selected,
    ended,
    label: group.label ?? '연장',
    extraRounds: active ? group.extraHours : 0,
    capMinutes: active && group.totalHours ? group.totalHours * 60 : null,
  };
}

export function minutesOf(startedAt: string | Date, endedAt: string | Date): number {
  return Math.max(0, Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 60000));
}

export function hoursText(minutes: number): string {
  const h = minutes / 60;
  return Number.isInteger(h) ? `${h}시간` : `${h.toFixed(1)}시간`;
}

/** 새 회차(또는 바뀐 회차)를 넣으면 총 시간 상한을 넘는지 — 넘으면 안내 문구, 아니면 null */
export function extensionHoursError(ext: CaseExtension, otherMinutes: number, newMinutes: number): string | null {
  if (!ext.active || ext.capMinutes === null) return null;
  if (otherMinutes + newMinutes <= ext.capMinutes) return null;
  const remain = Math.max(0, ext.capMinutes - otherMinutes);
  return `${ext.label} 선정자는 멘토링을 모두 합쳐 ${hoursText(ext.capMinutes)}까지 진행할 수 있습니다. 지금까지 ${hoursText(otherMinutes)} 등록 — 남은 시간 ${hoursText(remain)}.`;
}

/**
 * 연장을 이미 쓰기 시작했는가 — 선정 해제 가능 판단.
 * 기본 회차 칸(필수 + 승인 추가)을 넘는 회차가 있거나, 총 시간이 (상한 − 추가 시간)을 넘으면 연장분을 쓴 것으로 본다.
 */
export function extensionUsed(input: { roundCount: number; baseRounds: number; totalMinutes: number; group: GroupExtensionConfig }): boolean {
  if (input.roundCount > input.baseRounds) return true;
  if (input.group.totalHours !== null && input.totalMinutes > (input.group.totalHours - input.group.extraHours) * 60) return true;
  return false;
}

/** 연장 선정으로 다시 열어야 하는(멘토가 회차를 더 등록할 수 없는) 단계 — 선정 시 진행 중으로 되돌린다 */
export const EXTENSION_REOPEN_STATUSES: readonly string[] = ['closure_requested', 'settlement_pending', 'settlement_batched', 'closed'];

/** 연장 선정이 막히는 케이스 — 문구 또는 null */
export function extensionSelectBlock(status: string): string | null {
  if (status === 'withdrawn') return '중도 종료된 케이스는 선정할 수 없습니다.';
  return null;
}

/**
 * (2026-11-26) 연장 선정 뒤 멘토가 바뀌었는가 — 배정이 선정 시각 이후에 시작됐거나 끝났으면 바뀐 것.
 * 멘토 변경 시 이전 멘토의 확정 정산(품의 진행·정산 완료 포함)은 그대로 두므로, 이런 케이스는 선정 해제로 단계를 되돌리지 않는다
 * (되돌리면 새 멘토 배정이 종결 처리되거나 이전 멘토 정산 흐름과 어긋난다).
 */
export function mentorChangedSinceSelection(
  assignments: { assigned_at: string | null; ended_at: string | null; is_active: boolean }[],
  selectedAt: string | null | undefined,
): boolean {
  if (!selectedAt) return false;
  const t = new Date(selectedAt).getTime();
  return assignments.some((a) => (a.assigned_at && new Date(a.assigned_at).getTime() > t) || (!a.is_active && a.ended_at && new Date(a.ended_at).getTime() > t));
}


/** 연장 선정 상태 표시 이름 — '1기 3라운드 선정' / '1기 3라운드 강제종료' */
export function extensionBadgeText(label: string, ended: boolean): string {
  return ended ? `${label} 강제종료` : `${label} 선정`;
}

/** 강제종료하면 2라운드 정산 상태에 맞춰 되돌릴 수 있는 현재 단계 (선정으로 다시 연 뒤 머무는 단계) */
export const EXTENSION_RESTORABLE_STATUSES: readonly string[] = ['in_progress', 'closure_requested', 'revision_requested', 'reassignment_pending'];

/**
 * 선정 해제·강제종료 뒤 돌아갈 단계 — 선정으로 다시 연 케이스(선정 전 = 검수 이후)이고 보고서 등록 회차가 전부 정산됐을 때만.
 * 정산이 모두 확인·지급 = 종결 / 품의 진행 = 품의 / 지급 대기 = 지급 대기. 그 밖(정산 없음)에는 선정 전이 종결 요청이면 종결 요청으로.
 * 되돌릴 수 없으면 null(지금 단계 유지 — 2라운드 진행·검수가 남은 케이스).
 */
export function extensionRestoreStatus(input: { prevStatus: string | null | undefined; status: string; reportedUnsettled: number; settlementStatuses: string[] }): string | null {
  const prev = input.prevStatus ?? null;
  if (!prev || !EXTENSION_REOPEN_STATUSES.includes(prev)) return null;
  if (!EXTENSION_RESTORABLE_STATUSES.includes(input.status)) return null;
  if (input.reportedUnsettled > 0) return null;
  const st = input.settlementStatuses;
  if (st.length > 0 && st.every((s) => s === 'confirmed' || s === 'paid')) return 'closed';
  if (st.includes('batched')) return 'settlement_batched';
  if (st.includes('pending')) return 'settlement_pending';
  if (prev === 'closure_requested') return 'closure_requested';
  return null;
}

export interface ExtensionForceEndPlan {
  /** 막히는 이유 — null 이면 실행 가능 */
  block: string | null;
  /** 돌아갈 단계 — null 이면 지금 단계 유지(추가 시간만 닫는다) */
  back: string | null;
  /** 함께 지울 예정(보고서 전) 회차 id — 돌아갈 단계가 있을 때만(2라운드는 이미 끝났으므로 남은 일정은 연장분) */
  dropLogIds: string[];
}

/**
 * (2026-12-07) 라운드 연장 강제종료 계획 — 추가 시간을 쓰지 않겠다고 한 선정자를 검수·정산 없이 끝낸다.
 *  - 선정 기록은 지우지 않고 종료 표시만 남긴다(2라운드 이력 + 3라운드 강제종료 이력 모두 보존).
 *  - 정산 안 된 보고서 회차가 있으면 그 회차는 검수로 정산해야 하므로 단계는 그대로 두고 추가 시간만 닫는다.
 *  - 2라운드가 끝났던 케이스(선정 전 = 검수 이후)는 정산 상태에 맞는 단계로 되돌리고 남은 예정 회차(연장분)는 지운다.
 *  - 2라운드 진행 중에 선정된 케이스는 단계를 그대로 두되, 기본 회차 칸을 넘는 추가 회차가 남아 있으면 먼저 지우게 한다.
 */
export function extensionForceEndPlan(input: {
  label: string;
  selected: boolean;
  ended: boolean;
  status: string;
  prevStatus: string | null | undefined;
  logs: { id: string; reported: boolean; settled: boolean }[];
  baseRounds: number;
  settlementStatuses: string[];
}): ExtensionForceEndPlan {
  const none = { back: null, dropLogIds: [] as string[] };
  if (!input.selected) return { block: `${input.label} 선정자가 아닙니다.`, ...none };
  if (input.ended) return { block: `이미 ${input.label} 강제종료된 멘티입니다.`, ...none };
  if (input.status === 'withdrawn') return { block: '중도 종료된 케이스입니다.', ...none };
  const reportedUnsettled = input.logs.filter((l) => l.reported && !l.settled).length;
  const back = extensionRestoreStatus({ prevStatus: input.prevStatus, status: input.status, reportedUnsettled, settlementStatuses: input.settlementStatuses });
  if (back) return { block: null, back, dropLogIds: input.logs.filter((l) => !l.reported && !l.settled).map((l) => l.id) };
  if (input.logs.length > input.baseRounds) {
    return { block: `기본 회차(${input.baseRounds}회)를 넘는 ${input.label} 추가 회차가 등록돼 있습니다. 그 회차를 삭제하거나 검수로 정산한 뒤 강제종료하세요.`, ...none };
  }
  return { block: null, ...none };
}
