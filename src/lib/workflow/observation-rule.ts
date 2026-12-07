import { TRANSITIONS } from '@/lib/workflow/transitions';

/**
 * 관찰의견서 업로드 열림 규칙 (2026-09-29 사용자 결정, 2026-11-02 라운드별 시점 설정) — 서버·클라이언트 중립 파일.
 * 기본(after_rounds): "계획된 멘토링 회차별 보고서를 모두 업로드한 뒤에 관찰의견서 [파일 업로드]가 열린다."
 * anytime: 언제든 열림 — 그룹 설정(운영 설정 > 사업그룹 > 관찰의견서 제출 시점)
 *  - 계획 회차 = 그룹 필수 회차(required_rounds). 등록된 회차가 그보다 적으면 닫힘
 *  - 등록된 회차는 전부 보고서(2단계)까지 등록돼 있어야 함 (추가 회차 포함)
 * 멘토 화면 버튼 조건과 서버 게이트(uploadObservationFile)가 이 함수 하나를 읽는다 — CLAUDE.md §3 불변 규칙.
 */
export interface ObservationGateRound {
  round_no: number;
  report_registered_at: string | null;
}

/** 그룹(라운드)별 관찰의견서 업로드 시점 (2026-11-02, 0094 `support_types.observation_upload_timing`) */
export type ObservationTiming = 'after_rounds' | 'anytime';

export function normalizeObservationTiming(v: unknown): ObservationTiming {
  return v === 'anytime' ? 'anytime' : 'after_rounds';
}

export const OBSERVATION_TIMING_LABELS: Record<ObservationTiming, string> = {
  after_rounds: '모든 회차 보고서 등록 후',
  anytime: '언제든지 (회차 진행 중에도)',
};

export function observationUploadGate(rounds: ObservationGateRound[], requiredRounds: number, timing: ObservationTiming = 'after_rounds'): { ok: boolean; hint: string } {
  // 'anytime' 그룹(예: 2기)은 회차 진행과 무관하게 언제든 올린다 — 종결 요청은 따로, 모든 회차 보고서 후에만 열린다
  if (timing === 'anytime') return { ok: true, hint: '관찰의견서는 언제든 올릴 수 있습니다. 종결 요청은 모든 회차 보고서를 올린 뒤 열립니다.' };
  const reported = rounds.filter((r) => r.report_registered_at).length;
  if (rounds.length < requiredRounds || reported < requiredRounds) {
    return { ok: false, hint: `회차 보고서 ${reported} / ${requiredRounds}건 등록 — 계획된 회차의 보고서를 모두 올리면 관찰의견서 업로드가 열립니다.` };
  }
  const missing = rounds.filter((r) => !r.report_registered_at).map((r) => r.round_no);
  if (missing.length > 0) return { ok: false, hint: `보고서가 없는 회차(${missing.join('·')}회차)가 있습니다. 모든 회차의 보고서를 올리면 관찰의견서 업로드가 열립니다.` };
  return { ok: true, hint: '모든 회차 보고서가 등록되었습니다. 관찰의견서 파일을 올려 주세요.' };
}

/**
 * 관찰의견서 올리기·교체·삭제가 가능한 케이스 상태 (2026-09-30) — 회차 등록 가능 단계와 같다(멘토 배정·진행 중·보완 요청).
 * 종결 요청(검수 중) 이후에는 멘토가 바꿀 수 없다. 멘토 화면의 [수정 업로드]·[삭제] 버튼과 서버 게이트가 이 함수를 같이 읽는다.
 * (2026-11-23) 중도 종결 승인 케이스는 멘토가 종결을 요청한 게 아니라 운영사가 검수 대기로 옮긴 것이라,
 * 검수 대기(closure_requested) 중에도 관찰의견서를 올리고 바꿀 수 있다 — 중도 종결도 관찰의견서는 필수(면제 폐지).
 */
export function observationEditable(status: string, earlyClosure = false): boolean {
  if (earlyClosure && status === 'closure_requested') return true;
  return (TRANSITIONS.submit_round.from as readonly string[]).includes(status);
}

/**
 * 관찰의견서 업로드 열림·종결 판정의 기준 회차 수 (2026-11-23) — 중도 종결 승인 케이스는 등록된 회차까지(최소 1),
 * 그 외에는 그룹 필수 회차. 업로드 게이트·종결 준비·검수 승인·검수 대기열이 같이 읽는다.
 */
export function closureRoundBase(earlyClosure: boolean, registeredRounds: number, groupRequired: number): number {
  return earlyClosure ? Math.max(1, registeredRounds) : groupRequired;
}

/**
 * (2026-12-07) 이 케이스에 관찰의견서가 필요한가 — 라운드 설정(observation_required) + 케이스의 '포기' 표시.
 * 멘토링을 진행하다 멘티가 포기한 케이스(운영사가 [중도 포기]로 표시, mentoring_outcome = gave_up)는 관찰의견서 없이 검수·종결한다.
 * 중도 종결(멘토 요청)·종료 표시(ended)는 그대로 필요 — P86 결정("포기가 아닌 이상 필수").
 * 종결 요청·검수 승인·검수 대기열·미제출 명단·멘토 할 일이 같이 읽는다.
 */
export function caseObservationRequired(groupRequired: boolean, mentoringOutcome: string | null | undefined): boolean {
  return groupRequired && mentoringOutcome !== 'gave_up';
}
