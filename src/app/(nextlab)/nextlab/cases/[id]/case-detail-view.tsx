import Link from 'next/link';
import { notFound } from 'next/navigation';

import { createAdminClient } from '@/lib/supabase/admin';

import { requireNextlab } from '@/lib/auth/guards';
import { requireContext } from '@/lib/programs/context';
import { getCaseById, getCaseStatusHistory, listMentorsForProgram, listPredecessorCases, listSuccessorCases } from '@/lib/data/cases';
import { getObservationReportFile, listObservationHistory, listPendingRequestsForCase, listRounds } from '@/lib/data/rounds';
import { listCaseDocuments, listRequiredDocSlots } from '@/lib/workflow/case-documents';
import { getCaseSurvey } from '@/lib/data/survey';
import { listTeamMembers } from '@/lib/data/team-members';
import { TeamPanel } from '@/components/cases/team-panel';
import { RequiredDocsPanel } from '@/components/cases/required-docs-panel';
import { BusinessPlanPanel } from '@/components/files/business-plan-panel';
import { SurveyResultCard } from '@/components/cases/survey-result-card';
import { MentorChangePanel } from '@/components/nextlab/mentor-change-panel';
import { listLatestRecommendations } from '@/lib/matching/recommend';
import { listTags } from '@/lib/settings/data';
import { MatchRecommendations } from '@/components/matching/match-recommendations';
import { MenteeProfileForm, type TagOptions } from '@/components/matching/profile-forms';
import { listCaseSettlements, listStatementFiles } from '@/lib/data/settlements';
import { estimateSettlements } from '@/lib/settlement/settle';
import { canApproveClosure } from '@/lib/workflow/review';
import { ClosureReviewPanel } from '@/components/settlement/closure-review-panel';
import { SettlementCard } from '@/components/settlement/settlement-card';
import { CaseEndPanel } from '@/components/settlement/case-end-panel';
import { canTransition } from '@/lib/workflow/transitions';
import { CaseDetailShell } from '@/components/cases/case-detail-shell';
import { CaseDetailBackNav } from '@/components/cases/case-detail-back-nav';
import { CaseNextStep } from '@/components/cases/case-next-step';
import { ViewAsStartButton } from '@/components/nextlab/view-as-start-button';
import { MentorAssignPanel } from '@/components/cases/mentor-assign-panel';
import { MenteeInvitePanel } from '@/components/cases/mentee-invite-panel';
import { CaseDocumentsPanel } from '@/components/cases/case-documents-panel';
import { CaseDeletePanel } from '@/components/cases/case-delete-panel';
import { CaseScopeBanner } from '@/components/cases/case-scope-banner';
import { CaseActivityCard, type CaseActivityItem } from '@/components/cases/case-activity-card';
import { RoundsList } from '@/components/mentor/rounds-list';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/utils/format';
import { listStaffGroupIds } from '@/lib/programs/data';
import { hasCapability } from '@/lib/auth/capabilities';
import { describeAudit, isViaViewAs } from '@/lib/audit/describe';
import { listCaseAuditRows } from '@/lib/audit/case-rows';
import { CASE_STATUS_META } from '@/types/case-status';
import { fmt } from '@/lib/programs/branding';
import { FileActions } from '@/components/files/file-preview';
import { ObservationFileLog } from '@/components/files/observation-file-log';
import { observationRequiredFor } from '@/lib/workflow/observation-required';
import { BundleDownloadButton } from '@/components/files/bundle-download-button';
import { MergedReportSection, mergedProps } from '@/components/files/merged-report-section';
import { mergedReportStatusFor } from '@/lib/files/merged-report';

/**
 * 운영사 케이스 상세 (공용 본문) — mode 'full' = 회원 명단에서 여는 전체 화면(/nextlab/cases/[id]),
 * 'review' = [검수] 화면에서 여는 검수 전용 화면(/nextlab/review/[id], 2026-12-09):
 * 멘토 배정·AI 매칭 추천·멘티 정보·팀 정보·멘티 초대를 빼서 검수 패널 바로 아래에 회차 보고서·관찰의견서가 오게 한다.
 */
export async function NextlabCaseDetail({ id, mode }: { id: string; mode: 'full' | 'review' }) {
  const params = { id };
  const review = mode === 'review';
  const profile = await requireNextlab();
  const ctx = await requireContext(profile);
  const item = await getCaseById(params.id);
  if (!item || item.program_id !== ctx.programId) notFound();
  const canViewAs = hasCapability(ctx, 'members.view_as');

  const [history, predecessors, successors, mentors, rounds, obsFile, requests, docs, settlements, statements, estimates, slots, survey, changeReqs, recs, menteeProfile, tags, myGroupIds, caseAudit, obsHistory] = await Promise.all([
    getCaseStatusHistory(item.id),
    listPredecessorCases(item.id),
    listSuccessorCases(item.id),
    listMentorsForProgram(ctx.programId, item.support_type_id),
    listRounds(item.id),
    getObservationReportFile(item.id),
    listPendingRequestsForCase(item.id),
    listCaseDocuments(item.id, 'nextlab'),
    listCaseSettlements(item.id),
    listStatementFiles(item.id),
    estimateSettlements(item.id),
    listRequiredDocSlots(item.id, 'nextlab'),
    getCaseSurvey(item.id),
    createAdminClient().from('mentor_change_requests').select('id, reason, created_at').eq('case_id', item.id).eq('status', 'pending').order('created_at'),
    listLatestRecommendations(item.id),
    createAdminClient().from('mentee_profiles').select('*').eq('case_id', item.id).maybeSingle(),
    listTags(ctx.programId),
    listStaffGroupIds(ctx.programId, profile.id),
    // [조치 이력] — entity_type='cases' + metadata.case_id 로 남은 회차·서류·메시지·대행 기록까지, 최근 50건 (P31)
    listCaseAuditRows(params.id, ctx.programId, 50),
    listObservationHistory(item.id),
  ]);
  const merged = await mergedReportStatusFor(item.id);
  const teamMembers = await listTeamMembers(item.id);
  // 담당 외 그룹 안내: 현재 범위 그룹이 있는데 다르면 'scope', 내 담당 그룹 지정이 있는데 포함되지 않으면 'duty'
  const scopeReason: 'scope' | 'duty' | null = ctx.supportTypeId && ctx.supportTypeId !== item.support_type_id ? 'scope' : myGroupIds.length > 0 && !myGroupIds.includes(item.support_type_id) ? 'duty' : null;
  // 조치 이력 = 상태 이력 + 감사로그(메모 포함) 시각 역순 병합, 최근 50건
  const behalfIds = caseAudit.map((a) => (a.metadata && typeof a.metadata === 'object' && !Array.isArray(a.metadata) ? (a.metadata as { on_behalf_of?: unknown }).on_behalf_of : null)).filter((x): x is string => typeof x === 'string');
  const actorIds = Array.from(new Set([...history.map((h) => h.changed_by), ...caseAudit.map((a) => a.actor_id), ...behalfIds].filter((x): x is string => !!x)));
  const { data: actorRows } = actorIds.length ? await createAdminClient().from('users').select('id, name').in('id', actorIds) : { data: [] as { id: string; name: string }[] };
  const actorName = new Map((actorRows ?? []).map((u) => [u.id, u.name]));
  const statusLabel = (st: string) => fmt(CASE_STATUS_META[st as keyof typeof CASE_STATUS_META]?.label ?? st, ctx.branding);
  const activity: CaseActivityItem[] = [
    ...history.map((h) => ({
      id: `h-${h.id}`,
      at: h.created_at,
      kind: 'status' as const,
      actorName: h.changed_by ? (actorName.get(h.changed_by) ?? null) : null,
      category: '상태',
      text: `${h.from_status ? `${statusLabel(h.from_status)} → ` : ''}${statusLabel(h.to_status)}${h.note ? ` — ${h.note}` : ''}`,
    })),
    ...caseAudit.map((a) => {
      const m = a.metadata && typeof a.metadata === 'object' && !Array.isArray(a.metadata) ? (a.metadata as Record<string, unknown>) : {};
      const onBehalf = typeof m.on_behalf_of === 'string' ? m.on_behalf_of : null;
      const d = describeAudit({ action: a.action, entity_type: a.entity_type, entity_id: a.entity_id, metadata: a.metadata, actorName: a.actor_id ? (actorName.get(a.actor_id) ?? null) : null, onBehalfOfName: onBehalf ? (actorName.get(onBehalf) ?? null) : null });
      return { id: `a-${a.id}`, at: a.created_at, kind: a.action === 'case.memo' ? ('memo' as const) : ('audit' as const), actorName: a.actor_id ? (actorName.get(a.actor_id) ?? null) : null, category: d.category, text: d.text, viaViewAs: isViaViewAs(a.metadata) };
    }),
  ]
    .sort((x, y) => (x.at < y.at ? 1 : -1))
    .slice(0, 50);
  const tagOptions: TagOptions = {};
  for (const t of tags) (tagOptions[t.category] ??= []).push(t.label);
  const mp = menteeProfile.data;
  const pendingExt = requests.extensions.filter((r) => r.status === 'pending');
  const pendingWd = requests.withdrawals.filter((r) => r.status === 'pending');
  const SOURCE_LABEL = { mentor_in_group: '그룹 내 멘토별 설정', group: '그룹 일괄 설정', program: '행사 기본' } as const;
  // 검수 승인 가능 여부는 서버 판정 함수 그대로 (§3 불변 규칙: 버튼 조건 = 서버 게이트, P31)
  // (2026-10-01) 회차 보고서·관찰의견서가 모두 등록되면 종결 요청 전이라도 승인 가능 — 전이 상수(review_approve.from) 상태에서 판정
  const approval = canTransition('review_approve', item.status) ? await canApproveClosure(item.id) : { ok: false, reason: null as string | null };
  // 라운드별 관찰의견서 제출 여부 (P53) — '지금 할 일' 문구에서 관찰의견서를 뺄지
  const obsRequiredHere = await observationRequiredFor(item.support_type_id);
  const showReview = item.status === 'closure_requested' || (canTransition('review_approve', item.status) && approval.ok);
  const estimateProps = estimates.map((e) => ({
    mentorId: e.mentorId,
    mentorName: e.mentorName,
    roundIds: e.rounds.map((r) => r.log_id),
    source: SOURCE_LABEL[e.withholding.source],
    figures: { lines: e.result.lines, gross: e.result.gross, taxable: e.result.taxable, income_tax: e.result.income_tax, local_tax: e.result.local_tax, withholding: e.result.withholding, net: e.result.net, method: e.result.policy.method, exempted: e.result.exempted },
  }));

  return (
    <main className="flex flex-col gap-5">
      {review ? (
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/nextlab/review" className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-background px-3 text-sm font-semibold hover:bg-accent">
            ← 검수 목록으로
          </Link>
          <Link href={`/nextlab/cases/${item.id}`} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
            전체 케이스 화면(멘토 배정·멘티 정보·팀 정보) 열기
          </Link>
        </div>
      ) : (
        <CaseDetailBackNav dashboardHref="/nextlab/dashboard" />
      )}
      {scopeReason && <CaseScopeBanner groupName={item.supportTypeName} reason={scopeReason} />}
      <CaseNextStep
        {...(review ? { sections: ['#review', '#settlement', '#change', '#rounds', '#observation', '#docs'] } : {})}
        status={item.status}
        mentorName={item.mentorName}
        roundsReported={rounds.filter((r) => r.report_registered_at).length}
        roundsPlanned={rounds.length}
        requiredRounds={item.requiredRounds}
        pendingRequests={pendingExt.length + pendingWd.length}
        pendingChangeRequests={(changeReqs.data ?? []).length}
        menteeLinked={!!item.mentee_id}
        mentorInput={{ plannedWithoutReport: rounds.filter((r) => !r.report_registered_at && new Date(r.started_at).getTime() <= Date.now()).length, hasObservation: !!obsFile }}
        approvable={approval.ok}
        observationRequired={obsRequiredHere}
      />
      {/* 종결 요청 상태에서는 검수 패널을 "지금 할 일" 바로 아래에 — 스크롤 없이 승인/보완 (2026-09-24) */}
      {showReview && (
        <div id="review" className="scroll-mt-40">
          <ClosureReviewPanel
            caseId={item.id}
            estimates={estimateProps}
            observationUrl={obsFile?.url ?? null}
            canApprove={{ ok: approval.ok, reason: approval.reason ?? '', settledAlready: 'settledAlready' in approval ? !!approval.settledAlready : false, gaveUp: 'gaveUp' in approval ? !!approval.gaveUp : false, observationBlocked: 'observationRequired' in approval && !!approval.observationRequired && !approval.hasObservation && !approval.ok }}
            settledBefore={settlements
              .filter((s) => s.status !== 'canceled')
              .map((s) => ({ id: s.id, mentorName: s.mentorName, kind: s.kind, rounds: s.roundCount, gross: Number(s.gross), net: Number(s.net), batchTitle: s.batchTitle ?? null, batchStatus: s.batchStatus ?? null }))} canReview={hasCapability(ctx, 'review')} canRevise={canTransition('review_revision', item.status)} />
        </div>
      )}
      <CaseDetailShell item={item} history={history} predecessors={predecessors} successors={successors} branding={ctx.branding} basePath="/nextlab/cases" showLoginId>
        {!review && (<>
        <div id="invite" className="scroll-mt-40" />
        <MenteeInvitePanel caseId={item.id} menteeLinked={!!item.mentee_id} defaultName={item.owner_name} defaultPhone={item.phone} defaultEmail={item.email} />
        {canViewAs && item.mentee_id && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>멘티 대신 필수서류 제출·만족도 응답을 처리해야 하면 멘티 대행으로 들어갑니다 (동의·서명은 본인만 가능).</span>
            <ViewAsStartButton targetUserId={item.mentee_id} targetName={item.owner_name} caseId={item.id} returnTo={`/nextlab/cases/${item.id}#invite`} size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" label={`${item.owner_name} 멘티 대행으로 열기`} />
          </div>
        )}
        <div id="assign" className="scroll-mt-40" />
        <MentorAssignPanel
          caseId={item.id}
          mentors={mentors.map((m) => ({ id: m.id, name: m.inGroup ? m.name : `${m.name} (그룹 외)` }))}
          assignable={canTransition('assign_mentor', item.status)}
          currentMentorName={item.mentorName}
          currentMentorId={item.mentorId}
          reassignable={item.mentorId !== null && canTransition('reassign_mentor', item.status)}
          recallable={item.mentorId !== null && canTransition('recall_mentor', item.status)}
          forceEndable={item.mentorId !== null && canTransition('force_end_mentor', item.status)}
        />

        {(canTransition('assign_mentor', item.status) || canTransition('reassign_mentor', item.status)) && (
          <MatchRecommendations caseId={item.id} initial={recs} assignable={canTransition('assign_mentor', item.status)} reassignable={item.mentorId !== null && canTransition('reassign_mentor', item.status)} currentMentorId={item.mentorId} modelConfigured={!!process.env.ANTHROPIC_API_KEY} />
        )}
        <div id="profile" className="scroll-mt-40" />
        <MenteeProfileForm caseId={item.id} value={mp ? { industry: mp.industry, stage: mp.stage, region: mp.region, preferred_mode: mp.preferred_mode, needs: mp.needs, keywords: mp.keywords, summary: mp.summary, nickname: mp.nickname, external_no: mp.external_no, mentee_type: mp.mentee_type, preferred_mentor: mp.preferred_mentor, note: mp.note } : null} tags={tagOptions} />

        <div id="team" className="scroll-mt-40" />
        <TeamPanel
          caseId={item.id}
          item={item.item}
          itemDescription={mp?.item_description ?? null}
          members={teamMembers.map((m) => ({ id: m.id, name: m.name, member_role: m.member_role, phone: m.phone, email: m.email, is_representative: m.is_representative }))}
        />
        </>)}

        <div id="settlement" className="scroll-mt-40" />
        <SettlementCard items={settlements} statements={statements} canCancel={hasCapability(ctx, 'settlement')} canReopen={hasCapability(ctx, 'settlement') && hasCapability(ctx, 'settlement.submit')} batchHrefBase="/nextlab/settlements/batches" />

        {pendingExt.length > 0 && (
          <Card className="border-amber-300">
            <CardHeader>
              <CardTitle className="text-base">추가 회차 요청 (처리 대기)</CardTitle>
              <p className="text-xs text-muted-foreground">승인·반려는 <a href="/nextlab/board?tab=requests" className="text-primary underline">게시판 › 처리 대기 요청</a>에서 처리합니다.</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {pendingExt.map((r) => (
                <p key={r.id}>
                  +{r.extra_rounds}회 · {formatDateTime(r.created_at)} — {r.reason}
                </p>
              ))}
            </CardContent>
          </Card>
        )}

        <div id="change" className="scroll-mt-40" />
        <MentorChangePanel requests={changeReqs.data ?? []} mentors={mentors.map((m) => ({ id: m.id, name: m.inGroup ? m.name : `${m.name} (그룹 외)` }))} currentMentorId={item.mentorId} />

        <CaseEndPanel
          caseId={item.id}
          pendingWithdrawals={pendingWd.map((r) => ({ id: r.id, reason: r.reason, created_at: r.created_at, kind: (r as { kind?: string }).kind === 'early_closure' ? 'early_closure' : 'reassign' }))}
          canDecideWithdrawal={canTransition('approve_mentor_withdrawal', item.status)}
          canForceEnd={canTransition('force_end_mentor', item.status)}
          canWithdrawCase={canTransition('withdraw_case', item.status)}
          hasActiveMentor={item.mentorId !== null}
          unsettledRounds={estimates.reduce((n, e) => n + e.rounds.length, 0)}
          canReinstate={canTransition('reinstate_case', item.status) && (!ctx.grade || ctx.grade === 'pl')}
          withdrawnReason={item.withdrawn_reason ?? null}
        />

        <Card id="rounds" className="scroll-mt-40">
          <CardHeader>
            <CardTitle className="text-base">
              회차 {rounds.length} / {item.requiredRounds}
              <span className="ml-2 text-xs font-normal text-muted-foreground">보고서 등록 {rounds.filter((r) => r.report_registered_at).length}회차</span>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>회차 등록·보고서·관찰의견서는 담당 멘토가 합니다. 멘토를 대신해 처리해야 하면 대행 로그인으로 그 화면에서 등록하세요.</span>
              {canViewAs && item.mentorId && item.mentorName && <ViewAsStartButton targetUserId={item.mentorId} targetName={item.mentorName} caseId={item.id} returnTo={`/nextlab/cases/${item.id}#rounds`} size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" label={`${item.mentorName} 멘토 대행으로 이 케이스 열기`} />}
            </div>
          </CardHeader>
          <CardContent>
            <RoundsList caseId={item.id} rounds={rounds} editable={false} operatorCorrect={hasCapability(ctx, 'case.manage')} />
            <MergedReportSection caseId={item.id} status={mergedProps(merged)} />
          </CardContent>
        </Card>

        <Card id="observation" className="scroll-mt-40">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle className="text-base">[{item.owner_name}] 멘티 관찰의견서</CardTitle>
            {/* ② 이 멘티의 회차 보고서 전부 + 관찰의견서를 "멘토명-멘티명" 폴더로 한 번에 (2026-09-30) */}
            <BundleDownloadButton scope="case" id={item.id} label="보고서·관찰의견서 ZIP" />
          </CardHeader>
          <CardContent className="text-sm">
            {obsFile ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="min-w-0 truncate">{obsFile.name}</b>
                  <FileActions docId={obsFile.id} name={obsFile.name} />
                </div>
                <ObservationFileLog fileName={obsFile.name} createdAt={obsFile.createdAt} updatedAt={obsFile.updatedAt} history={obsHistory} />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-muted-foreground">아직 제출되지 않았습니다.</p>
                {obsHistory.length > 0 && <ObservationFileLog fileName={null} createdAt={null} updatedAt={null} history={obsHistory} />}
              </div>
            )}
          </CardContent>
        </Card>

        <SurveyResultCard survey={survey} />
        <CaseActivityCard caseId={item.id} items={activity} canMemo={hasCapability(ctx, 'case.manage')} />
        <div id="docs" className="scroll-mt-40" />
        <a
          href={`/api/staff/case-docs-zip?case=${item.id}`}
          className="flex items-center justify-between rounded-lg border bg-background px-4 py-2.5 text-sm font-semibold hover:bg-accent"
          title="회차 보고서·사진·관찰의견서·정산서·필수서류를 종류별 폴더로 정리한 ZIP"
        >
          <span>📦 이 케이스 서류 일괄 다운로드 (ZIP) — 정산 증빙 제출용</span>
          <span>↓</span>
        </a>
        {/* (2026-09-30) 파일 관리에서 올린 사업계획서·참고파일 — 운영사는 항상 내려받기 가능 */}
        <BusinessPlanPanel caseId={item.id} viewer="staff" />
        <RequiredDocsPanel caseId={item.id} slots={slots} viewerRole="nextlab" canUpload />
        <CaseDocumentsPanel caseId={item.id} docs={docs} viewerRole="nextlab" canUpload />
        {hasCapability(ctx, 'case.delete') && <CaseDeletePanel caseId={item.id} ownerName={item.owner_name} businessName={item.business_name} />}
      </CaseDetailShell>
    </main>
  );
}
