import 'server-only';

import { observationRequiredMap } from '@/lib/workflow/observation-required';
import { caseObservationRequired, closureRoundBase } from '@/lib/workflow/observation-rule';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAllIn } from '@/lib/supabase/paginate';
import { estimateSettlementsBatch } from '@/lib/settlement/settle';
import { extensionForceEndPlan, groupExtensionOf } from '@/lib/workflow/extension-rule';

/**
 * (P31) 운영사 검수 대기열 — closure_requested(검수 대기) / revision_requested(보완 요청 중) 케이스를
 * 오래된 순으로. 각 행에 대기일·회차·관찰의견서·만족도·예상 실지급을 붙인다.
 * 예상 실지급은 settle.ts estimateSettlements(확정과 같은 computeSettlement) 합계.
 */
export interface ReviewQueueItem {
  caseId: string;
  ownerName: string;
  businessName: string;
  groupId: string;
  groupName: string;
  /** ready = 종결 요청 전이지만 회차 보고서·관찰의견서가 모두 등록돼 바로 승인 가능한 진행 중 케이스 (2026-10-01) */
  status: 'closure_requested' | 'revision_requested' | 'ready';
  mentorId: string | null;
  mentorName: string | null;
  /** 이 상태에 들어온 뒤 경과일 (case_status_history 기준, 없으면 updated_at) */
  waitingDays: number;
  enteredAt: string;
  reportedRounds: number;
  requiredRounds: number;
  /** 멘토 중도 종결 요청이 승인돼 들어온 케이스 (2026-11-17) */
  earlyClosure: boolean;
  /** 승인된 추가 회차 (칩에 별도 표시, P32) */
  extraRounds: number;
  hasObservation: boolean;
  /** 그룹이 관찰의견서를 요구하는가 (2026-10-15) */
  observationRequired: boolean;
  surveyAnswered: boolean;
  expectedNet: number;
  /** (2026-11-18) 이 케이스에서 이미 확정된 정산(부분 정산 등) 실지급 합계·건수 — 예상액 0원이 '누락'으로 보이지 않게 */
  settledNet: number;
  settledCount: number;
  /** 보완 요청 사유 (revision_requested 일 때 최근 reviews.comment) */
  revisionComment: string | null;
  /**
   * (2026-12-07) 라운드 연장(예: 1기 3라운드) 선정 케이스 — [강제종료] 버튼용.
   * forceEndBlock = 막히는 이유(null 이면 가능), back = 강제종료 뒤 돌아갈 단계(null = 단계 유지), dropRounds = 함께 지울 예정 회차 수.
   */
  extension: { label: string; forceEndBlock: string | null; back: string | null; dropRounds: number } | null;
}

export interface ReviewQueue {
  pending: ReviewQueueItem[];
  revision: ReviewQueueItem[];
}

const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));

export async function listReviewQueue(programId: string, groupId: string | null): Promise<ReviewQueue> {
  const admin = createAdminClient();
  let q = admin
    .from('cases')
    .select('id, owner_name, business_name, status, updated_at, support_type_id, early_closure_at, mentoring_outcome, extension_selected_at, extension_ended_at, extension_prev_status, support_types(name, required_rounds, extension_label, extension_extra_hours, extension_total_hours)')
    .eq('program_id', programId)
    .in('status', ['closure_requested', 'revision_requested', 'in_progress']);
  if (groupId) q = q.eq('support_type_id', groupId);
  const { data: cases } = await q;
  const list = cases ?? [];
  if (list.length === 0) return { pending: [], revision: [] };
  const caseIds = list.map((c) => c.id);

  // (2026-12-07) 케이스가 수백 건이라 in() 은 200개씩 나눠 읽는다(fetchAllIn) — 한 번에 넣으면 주소가 너무 길어 조용히 실패할 수 있다
  const [logs, history, obsFiles, responses, assigns, extra, reviews] = await Promise.all([
    fetchAllIn<{ id: string; case_id: string; report_registered_at: string | null; settlement_id: string | null }>(caseIds, (chunk, from, to) => admin.from('mentoring_logs').select('id, case_id, report_registered_at, settlement_id').in('case_id', chunk).range(from, to)),
    fetchAllIn<{ case_id: string; to_status: string; created_at: string }>(caseIds, (chunk, from, to) => admin.from('case_status_history').select('case_id, to_status, created_at').in('case_id', chunk).in('to_status', ['closure_requested', 'revision_requested']).order('created_at', { ascending: false }).range(from, to)),
    fetchAllIn<{ case_id: string }>(caseIds, (chunk, from, to) => admin.from('documents').select('case_id').in('case_id', chunk).eq('doc_key', 'observation_report').range(from, to)),
    fetchAllIn<{ case_id: string }>(caseIds, (chunk, from, to) => admin.from('survey_responses').select('case_id').in('case_id', chunk).range(from, to)),
    fetchAllIn<{ case_id: string; mentor_id: string }>(caseIds, (chunk, from, to) => admin.from('mentor_assignments').select('case_id, mentor_id').in('case_id', chunk).eq('is_active', true).range(from, to)),
    fetchAllIn<{ case_id: string; extra_rounds: number | null }>(caseIds, (chunk, from, to) => admin.from('round_extension_requests').select('case_id, extra_rounds').in('case_id', chunk).eq('status', 'approved').range(from, to)),
    fetchAllIn<{ case_id: string; comment: string | null; created_at: string }>(caseIds, (chunk, from, to) => admin.from('reviews').select('case_id, comment, created_at').in('case_id', chunk).eq('result', 'revision_requested').order('created_at', { ascending: false }).range(from, to)),
  ]);
  const mentorIds = Array.from(new Set((assigns ?? []).map((a) => a.mentor_id)));
  const mentors = await fetchAllIn<{ id: string; name: string }>(mentorIds, (chunk, from, to) => admin.from('users').select('id, name').in('id', chunk).range(from, to));
  const mentorName = new Map((mentors ?? []).map((m) => [m.id, m.name]));
  const mentorOf = new Map((assigns ?? []).map((a) => [a.case_id, a.mentor_id]));
  const obsFile = new Set((obsFiles ?? []).map((d) => d.case_id));
  const surveyed = new Set((responses ?? []).map((r) => r.case_id));
  const extraOf = new Map<string, number>();
  for (const e of extra ?? []) extraOf.set(e.case_id, (extraOf.get(e.case_id) ?? 0) + (e.extra_rounds ?? 0));
  const entered = new Map<string, string>();
  for (const h of history) {
    const key = `${h.case_id}:${h.to_status}`;
    if (!entered.has(key)) entered.set(key, h.created_at);
  }
  const revisionComment = new Map<string, string>();
  for (const r of reviews ?? []) if (!revisionComment.has(r.case_id) && r.comment) revisionComment.set(r.case_id, r.comment);
  // 이미 확정된 정산(취소 아님) — 멘토 변경·부분 정산으로 진행 회차가 먼저 정산된 케이스
  const settledRows = await fetchAllIn<{ case_id: string; net: number; status: string }>(caseIds, (chunk, from, to) =>
    admin.from('settlements').select('case_id, net, status').in('case_id', chunk).neq('status', 'canceled').range(from, to),
  );
  const settledByCase = new Map<string, number[]>();
  const settleStatusByCase = new Map<string, string[]>();
  for (const r of settledRows) {
    settledByCase.set(r.case_id, [...(settledByCase.get(r.case_id) ?? []), Number(r.net)]);
    settleStatusByCase.set(r.case_id, [...(settleStatusByCase.get(r.case_id) ?? []), r.status]);
  }
  const logsByCase = new Map<string, typeof logs>();
  for (const l of logs) logsByCase.set(l.case_id, [...(logsByCase.get(l.case_id) ?? []), l]);

  // 그룹별 관찰의견서 제출 여부
  const groupIds = Array.from(new Set(list.map((c) => c.support_type_id)));
  const obsRequired = await observationRequiredMap(groupIds);

  // 1) 대기열에 실을 케이스 고르기 → 2) 예상 정산을 한꺼번에 계산 (2026-12-07 — 케이스마다 차례로 계산해 10초 넘게 걸리던 문제)
  const chosen = list.filter((c) => {
    const st = c.support_types as unknown as { name: string; required_rounds: number } | null;
    const rounds = logsByCase.get(c.id) ?? [];
    const reported = rounds.filter((r) => r.report_registered_at);
    // 진행 중 케이스는 승인 게이트(canApproveClosure)와 같은 조건 — 필수 회차 이상 · 전부 보고서 · 관찰의견서 파일 — 일 때만 'ready' 로 싣는다
    if (c.status === 'in_progress' && !(rounds.length >= (st?.required_rounds ?? 0) && (st?.required_rounds ?? 0) > 0 && reported.length === rounds.length && (obsFile.has(c.id) || !caseObservationRequired(obsRequired.get(c.support_type_id) ?? true, c.mentoring_outcome)))) return false;
    // (2026-11-25) 이미 정산된 회차뿐인 진행 중 케이스(라운드 연장으로 다시 연 케이스 등)는 새 보고서가 생길 때까지 '서류 완비'로 싣지 않는다 — 승인 게이트와 같은 규칙
    if (c.status === 'in_progress' && (settledByCase.get(c.id)?.length ?? 0) > 0 && !rounds.some((r) => r.report_registered_at && !r.settlement_id)) return false;
    return true;
  });
  const estimates = await estimateSettlementsBatch(chosen.map((c) => ({ id: c.id, program_id: programId, support_type_id: c.support_type_id })));

  const items: ReviewQueueItem[] = [];
  for (const c of chosen) {
    const st = c.support_types as unknown as { name: string; required_rounds: number } | null;
    const rounds = logsByCase.get(c.id) ?? [];
    const reported = rounds.filter((r) => r.report_registered_at);
    const status = c.status === 'in_progress' ? 'ready' : (c.status as 'closure_requested' | 'revision_requested');
    const enteredAt = status === 'ready' ? c.updated_at : (entered.get(`${c.id}:${status}`) ?? c.updated_at);
    const est = estimates.get(c.id) ?? [];
    const mid = mentorOf.get(c.id) ?? null;
    items.push({
      caseId: c.id,
      ownerName: c.owner_name,
      businessName: c.business_name,
      groupId: c.support_type_id,
      groupName: st?.name ?? '-',
      status,
      mentorId: mid,
      mentorName: mid ? (mentorName.get(mid) ?? null) : null,
      waitingDays: daysSince(enteredAt),
      enteredAt,
      reportedRounds: reported.length,
      // 승인 게이트(canApproveClosure)와 같은 기준 — 추가 회차는 별도 (P32 리뷰 #9). 중도 종결 승인 케이스는 등록된 회차까지(2026-11-17)
      requiredRounds: closureRoundBase(!!c.early_closure_at, rounds.length, st?.required_rounds ?? 0),
      earlyClosure: !!c.early_closure_at,
      extraRounds: extraOf.get(c.id) ?? 0,
      hasObservation: obsFile.has(c.id),
      // (2026-11-23) 중도 종결도 관찰의견서 필수 — 면제 폐지, 그룹 설정만 따른다
      // (2026-12-07) 진행 후 포기([중도 포기] 표시)는 관찰의견서 면제 — 승인 게이트와 같은 함수
      observationRequired: caseObservationRequired(obsRequired.get(c.support_type_id) ?? true, c.mentoring_outcome),
      surveyAnswered: surveyed.has(c.id),
      expectedNet: est.reduce((s, e) => s + e.result.net, 0),
      settledNet: (settledByCase.get(c.id) ?? []).reduce((s, x) => s + x, 0),
      settledCount: (settledByCase.get(c.id) ?? []).length,
      revisionComment: status === 'revision_requested' ? (revisionComment.get(c.id) ?? null) : null,
      extension: extensionInfo(c, rounds, extraOf.get(c.id) ?? 0, settleStatusByCase.get(c.id) ?? []),
    });
  }
  items.sort((a, b) => a.enteredAt.localeCompare(b.enteredAt));
  return { pending: items.filter((i) => i.status === 'closure_requested' || i.status === 'ready'), revision: items.filter((i) => i.status === 'revision_requested') };
}

/** (2026-12-07) 라운드 연장 선정(아직 진행 중)인 케이스의 강제종료 계획 — 서버 액션과 같은 함수 */
function extensionInfo(
  c: { status: string; extension_selected_at?: string | null; extension_ended_at?: string | null; extension_prev_status?: string | null; support_types: unknown },
  rounds: { id: string; report_registered_at: string | null; settlement_id: string | null }[],
  approvedExtra: number,
  settlementStatuses: string[],
): ReviewQueueItem['extension'] {
  const st = c.support_types as { required_rounds?: number; extension_label?: string | null; extension_extra_hours?: number | null; extension_total_hours?: number | null } | null;
  const group = groupExtensionOf(st);
  if (!group.label || !c.extension_selected_at || c.extension_ended_at) return null;
  const plan = extensionForceEndPlan({
    label: group.label,
    selected: true,
    ended: false,
    status: c.status,
    prevStatus: c.extension_prev_status,
    logs: rounds.map((r) => ({ id: r.id, reported: !!r.report_registered_at, settled: !!r.settlement_id })),
    baseRounds: Number(st?.required_rounds ?? 0) + approvedExtra,
    settlementStatuses,
  });
  return { label: group.label, forceEndBlock: plan.block, back: plan.back, dropRounds: plan.dropLogIds.length };
}
