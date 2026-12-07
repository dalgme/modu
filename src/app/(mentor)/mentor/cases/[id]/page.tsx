import Link from 'next/link';
import { observationRequiredFor, observationTimingFor } from '@/lib/workflow/observation-required';
import { notFound } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { requireMentor } from '@/lib/auth/guards';
import { requireContext } from '@/lib/programs/context';
import { getCaseById, getCaseStatusHistory, listMentorCases, listPredecessorCases } from '@/lib/data/cases';
import { menteeLabel } from '@/lib/utils/labels';
import { getObservationReportFile, getRoundAllowance, listObservationHistory, listPendingRequestsForCase, listRounds } from '@/lib/data/rounds';
import { listTeamMembers } from '@/lib/data/team-members';
import { TeamPanel } from '@/components/cases/team-panel';
import { listCaseDocuments, listRequiredDocSlots } from '@/lib/workflow/case-documents';
import { RequiredDocsPanel } from '@/components/cases/required-docs-panel';
import { checkClosureReadiness } from '@/lib/workflow/closure';
import { createAdminClient } from '@/lib/supabase/admin';
import { MentorCaseNextStep } from '@/components/mentor/mentor-case-next-step';
import { resolveRate, kstDate, listRateRows } from '@/lib/settlement/rates';
import { canTransition } from '@/lib/workflow/transitions';
import { CaseDetailShell } from '@/components/cases/case-detail-shell';
import { CaseDetailBackNav } from '@/components/cases/case-detail-back-nav';
import { CaseDocumentsPanel } from '@/components/cases/case-documents-panel';
import { PdfOnlyNotice } from '@/components/files/pdf-only-notice';
import { MentorRoundBoard } from '@/components/mentor/mentor-round-board';
import { BundleDownloadButton } from '@/components/files/bundle-download-button';
import { MergedReportSection, mergedProps } from '@/components/files/merged-report-section';
import { mergedReportStatusFor } from '@/lib/files/merged-report';
import { BusinessPlanPanel } from '@/components/files/business-plan-panel';
import { closureRoundBase, observationEditable, observationUploadGate } from '@/lib/workflow/observation-rule';
import { hoursText, minutesOf } from '@/lib/workflow/extension-rule';
import { ObservationForm } from '@/components/mentor/observation-form';
import { MentorRequests } from '@/components/mentor/mentor-requests';
import { normalizeMentorRequestKind } from '@/lib/workflow/mentor-request-kind';
import { MentorCaseClosureSummary, showsClosureSummary } from '@/components/mentor/mentor-case-closure-summary';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { listCaseSettlements, listStatementFiles } from '@/lib/data/settlements';
import { estimateSettlements } from '@/lib/settlement/settle';
import { SettlementCard } from '@/components/settlement/settlement-card';
import { SettlementSummary } from '@/components/settlement/settlement-summary';
import { isGroupMatchingPublished } from '@/lib/matching/visibility';
import { MATCHING_HIDDEN_MENTOR_NOTICE } from '@/lib/matching/visibility-shared';

export const maxDuration = 60;

export default async function Page({ params }: { params: { id: string } }) {
  const profile = await requireMentor();
  const ctx = await requireContext(profile);
  const item = await getCaseById(params.id);
  if (!item || item.program_id !== ctx.programId || item.mentorId !== profile.id) notFound();
  // 매칭정보 감추기 라운드 (P54) — 공개 전에는 멘티 정보를 보여 주지 않는다
  if (!(await isGroupMatchingPublished(item.support_type_id))) {
    return (
      <main className="flex flex-col gap-4">
        <Link href="/mentor/dashboard" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ChevronLeft className="h-4 w-4" /> 대시보드로
        </Link>
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-6 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="text-lg font-bold">매칭 공개 전입니다</p>
          <p className="mt-2 text-sm leading-relaxed">{MATCHING_HIDDEN_MENTOR_NOTICE}</p>
        </div>
      </main>
    );
  }

  const today = kstDate(new Date());
  const [history, predecessors, rounds, allowance, obsFile, requests, docs, online, offline, rateRows, settlements, statements, estimates, slots, readiness, lastReview, siblings, obsHistory] = await Promise.all([
    getCaseStatusHistory(item.id),
    // 이전 단계 케이스는 다른 배정이라 RLS 로 못 읽는다 — 요약(그룹·멘토·회차)만 service_role 로 읽어 링크 없이 표시 (P30). 접근 근거 = 이 케이스의 담당 멘토(위 notFound 가드)
    listPredecessorCases(item.id, { admin: true }),
    listRounds(item.id),
    getRoundAllowance(item.id),
    getObservationReportFile(item.id),
    listPendingRequestsForCase(item.id),
    listCaseDocuments(item.id, 'mentor'),
    resolveRate(item.program_id, item.support_type_id, 'online', today),
    resolveRate(item.program_id, item.support_type_id, 'offline', today),
    listRateRows(item.program_id, item.support_type_id),
    listCaseSettlements(item.id),
    listStatementFiles(item.id),
    estimateSettlements(item.id, profile.id),
    listRequiredDocSlots(item.id, 'mentor'),
    checkClosureReadiness(item.id),
    // 보완 요청 사유 — 운영사 검수 기록(reviews) 최신 1건
    createAdminClient().from('reviews').select('result, comment, created_at').eq('case_id', item.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    // 이 멘토의 다른 담당 멘티(같은 행사, 활성 배정) — 이전/다음 이동 (P31). 들어간 그룹(기수)이 있으면 그 그룹 안에서만 (2026-10-29)
    listMentorCases(profile.id, { programId: ctx.programId, supportTypeId: ctx.supportTypeId ?? undefined }),
    // 관찰의견서 파일 변경 이력(업로드·수정·삭제) — 2026-09-30
    listObservationHistory(item.id),
  ]);
  const merged = await mergedReportStatusFor(item.id);
  // (2026-11-23) 중도 종결 승인 케이스 — 관찰의견서는 필수(면제 폐지). 검수 대기 중에도 올릴 수 있고 기준 회차 = 등록된 회차
  const earlyClosure = !!(await createAdminClient().from('cases').select('early_closure_at').eq('id', item.id).maybeSingle()).data?.early_closure_at;
  // 제목의 회차 이름은 지금 들어간 그룹이 아니라 이 케이스의 그룹 기준
  const caseGroupLabel =
    item.support_type_id === ctx.supportTypeId
      ? ctx.group?.round_label ?? null
      : ((await createAdminClient().from('support_types').select('round_label').eq('id', item.support_type_id).maybeSingle()).data?.round_label ?? null);
  const ordered = siblings.filter((c) => !c.mentorEnded).sort((a, b) => a.owner_name.localeCompare(b.owner_name, 'ko'));
  const idx = ordered.findIndex((c) => c.id === item.id);
  const prevCase = idx > 0 ? ordered[idx - 1]! : null;
  const nextCase = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1]! : null;
  // 직전 회차 — 다음 회차 등록 폼의 방법·시간·장소 기본값 (P31)
  const lastRoundRow = rounds.length > 0 ? rounds[rounds.length - 1]! : null;
  const lastRound = lastRoundRow ? { mode: lastRoundRow.mode === 'online' ? ('online' as const) : ('offline' as const), startedAt: lastRoundRow.started_at, endedAt: lastRoundRow.ended_at, place: lastRoundRow.place } : null;
  const teamMembers = await listTeamMembers(item.id);
  // 참가자 선택지 — 멘티 본인(대표)이 항상 첫 항목. 팀원 명단에 대표 표시가 있으면 함께 노출
  const participantOptions = [
    { key: 'mentee', name: item.owner_name, role: 'representative' as const, subLabel: '멘티' },
    ...teamMembers
      .filter((m) => m.name.trim() !== item.owner_name.trim() || !m.is_representative)
      .map((m) => ({
        key: m.id,
        name: m.name,
        role: m.is_representative ? ('representative' as const) : ('member' as const),
        subLabel: m.member_role ?? undefined,
      })),
  ];
  const myEstimate = estimates[0] ?? null;

  // (2026-11-25) 라운드 연장(예: 1기 3라운드) 선정 케이스는 추가 시간 수만큼 회차 칸이 더 열린다
  const maxRounds = item.requiredRounds + allowance.approvedExtra + allowance.extensionRounds;
  const ext = allowance.extension;
  const usedMinutes = rounds.reduce((sum, r) => sum + minutesOf(r.started_at, r.ended_at), 0);
  const roundsEditable = canTransition('submit_round', item.status);
  // 관찰의견서 = 업로드 파일만 인정 (2026-09-30 웹 작성 폐지)
  const hasObservation = !!obsFile;
  // (2026-10-15) 관찰의견서가 필요 없는 그룹(예: 1기 2라운드)은 제출란을 숨기고 [종결 요청]만 둔다
  const obsRequired = await observationRequiredFor(item.support_type_id);
  // 버튼 조건 = 서버 게이트(requestClosure)와 같은 함수 (P28) — 보고서 등록 기준 회차·서명/필수서류 정책 포함
  const closureOk = readiness.ok;
  const closureHint = readiness.hint;
  const reported = rounds.filter((r) => r.report_registered_at).length;
  // 관찰의견서 업로드 열림 = 계획 회차 보고서 전부 등록 (서버 uploadObservationFile 과 같은 함수)
  // 라운드 설정 '언제든지'(2기 등)면 회차 진행과 무관하게 바로 열림 (2026-11-02, 0094)
  const obsGate = observationUploadGate(rounds, closureRoundBase(earlyClosure, rounds.length, item.requiredRounds), await observationTimingFor(item.support_type_id));
  // 검수 승인(정산 확정) 이후·중도 종료 = 멘토 쪽 절차가 끝난 케이스 — 요청 버튼을 숨기고 열람 전용 안내 (2026-10-01)
  const finished = ['settlement_pending', 'settlement_batched', 'closed', 'withdrawn'].includes(item.status);
  const lastAt = (to: string) => history.filter((h) => h.to_status === to).map((h) => h.created_at).sort().pop() ?? null;
  const revisionNote = item.status === 'revision_requested' && lastReview.data?.result === 'revision_requested' ? { comment: lastReview.data.comment, at: lastReview.data.created_at } : null;

  return (
    <main className="flex flex-col gap-5">
      <CaseDetailBackNav dashboardHref="/mentor/dashboard" />
      {ordered.length > 1 && (
        <nav aria-label="담당 멘티 이동" className="flex items-center justify-between gap-2 text-xs">
          {prevCase ? (
            <Link href={`/mentor/cases/${prevCase.id}`} className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1.5 font-medium hover:bg-accent">
              <ChevronLeft className="h-3.5 w-3.5" /> 이전 멘티 · {menteeLabel(prevCase.owner_name, prevCase.business_name)}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">{idx + 1} / {ordered.length}</span>
          {nextCase ? (
            <Link href={`/mentor/cases/${nextCase.id}`} className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1.5 font-medium hover:bg-accent">
              이 멘토의 다음 멘티 · {menteeLabel(nextCase.owner_name, nextCase.business_name)} <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
      <MentorCaseNextStep
        status={item.status}
        reported={reported}
        planned={rounds.length}
        required={item.requiredRounds}
        maxRounds={maxRounds}
        hasObservation={hasObservation || !obsRequired}
        observationRequired={obsRequired}
        earlyClosure={earlyClosure}
        extensionHint={ext.active && ext.capMinutes !== null && ext.capMinutes - usedMinutes > 0 && rounds.length < maxRounds ? `${ext.label} 추가 멘토링 ${hoursText(ext.capMinutes - usedMinutes)}을 진행하세요` : null}
        closureOk={closureOk}
        closureHint={closureHint}
        revisionNote={revisionNote}
        reportPending={rounds.filter((r) => !r.report_registered_at && new Date(r.started_at).getTime() <= Date.now()).map((r) => r.round_no)}
        nextPlanned={rounds.filter((r) => !r.report_registered_at && new Date(r.started_at).getTime() > Date.now()).map((r) => ({ roundNo: r.round_no, startedAt: r.started_at }))[0] ?? null}
      />
      {/* 배치: 다음 할 일 배너 → (셸) 제목·단계 막대 → 가로형 멘티 정보(infoFirst) → 요청·종결 → 회차 → 관찰의견서 → 정산 → 서류 */}
      <CaseDetailShell item={item} history={history} predecessors={predecessors} predecessorLinks={false} branding={ctx.branding} basePath="/mentor/cases" infoFirst>
        {showsClosureSummary(item.status) && (
          <MentorCaseClosureSummary
            status={item.status}
            programName={ctx.program.name}
            groupName={item.supportTypeName}
            assignedAt={item.mentorAssignedAt}
            steps={{
              closureRequestedAt: lastAt('closure_requested'),
              approvedAt: lastAt('settlement_pending'),
              batchedAt: lastAt('settlement_batched'),
              closedAt: item.closed_at ?? lastAt('closed'),
              withdrawnAt: lastAt('withdrawn'),
            }}
            reported={reported}
            required={item.requiredRounds}
            observationName={obsFile?.name ?? null}
            settlements={settlements
              .filter((s) => s.mentor_id === profile.id)
              .map((s) => ({ id: s.id, kind: s.kind, status: s.status, net: s.net, gross: s.gross, roundCount: s.roundCount, paidAt: s.paid_at }))}
          />
        )}
        <div id="requests" className="scroll-mt-36" />
        {!finished && (
        <MentorRequests
          caseId={item.id}
          canRequestClosure={closureOk}
          observationRequired={obsRequired}
          closureHint={closureHint}
          canRequestExtension={roundsEditable}
          pendingExtension={requests.extensions.some((r) => r.status === 'pending')}
          canRequestWithdrawal={canTransition('request_mentor_withdrawal', item.status)}
          pendingWithdrawal={requests.withdrawals.some((r) => r.status === 'pending')}
          pendingWithdrawalKind={(() => { const p = requests.withdrawals.find((r) => r.status === 'pending'); return p ? normalizeMentorRequestKind(p.kind) : null; })()}
        />
        )}

        {/* 멘티 사업계획서·참고파일 — 미리보기 전용(행사 설정으로 다운로드 허용 시만 내려받기, 2026-09-30). 담당 확인은 위 notFound 가드 */}
        <BusinessPlanPanel caseId={item.id} viewer="mentor" />

        {/* 멘티 팀원 정보 — 멘토가 직접 등록해 회차 참가자로 고른다 (2026-11-02). 진행 중일 때만 편집 칸 */}
        {roundsEditable && (
          <TeamPanel
            mode="mentor"
            caseId={item.id}
            menteeName={item.owner_name}
            item={item.item}
            itemDescription={null}
            members={teamMembers.map((m) => ({ id: m.id, name: m.name, member_role: m.member_role, phone: m.phone, email: m.email, is_representative: m.is_representative }))}
          />
        )}

        {/* [OOO] 멘티 컨설팅 — 코럴(brand.coral) 머리 박스 + 아래 회차 목록과 여백 (2026-09-30) */}
        <Card id="rounds" className="scroll-mt-36 overflow-hidden border-brand-coral/40 bg-brand-coral/[0.04] dark:bg-brand-coral/10">
          <CardHeader className="space-y-1.5 bg-brand-coral pb-4 text-white">
            <CardTitle className="flex flex-wrap items-baseline gap-x-2 text-base text-white">
              [{item.owner_name}] 멘티 {caseGroupLabel ?? '컨설팅'}
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-xs font-normal text-white/90">
                등록 {rounds.length} / {maxRounds}회 · 보고서 {reported}건
                {allowance.approvedExtra > 0 && ` · 추가 ${allowance.approvedExtra}회 승인`}
              </span>
            </CardTitle>
            {ext.active && (
              <p className="rounded-md bg-white/20 px-2 py-1 text-sm font-semibold text-white">
                ★ {ext.label} 선정 멘티 — 멘토링 {allowance.extensionRounds}시간 추가(회차 {allowance.extensionRounds}칸 추가), 모든 회차를 합쳐 {ext.capMinutes ? hoursText(ext.capMinutes) : '-'}까지 · 지금 {hoursText(usedMinutes)} 등록
                {ext.capMinutes !== null && ` · 남은 ${hoursText(Math.max(0, ext.capMinutes - usedMinutes))}`}
              </p>
            )}
            {ext.ended && (
              <p className="rounded-md bg-white/20 px-2 py-1 text-sm font-semibold text-white">
                {ext.label} 강제종료 — 추가 시간을 쓰지 않고 끝났습니다. 2라운드까지의 회차·정산은 그대로입니다.
              </p>
            )}
            <p className="text-xs text-white/90">
              {finished
                ? '절차가 끝난 멘티입니다 — 회차 일정·보고서는 열람과 [미리보기]·[다운로드]만 할 수 있습니다.'
                : `회차마다 [N차 예정 등록]으로 일정을 먼저 등록하고, 멘토링을 마친 뒤 그 회차의 [보고서 업로드]를 하면 이행으로 인정되어 정산에 포함됩니다. 보고서를 고쳐야 하면 [보고서 수정 업로드]로 다시 올리세요. 파일 이름은 ‘${obsRequired ? '책임멘토 멘토링 보고서 및 관찰 의견서' : '책임멘토 멘토링 보고서'}(멘토명멘토-멘티명멘티)_N회차’로 자동 저장됩니다.`}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 pt-6">
            {!finished && <PdfOnlyNotice />}
            <MentorRoundBoard
              caseId={item.id}
              menteeName={item.owner_name}
              rounds={rounds}
              maxRounds={maxRounds}
              editable={roundsEditable}
              viewerMentorId={profile.id}
              rates={{ online: online?.unitPrice ?? null, offline: offline?.unitPrice ?? null }}
              rateRows={rateRows}
              supportTypeId={item.support_type_id}
              participantOptions={participantOptions}
              lastRound={lastRound}
              observationRequired={obsRequired}
            />
            <MergedReportSection caseId={item.id} status={mergedProps(merged)} canBuild={!finished} />
          </CardContent>
        </Card>

        {obsRequired && (
        <Card id="observation" className="scroll-mt-36">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">[{item.owner_name}] 멘티 관찰의견서</CardTitle>
              {/* ② 이 멘티의 회차 보고서 전부 + 관찰의견서 ZIP (2026-09-30) */}
              <BundleDownloadButton scope="case" id={item.id} label="보고서·관찰의견서 ZIP" />
            </div>
            <p className="text-xs text-muted-foreground">멘티당 1건 · 파일 업로드로 제출합니다. 계획된 회차의 보고서를 모두 올리면 [파일 업로드]가 열리고, 종결 요청 시 운영사에 제출됩니다.</p>
            {earlyClosure && !hasObservation && (
              <p className="mt-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
                중도 종결된 멘티도 관찰의견서는 필수입니다. 진행한 회차까지의 내용으로 작성해 올려 주세요 — 올려야 운영사가 검수를 승인할 수 있습니다.
              </p>
            )}
          </CardHeader>
          <CardContent>
            <ObservationForm caseId={item.id} file={obsFile ? { id: obsFile.id, name: obsFile.name, createdAt: obsFile.createdAt, updatedAt: obsFile.updatedAt } : null} history={obsHistory} editable={observationEditable(item.status, earlyClosure)} uploadGate={obsGate} />
          </CardContent>
        </Card>
        )}

        {myEstimate && myEstimate.rounds.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">예상 정산액 (미확정)</CardTitle>
              <p className="text-xs text-muted-foreground">등록한 회차 기준 예상액입니다. 운영사 검수 승인 시 같은 계산으로 확정됩니다.</p>
            </CardHeader>
            <CardContent>
              <SettlementSummary
                compact
                f={{ lines: myEstimate.result.lines, gross: myEstimate.result.gross, taxable: myEstimate.result.taxable, income_tax: myEstimate.result.income_tax, local_tax: myEstimate.result.local_tax, withholding: myEstimate.result.withholding, net: myEstimate.result.net, method: myEstimate.result.policy.method, exempted: myEstimate.result.exempted }}
              />
            </CardContent>
          </Card>
        )}
        <SettlementCard items={settlements.filter((s) => s.mentor_id === profile.id)} statements={statements} title="내 확정 정산" />

        <RequiredDocsPanel caseId={item.id} slots={slots} viewerRole="mentor" canUpload={roundsEditable} />
        <CaseDocumentsPanel caseId={item.id} docs={docs} viewerRole="mentor" canUpload={roundsEditable} />
      </CaseDetailShell>
    </main>
  );
}
