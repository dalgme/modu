import 'server-only';

import { observationRequiredMap } from '@/lib/workflow/observation-required';
import { caseObservationRequired, closureRoundBase } from '@/lib/workflow/observation-rule';
import { TRANSITIONS } from '@/lib/workflow/transitions';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAll, fetchAllIn } from '@/lib/supabase/paginate';
import { kstDate } from '@/lib/settlement/rates';
import { checkClosureReadiness, normalizeObservation } from '@/lib/workflow/closure';
import type { CaseStatus } from '@/types/case-status';

/** 운영사 "멘토 입력 대기" 큐 한 행 (P31) — 대행 위주 담당자가 어느 케이스에 무엇을 대신 입력해야 하는지 한눈에 본다. */
export interface MentorInputQueueRow {
  caseId: string;
  menteeName: string;
  businessName: string;
  groupName: string;
  mentorId: string | null;
  mentorName: string | null;
  status: CaseStatus;
  /** 진행일이 지났는데(오늘 이전) 보고서(2단계)가 없는 회차 수 */
  plannedWithoutReport: number;
  /** 보고서까지 등록된(이행) 회차 수 */
  reportedRounds: number;
  requiredRounds: number;
  /** 관찰의견서(웹 작성 총평 또는 업로드본) 존재 */
  hasObservation: boolean;
  /** 종결 요청 가능(checkClosureReadiness.ok) — in_progress / revision_requested 만 판정 */
  closureReady: boolean;
}

const QUEUE_STATUSES: CaseStatus[] = ['mentor_assigned', 'in_progress', 'revision_requested', 'reassignment_pending'];

/**
 * 행사(+그룹) 범위의 "멘토 입력 대기" 케이스 목록.
 *  - 상태: mentor_assigned / in_progress / revision_requested / reassignment_pending
 *  - 회차·배정·관찰의견서는 페이지 조회(fetchAll/fetchAllIn)로 1,000행 캡을 넘긴다
 *  - closureReady 는 회차·관찰의견서가 갖춰진 케이스에만 checkClosureReadiness 를 호출해(서버 게이트와 같은 함수) 비용을 줄인다
 */
export async function listMentorInputQueue(programId: string, supportTypeId: string | null): Promise<MentorInputQueueRow[]> {
  const admin = createAdminClient();
  const today = kstDate(new Date());

  const cases = await fetchAll<{ id: string; owner_name: string; business_name: string; status: CaseStatus; support_type_id: string; program_id: string; mentoring_outcome: string | null; early_closure_at: string | null }>((from, to) => {
    let q = admin.from('cases').select('id, owner_name, business_name, status, support_type_id, program_id, mentoring_outcome, early_closure_at').eq('program_id', programId).in('status', QUEUE_STATUSES).order('owner_name');
    if (supportTypeId) q = q.eq('support_type_id', supportTypeId);
    return q.range(from, to);
  });
  if (cases.length === 0) return [];
  const caseIds = cases.map((c) => c.id);
  const groupIds = Array.from(new Set(cases.map((c) => c.support_type_id)));

  const [groups, assigns, logs, obsRows, obsFiles] = await Promise.all([
    fetchAllIn<{ id: string; name: string; required_rounds: number }>(groupIds, (chunk, from, to) => admin.from('support_types').select('id, name, required_rounds').in('id', chunk).range(from, to)),
    fetchAllIn<{ case_id: string; mentor_id: string }>(caseIds, (chunk, from, to) => admin.from('mentor_assignments').select('case_id, mentor_id').in('case_id', chunk).eq('is_active', true).range(from, to)),
    fetchAllIn<{ case_id: string; started_at: string; report_registered_at: string | null }>(caseIds, (chunk, from, to) =>
      admin.from('mentoring_logs').select('case_id, started_at, report_registered_at').in('case_id', chunk).range(from, to),
    ),
    fetchAllIn<{ case_id: string; content: unknown }>(caseIds, (chunk, from, to) => admin.from('observation_reports').select('case_id, content').in('case_id', chunk).range(from, to)),
    fetchAllIn<{ case_id: string }>(caseIds, (chunk, from, to) => admin.from('documents').select('case_id').in('case_id', chunk).eq('doc_key', 'observation_report').range(from, to)),
  ]);
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const mentorByCase = new Map(assigns.map((a) => [a.case_id, a.mentor_id]));
  const mentorIds = Array.from(new Set(assigns.map((a) => a.mentor_id)));
  const mentors = await fetchAllIn<{ id: string; name: string }>(mentorIds, (chunk, from, to) => admin.from('users').select('id, name').in('id', chunk).range(from, to));
  const mentorName = new Map(mentors.map((m) => [m.id, m.name]));

  const logsByCase = new Map<string, typeof logs>();
  for (const l of logs) {
    const list = logsByCase.get(l.case_id) ?? [];
    list.push(l);
    logsByCase.set(l.case_id, list);
  }
  const obsWeb = new Set(obsRows.filter((o) => normalizeObservation(o.content).summary.trim().length > 0).map((o) => o.case_id));
  const obsFile = new Set(obsFiles.map((d) => d.case_id));
  // (2026-10-15) 관찰의견서가 필요 없는 그룹은 '있음'으로 본다 — '관찰의견서 없음' 칩·종결 가능 판정에서 빠지지 않게
  const obsRequired = await observationRequiredMap(groupIds);

  const rows: MentorInputQueueRow[] = cases.map((c) => {
    const g = groupById.get(c.support_type_id);
    const cl = logsByCase.get(c.id) ?? [];
    const reported = cl.filter((l) => l.report_registered_at);
    const mentorId = mentorByCase.get(c.id) ?? null;
    return {
      caseId: c.id,
      menteeName: c.owner_name,
      businessName: c.business_name,
      groupName: g?.name ?? '',
      mentorId,
      mentorName: mentorId ? (mentorName.get(mentorId) ?? null) : null,
      status: c.status,
      plannedWithoutReport: cl.filter((l) => !l.report_registered_at && kstDate(l.started_at) < today).length,
      reportedRounds: reported.length,
      requiredRounds: g?.required_rounds ?? 0,
      hasObservation: obsWeb.has(c.id) || obsFile.has(c.id) || !caseObservationRequired(obsRequired.get(c.support_type_id) ?? true, c.mentoring_outcome),
      closureReady: false,
    };
  });

  // 종결 가능 판정 (2026-12-07 재작성) — checkClosureReadiness 를 케이스마다 부르면 수백 건 × DB 왕복 7번이라 검수 화면이 느려졌다.
  // 같은 규칙(전이 상태 · 필수 회차 = closureRoundBase · 보고서 없는 회차 없음 · 관찰의견서 파일(포기 표시는 면제))을 이미 읽은 데이터로 판정하고,
  // 행사에 '필수서류 게이트'(require_group_docs)가 켜져 있을 때만 그 함수로 다시 확인한다(8건씩).
  const { data: program } = await admin.from('programs').select('closure_policy').eq('id', programId).maybeSingle();
  const requireGroupDocs = !!((program?.closure_policy ?? {}) as { require_group_docs?: boolean }).require_group_docs;
  const caseById = new Map(cases.map((c) => [c.id, c]));
  const candidates: MentorInputQueueRow[] = [];
  for (const r of rows) {
    const c = caseById.get(r.caseId)!;
    if (!TRANSITIONS.request_closure.from.includes(c.status as never)) continue;
    const cl = logsByCase.get(r.caseId) ?? [];
    const required = closureRoundBase(!!c.early_closure_at, cl.length, r.requiredRounds);
    if (cl.length < required || cl.some((l) => !l.report_registered_at)) continue;
    // 종결 요청 게이트는 업로드 파일만 인정(웹 작성 폐지 — OBSERVATION_WEB_DISABLED)
    if (caseObservationRequired(obsRequired.get(c.support_type_id) ?? true, c.mentoring_outcome) && !obsFile.has(r.caseId)) continue;
    if (requireGroupDocs) candidates.push(r);
    else r.closureReady = true;
  }
  for (let i = 0; i < candidates.length; i += 8) {
    await Promise.all(
      candidates.slice(i, i + 8).map(async (r) => {
        const readiness = await checkClosureReadiness(r.caseId);
        r.closureReady = readiness.ok;
      }),
    );
  }
  return rows;
}
