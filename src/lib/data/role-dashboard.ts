import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { listMentorCases, listMenteeCases, type CaseListItem } from '@/lib/data/cases';
import { CASE_STATUS_META, type CaseStatus } from '@/types/case-status';
import { menteeLabel } from '@/lib/utils/labels';
import { mentoringOutcomeLabel, normalizeMentoringOutcome } from '@/lib/workflow/mentoring-outcome';
import { observationRequiredMap } from '@/lib/workflow/observation-required';
import { caseObservationRequired } from '@/lib/workflow/observation-rule';
import { loadCaseExtensions } from '@/lib/workflow/extension';
import { hoursText, minutesOf, type CaseExtension } from '@/lib/workflow/extension-rule';

/**
 * 멘토·멘티 대시보드 "다음 할 일" 데이터 (P28) — 케이스별 회차 상태를 한 번에 읽어
 * 멘토에게는 "지금 무엇을 해야 하는지", 멘티에게는 "담당 멘토·다음 일정·내가 할 일"을 만든다.
 * 회차 규칙은 CLAUDE.md §3-1: 이행 = 보고서(2단계) 등록. (멘티 확인 서명은 2026-11-12 폐지)
 */

export type MentorActionKey = 'plan_first' | 'report' | 'upcoming' | 'plan_next' | 'observation' | 'closure' | 'wait_review' | 'revision' | 'settled' | 'inactive';

export interface RoundLite {
  id: string;
  roundNo: number;
  startedAt: string;
  endedAt: string;
  mode: 'online' | 'offline';
  place: string | null;
  reported: boolean;
}

export interface MentorCaseTodo {
  caseId: string;
  label: string;
  groupName: string | null;
  status: CaseStatus;
  statusLabel: string;
  roundsDone: number;
  requiredRounds: number;
  /** 승인된 추가 회차 (round_extension_requests.status = approved 합계) */
  extraRounds: number;
  menteePhone: string | null;
  menteeEmail: string | null;
  item: string | null;
  /** 미래 일정 중 가장 가까운 계획 회차 */
  nextPlanned: RoundLite | null;
  /** 지난 일정인데 보고서가 없는 회차 */
  reportPending: RoundLite[];
  hasObservation: boolean;
  /** (2026-11-03) 운영사 표시 '중도 포기'·'중도 종료'(진행 1회 이상) / '멘토링 포기'·'멘토링 종료' — 없으면 null */
  outcomeLabel: string | null;
  outcome: 'gave_up' | 'ended' | null;
  action: { key: MentorActionKey; label: string; hint: string; href: string; urgent: boolean };
}

export interface MentorDashboardData {
  cases: MentorCaseTodo[];
  /** 앞으로 7일 안의 계획 회차 (시간순) */
  upcoming: (RoundLite & { caseId: string; label: string })[];
  reportPendingCount: number;
  /**
   * 보고서 등록 현황 — "진행 중 담당 멘티"(= 대시보드 '담당 멘티 n명' 과 같은 집합: 배정 활성이면서
   * 운영사 처리 중(registered·reassignment_pending·withdrawn)·정산 확정 이후(settlement_pending~closed)가 아닌 케이스) 기준.
   * totalRounds = Σ(그룹 필수 회차 + 승인된 추가 회차), registered = Σ 케이스 누적 보고서 등록 회차(멘토 변경 전 회차 포함, §6-9).
   */
  reportSummary: { totalRounds: number; registered: number; caseCount: number };
  /** 보고서 등록됐지만 아직 정산 확정 전인 회차의 세전 합계 (예상, 미확정) */
  estimatedGross: number;
  confirmedNet: number;
}

interface LogRow {
  id: string;
  case_id: string;
  round_no: number;
  started_at: string;
  ended_at: string;
  mode: string;
  place: string | null;
  report_registered_at: string | null;
  amount_snapshot: number;
  settlement_id: string | null;
  mentor_id: string;
}

function toLite(l: LogRow): RoundLite {
  return { id: l.id, roundNo: l.round_no, startedAt: l.started_at, endedAt: l.ended_at, mode: l.mode === 'offline' ? 'offline' : 'online', place: l.place, reported: !!l.report_registered_at };
}

async function loadLogs(caseIds: string[]): Promise<LogRow[]> {
  if (caseIds.length === 0) return [];
  const { data } = await createAdminClient()
    .from('mentoring_logs')
    .select('id, case_id, round_no, started_at, ended_at, mode, place, report_registered_at, amount_snapshot, settlement_id, mentor_id')
    .in('case_id', caseIds)
    .order('started_at');
  return (data ?? []) as LogRow[];
}

function decideAction(c: CaseListItem, rounds: RoundLite[], nextPlanned: RoundLite | null, reportPending: RoundLite[], hasObservation: boolean, href: string, observationRequired = true, ext: CaseExtension | null = null, baseRounds = 0): MentorCaseTodo['action'] {
  const done = rounds.filter((r) => r.reported).length;
  switch (c.status) {
    case 'registered':
    case 'reassignment_pending':
    case 'withdrawn':
      return { key: 'inactive', label: CASE_STATUS_META[c.status].short, hint: '운영사가 처리 중입니다.', href, urgent: false };
    case 'closure_requested':
      // (2026-11-23) 중도 종결 승인 케이스는 관찰의견서 없이 검수 대기로 올 수 있다 — 중도 종결도 관찰의견서 필수(면제 폐지)
      if (observationRequired && !hasObservation) {
        return { key: 'observation', label: '관찰의견서 업로드', hint: '중도 종결도 관찰의견서는 필수입니다. 진행한 회차까지의 내용으로 관찰의견서 파일을 올려야 운영사가 검수를 승인할 수 있습니다.', href: `${href}#observation`, urgent: true };
      }
      return { key: 'wait_review', label: '운영사 검수 대기', hint: observationRequired ? '관찰의견서와 종결 요청이 접수되었습니다. 검수 결과를 기다려 주세요.' : '종결 요청이 접수되었습니다. 검수 결과를 기다려 주세요.', href, urgent: false };
    case 'revision_requested':
      return { key: 'revision', label: '보완 후 다시 종결 요청', hint: '운영사가 보완을 요청했습니다. 케이스의 보완 요청 내용을 확인하고 수정한 뒤 다시 종결을 요청하세요.', href, urgent: true };
    case 'settlement_pending':
    case 'settlement_batched':
    case 'closed':
      // 카드 클릭은 멘티(케이스) 화면으로 — 확정 정산은 케이스 화면의 '내 확정 정산' 카드와 [내 정산 내역]에서 본다
      return { key: 'settled', label: c.status === 'closed' ? '종결 완료' : '정산 진행 중', hint: c.status === 'closed' ? '모든 과정이 끝났습니다.' : '검수가 끝나 정산이 확정되었습니다. 내 정산 내역에서 확인하세요.', href, urgent: false };
    default:
      break;
  }
  if (reportPending.length > 0) {
    const r = reportPending[0]!;
    return { key: 'report', label: `${r.roundNo}회차 보고서 등록`, hint: `${reportPending.length}개 회차가 진행됐지만 보고서(2단계)가 없습니다. 보고서를 올려야 이행으로 인정되고 정산에 포함됩니다.`, href: `${href}#rounds`, urgent: true };
  }
  if (nextPlanned) {
    return { key: 'upcoming', label: `${nextPlanned.roundNo}회차 예정`, hint: `${nextPlanned.mode === 'online' ? '온라인' : '오프라인'}${nextPlanned.place ? ` · ${nextPlanned.place}` : ''} — 진행 후 보고서를 등록하세요.`, href: `${href}#rounds`, urgent: false };
  }
  if (rounds.length === 0) {
    return { key: 'plan_first', label: '첫 회차 일정 등록', hint: '멘티에게 연락해 첫 컨설팅 일정을 잡고 [회차 등록]으로 계획을 남기세요.', href: `${href}#rounds`, urgent: true };
  }
  if (done < c.requiredRounds) {
    return { key: 'plan_next', label: `${done + 1}회차 일정 등록`, hint: `필수 ${c.requiredRounds}회 중 ${done}회 이행. 다음 회차 일정을 등록하세요.`, href: `${href}#rounds`, urgent: false };
  }
  // (2026-11-25) 라운드 연장(예: 1기 3라운드) 선정 멘티 — 남은 추가 시간·회차 칸이 있으면 추가 회차 등록을 먼저 안내
  if (ext?.active && ext.capMinutes !== null) {
    const used = rounds.reduce((sum, r) => sum + minutesOf(r.startedAt, r.endedAt), 0);
    const remain = ext.capMinutes - used;
    if (remain > 0 && rounds.length < baseRounds + ext.extraRounds) {
      return { key: 'plan_next', label: `${ext.label} 추가 멘토링 등록`, hint: `${ext.label} 선정 멘티입니다. 멘토링을 ${hoursText(remain)} 더 진행할 수 있습니다(모두 합쳐 ${hoursText(ext.capMinutes)}까지). 다음 회차 일정을 등록하세요.`, href: `${href}#rounds`, urgent: true };
    }
  }
  // 관찰의견서가 필요 없는 라운드(예: 1기 2라운드, observation_required=false)는 이 단계를 건너뛰고 바로 종결 요청 (2026-11-11)
  if (!observationRequired) {
    return { key: 'closure', label: '종결 요청', hint: '필수 회차 보고서를 모두 등록했습니다. [종결 요청]을 누르면 운영사 검수 후 정산이 확정됩니다.', href: `${href}#requests`, urgent: true };
  }
  if (!hasObservation) {
    return { key: 'observation', label: '관찰의견서 업로드', hint: '필수 회차를 모두 이행했습니다. 관찰의견서 파일을 올리면 종결을 요청할 수 있습니다.', href: `${href}#observation`, urgent: true };
  }
  return { key: 'closure', label: '종결 요청', hint: '관찰의견서가 준비됐습니다. [종결 요청]을 누르면 운영사 검수 후 정산이 확정됩니다.', href: `${href}#requests`, urgent: true };
}

/** 멘토 대시보드 데이터 — 활성 배정 케이스 기준 (범위: 행사/그룹) */
export async function loadMentorDashboard(mentorId: string, programId: string, supportTypeId: string | null, caseHrefBase = '/mentor/cases'): Promise<MentorDashboardData> {
  const cases = await listMentorCases(mentorId, { programId, supportTypeId: supportTypeId ?? undefined });
  const ids = cases.map((c) => c.id);
  const admin = createAdminClient();
  const [logs, { data: obs }, { data: settled }, { data: extRows }, obsRequired] = await Promise.all([
    loadLogs(ids),
    // 관찰의견서 = 업로드 파일(documents.observation_report)만 인정 (2026-09-30 웹 작성 폐지)
    ids.length ? admin.from('documents').select('case_id').eq('doc_key', 'observation_report').in('case_id', ids) : Promise.resolve({ data: [] as { case_id: string }[] }),
    ids.length ? admin.from('settlements').select('case_id, net').eq('mentor_id', mentorId).in('case_id', ids).neq('status', 'canceled') : Promise.resolve({ data: [] as { case_id: string; net: number }[] }),
    // 승인된 추가 회차 — 보고서 등록 현황의 총회차에 포함 (getRoundAllowance 와 같은 규칙)
    ids.length ? admin.from('round_extension_requests').select('case_id, extra_rounds').eq('status', 'approved').in('case_id', ids) : Promise.resolve({ data: [] as { case_id: string; extra_rounds: number }[] }),
    // 라운드별 관찰의견서 제출 여부 (P53) — 필요 없는 라운드는 '관찰의견서 업로드' 할 일을 띄우지 않는다
    observationRequiredMap(cases.map((c) => c.support_type_id)),
  ]);
  const extByCase = await loadCaseExtensions(ids);
  const extraByCase = new Map<string, number>();
  for (const r of extRows ?? []) extraByCase.set(r.case_id, (extraByCase.get(r.case_id) ?? 0) + Number(r.extra_rounds ?? 0));
  const hasObs = new Set((obs ?? []).map((o) => o.case_id));
  const now = Date.now();
  const logsByCase = new Map<string, LogRow[]>();
  for (const l of logs) (logsByCase.get(l.case_id) ?? logsByCase.set(l.case_id, []).get(l.case_id)!).push(l);

  const todos: MentorCaseTodo[] = cases.map((c) => {
    const rows = (logsByCase.get(c.id) ?? []).map(toLite);
    const nextPlanned = rows.filter((r) => !r.reported && new Date(r.startedAt).getTime() > now).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0] ?? null;
    const reportPending = rows.filter((r) => !r.reported && new Date(r.startedAt).getTime() <= now);
    const href = `${caseHrefBase}/${c.id}`;
    return {
      caseId: c.id,
      label: menteeLabel(c.owner_name, c.business_name),
      groupName: c.supportTypeName,
      status: c.status,
      statusLabel: CASE_STATUS_META[c.status].short,
      roundsDone: c.roundsDone,
      requiredRounds: c.requiredRounds,
      extraRounds: (extraByCase.get(c.id) ?? 0) + (extByCase.get(c.id)?.extraRounds ?? 0),
      menteePhone: c.phone || null,
      menteeEmail: c.email,
      item: c.item,
      nextPlanned,
      reportPending,
      hasObservation: hasObs.has(c.id),
      outcome: normalizeMentoringOutcome(c.mentoring_outcome),
      outcomeLabel: mentoringOutcomeLabel(normalizeMentoringOutcome(c.mentoring_outcome), c.roundsProgressed),
      action: decideAction(c, rows, nextPlanned, reportPending, hasObs.has(c.id), href, caseObservationRequired(obsRequired.get(c.support_type_id) ?? true, c.mentoring_outcome), extByCase.get(c.id) ?? null, c.requiredRounds + (extraByCase.get(c.id) ?? 0)),
    };
  });
  const ORDER: Record<MentorActionKey, number> = { report: 0, revision: 1, plan_first: 2, observation: 3, closure: 4, upcoming: 5, plan_next: 6, wait_review: 7, settled: 8, inactive: 9 };
  todos.sort((a, b) => ORDER[a.action.key] - ORDER[b.action.key] || a.label.localeCompare(b.label, 'ko'));

  const weekEnd = now + 7 * 86400000;
  const labelOf = new Map(todos.map((t) => [t.caseId, t.label]));
  const upcoming = logs
    .filter((l) => !l.report_registered_at && new Date(l.started_at).getTime() >= now - 3600000 && new Date(l.started_at).getTime() <= weekEnd)
    .map((l) => ({ ...toLite(l), caseId: l.case_id, label: labelOf.get(l.case_id) ?? '-' }))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  // 진행 중 담당 멘티 = 운영사 처리 중·정산 확정 이후를 뺀 케이스 (대시보드 '담당 멘티 n명' 과 같은 기준)
  const inProgress = todos.filter((t) => t.action.key !== 'inactive' && t.action.key !== 'settled');
  return {
    cases: todos,
    upcoming,
    reportPendingCount: todos.reduce((a, t) => a + t.reportPending.length, 0),
    reportSummary: {
      totalRounds: inProgress.reduce((a, t) => a + t.requiredRounds + t.extraRounds, 0),
      registered: inProgress.reduce((a, t) => a + t.roundsDone, 0),
      caseCount: inProgress.length,
    },
    estimatedGross: logs.filter((l) => l.mentor_id === mentorId && l.report_registered_at && !l.settlement_id).reduce((a, l) => a + Number(l.amount_snapshot), 0),
    confirmedNet: (settled ?? []).reduce((a, s) => a + Number(s.net), 0),
  };
}

export interface MenteeDashboardExtra {
  mentor: { id: string; name: string; phone: string | null; email: string | null; organization: string | null; expertise: string[] } | null;
  nextPlanned: RoundLite | null;
  lastDone: RoundLite | null;
  rounds: RoundLite[];
  /** 멘토가 등록한 회차 중 아직 진행 전(계획)인 수 */
  plannedCount: number;
}

/** 멘티 대시보드 보조 데이터 — 담당 멘토 연락처·다음 일정·회차 요약 (주 케이스 1건) */
export async function loadMenteeDashboardExtra(caseItem: CaseListItem | null, programId: string): Promise<MenteeDashboardExtra> {
  if (!caseItem) return { mentor: null, nextPlanned: null, lastDone: null, rounds: [], plannedCount: 0 };
  const admin = createAdminClient();
  const [logs, mentorR, profR] = await Promise.all([
    loadLogs([caseItem.id]),
    caseItem.mentorId ? admin.from('users').select('id, name, phone, email, organization').eq('id', caseItem.mentorId).maybeSingle() : Promise.resolve({ data: null }),
    caseItem.mentorId ? admin.from('mentor_profiles').select('expertise').eq('program_id', programId).eq('user_id', caseItem.mentorId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const rounds = logs.map(toLite);
  const now = Date.now();
  const planned = rounds.filter((r) => !r.reported && new Date(r.startedAt).getTime() > now).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const done = rounds.filter((r) => r.reported).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const m = mentorR.data as { id: string; name: string; phone: string | null; email: string | null; organization: string | null } | null;
  return {
    mentor: m ? { id: m.id, name: m.name, phone: m.phone, email: m.email, organization: m.organization, expertise: ((profR.data as { expertise?: string[] } | null)?.expertise ?? []).slice(0, 10) } : null,
    nextPlanned: planned[0] ?? null,
    lastDone: done[0] ?? null,
    rounds,
    plannedCount: planned.length,
  };
}

/** 멘티 주 케이스 선택 규칙 — 그룹 컨텍스트가 있으면 그 그룹 케이스 우선 */
export async function pickMenteePrimaryCase(menteeId: string, programId: string, supportTypeId: string | null): Promise<{ primary: CaseListItem | null; all: CaseListItem[] }> {
  const all = await listMenteeCases(menteeId, { programId });
  const ordered = supportTypeId ? [...all.filter((c) => c.support_type_id === supportTypeId), ...all.filter((c) => c.support_type_id !== supportTypeId)] : all;
  return { primary: ordered[0] ?? null, all: ordered };
}
