import { loadCaseExtensions } from '@/lib/workflow/extension';
import { pastMentorLabel } from '@/lib/workflow/past-mentor';
import Link from 'next/link';
import { Briefcase, Building2, Download, GraduationCap, Link2, Network, UserPlus, UserX, Users } from 'lucide-react';

import { requireNextlab } from '@/lib/auth/guards';
import { requireContext } from '@/lib/programs/context';
import { isMatchingPublished } from '@/lib/matching/visibility-shared';
import { DesiredUploadButton } from '@/components/nextlab/desired-upload';
import { isRosterActive, listProgramMembers, loadDeactivationInfo, loadForceEndBlocks } from '@/lib/data/members';
import { listRosterColumns } from '@/lib/data/roster-columns';
import { listCases } from '@/lib/data/cases';
import { createAdminClient } from '@/lib/supabase/admin';
import { listSupportTypes } from '@/lib/programs/data';
import { listMentorDocStatus } from '@/lib/mentor-docs/data';
import { denyUnless } from '@/lib/auth/capabilities';
import { CASE_STATUSES, CASE_STATUS_META } from '@/types/case-status';
import { normalizeMentoringOutcome, type MentoringCaseItem } from '@/lib/workflow/mentoring-outcome';
import type { CaseListItem } from '@/lib/data/cases';
import { SubTabs } from '@/components/common/sub-tabs';
import { RankUploadButton } from '@/components/nextlab/rank-upload';
import { RosterValuesUploadButton } from '@/components/nextlab/roster-bulk-actions';
import { fetchAllIn } from '@/lib/supabase/paginate';
import type { MentorGroupInfo, Withholding } from '@/components/nextlab/mentor-group-controls';
import { InactiveMembersList, MembersManager, type InactiveMemberItem, type MenteeProgressItem } from '@/components/nextlab/members-manager';
import { MentorDocReceiptsPanel } from '@/components/nextlab/mentor-doc-receipts-panel';
import { RegisterPanel } from '@/components/nextlab/register-panel';
import { REG_ROLES, type RegKey } from '@/lib/roster/register-roles';
import { ExcelButton } from '@/components/common/excel-button';
import { MenteeMatchList, MentorMatchList } from '@/components/nextlab/matching-lists';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';
// 엑셀 일괄 등록(서버 액션이 이 라우트로 POST 된다) — 계정 발급이 행당 수백 ms 라 대량 업로드는 기본 제한을 넘긴다
export const maxDuration = 60;

const TABS = [
  { key: 'mentee', label: '멘티 명단', icon: Users },
  { key: 'mentor', label: '멘토 명단', icon: GraduationCap },
  { key: 'mentee-match', label: '멘티 매칭 리스트', icon: Link2 },
  { key: 'mentor-match', label: '멘토 매칭 리스트', icon: Network },
  { key: 'institution', label: '발주처', icon: Building2 },
  { key: 'nextlab', label: '운영사', icon: Briefcase },
  { key: 'inactive', label: '비활성화', icon: UserX },
  { key: 'register', label: '회원 등록', icon: UserPlus },
] as const;
type TabKey = (typeof TABS)[number]['key'];


/** 활성/비활성의 의미와 전환 방법 안내 (명단 미니탭 상단) */
function ActiveHelp() {
  return (
    <div className="rounded-lg border border-sky-300 bg-sky-50/60 px-4 py-3 text-xs leading-relaxed text-sky-950 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100">
      <b>활성 / 비활성이란?</b> 이 명단에는 <b>활성</b> 회원만 보입니다. <b>[이 행사에서 비활성화]</b>(멘티 포기·중도 이탈 등 — 이 행사 화면·배정·문자·조사 대상에서 빠짐, 다른 행사 로그인은 유지)나
      <b> [계정 잠금]</b>(모든 행사 로그인 차단)을 하면 그 회원은 <b>[비활성화] 탭</b>으로 옮겨지고, 명단·이력 데이터는 그대로 남습니다.
      전환 방법: 각 회원 행의 <b>[정보 수정]</b> 을 열고 버튼을 누르세요. 되돌리기는 <b>[비활성화] 탭</b>에서 합니다.
    </div>
  );
}

/** (2026-11-03) 멘티별 케이스 → 멘토링 포기·종료 구분 편집 항목 */
function mentoringCasesByMentee(cases: CaseListItem[]): Map<string, MentoringCaseItem[]> {
  const out = new Map<string, MentoringCaseItem[]>();
  for (const c of cases) {
    if (!c.mentee_id) continue;
    const arr = out.get(c.mentee_id) ?? [];
    arr.push({ caseId: c.id, groupName: c.supportTypeName, statusLabel: c.status === 'withdrawn' ? '중도 종료' : CASE_STATUS_META[c.status].short, roundsDone: c.roundsDone, progressedRounds: c.roundsProgressed, requiredRounds: c.requiredRounds, outcome: normalizeMentoringOutcome(c.mentoring_outcome) });
    out.set(c.mentee_id, arr);
  }
  return out;
}

/** 회원 명단 — 멘티/멘토/관리자 명단 + 회원 등록 (P20) */
export default async function Page({ searchParams }: { searchParams: { tab?: string; reg?: string } }) {
  const profile = await requireNextlab();
  const ctx = await requireContext(profile);
  // 구 '관리자 명단' 링크는 발주처 탭으로
  const tabParam = searchParams.tab === 'staff' ? 'institution' : searchParams.tab;
  const tab = (TABS.find((t) => t.key === tabParam)?.key ?? 'mentee') as TabKey;
  const reg = (REG_ROLES.find((r) => r.key === searchParams.reg)?.key ?? 'mentee') as RegKey;

  const [members, roster] = await Promise.all([
    listProgramMembers(ctx.programId, ctx.supportTypeId),
    listRosterColumns(ctx.programId),
  ]);
  // (P36-2) 멘토링 1회 이상 진행된 멘티는 비활성화 대신 강제 종료 — 서버 게이트와 같은 로더
  const forceEnd = await loadForceEndBlocks(ctx.programId, members.filter((m) => m.role === 'mentee').map((m) => m.id));
  const allItems = members.map((m) => ({
    id: m.id,
    email: m.email,
    name: m.name,
    phone: m.phone,
    role: m.role,
    primaryRole: m.primaryRole,
    memberActive: m.memberActive,
    position: m.position,
    grade: m.grade,
    duty: m.duty,
    organization: m.organization,
    assignedCount: m.assignedCount,
    guideSentAt: m.guideSentAt,
    note: m.note,
    is_active: m.is_active,
    must_change_password: m.must_change_password,
    forceEnd: forceEnd.get(m.id) ?? null,
  }));
  // 역할별 명단(멘티/멘토/발주처/운영사 탭)은 행사 소속 활성 + 계정 활성 회원만. 나머지는 [비활성화] 탭에만 나온다.
  const memberItems = allItems.filter(isRosterActive);
  const inactiveItems = allItems.filter((m) => !isRosterActive(m));

  // 탭별 인원 수 (행사 안 역할 기준, 활성만) — 등록·비활성화 직후 revalidate 로 즉시 갱신된다
  const countOf = (role: string) => memberItems.filter((m) => m.role === role).length;
  const tabCounts: Partial<Record<TabKey, number>> = {
    mentee: countOf('mentee'),
    mentor: countOf('mentor'),
    institution: countOf('institution'),
    nextlab: countOf('nextlab'),
    inactive: inactiveItems.length,
  };

  let body: React.ReactNode = null;

  if (tab === 'mentee') {
    const cases = await listCases({ programId: ctx.programId, supportTypeId: ctx.supportTypeId ?? undefined, admin: true });
    const admin = createAdminClient();
    // (P31) 케이스 id in() 200개 청크 — 멘티 400명 규모에서 URL 길이·1,000행 캡에 잘리지 않게
    const caseIds = cases.map((c) => c.id);
    const [responses, ranks] = await Promise.all([
      fetchAllIn<{ case_id: string }>(caseIds, (chunk, from, to) => admin.from('survey_responses').select('case_id').in('case_id', chunk).range(from, to)),
      fetchAllIn<{ case_id: string; rank: number | null }>(caseIds, (chunk, from, to) => admin.from('mentee_profiles').select('case_id, rank').in('case_id', chunk).range(from, to)),
    ]);
    const responded = new Set(responses.map((r) => r.case_id));
    const rankByCase = new Map(ranks.map((r) => [r.case_id, r.rank]));
    const rankByMentee = new Map<string, number>();
    const progress: Record<string, MenteeProgressItem[]> = {};
    // (2026-11-25) 라운드 연장(예: 1기 3라운드) 선정 표시
    const extByCase = await loadCaseExtensions(cases.filter((c) => c.extension_selected_at).map((c) => c.id));
    for (const c of cases) {
      if (!c.mentee_id) continue;
      const rk = rankByCase.get(c.id);
      if (typeof rk === 'number') rankByMentee.set(c.mentee_id, Math.min(rk, rankByMentee.get(c.mentee_id) ?? Infinity));
      (progress[c.mentee_id] ??= []).push({
        caseId: c.id,
        groupName: c.supportTypeName,
        statusLabel: CASE_STATUS_META[c.status].short,
        withdrawn: c.status === 'withdrawn',
        roundsDone: c.roundsDone,
        requiredRounds: c.requiredRounds,
        mentorId: c.mentorId,
        mentorName: c.mentorName,
        mentorActiveCount: c.mentorActiveCount,
        pastMentorLabel: !c.mentorName && c.pastMentorName ? pastMentorLabel(c.pastMentorName, c.pastMentorEndKind) : null,
        surveyStatus: responded.has(c.id) ? 'done' : c.survey_opened_at ? 'open' : 'none',
        statusIndex: CASE_STATUSES.indexOf(c.status),
        outcome: normalizeMentoringOutcome(c.mentoring_outcome),
        progressedRounds: c.roundsProgressed,
        surveyEnabled: c.surveyEnabled,
        extensionLabel: extByCase.get(c.id)?.selected ? extByCase.get(c.id)!.label : null,
        extensionEnded: !!extByCase.get(c.id)?.ended,
      });
    }
    const outcomeCases = mentoringCasesByMentee(cases);
    const menteeItems = memberItems.map((m) => ({ ...m, rank: rankByMentee.get(m.id) ?? null, mentoringCases: m.role === 'mentee' ? (outcomeCases.get(m.id) ?? []) : undefined }));
    body = (
      <>
        <ActiveHelp />
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-300 bg-sky-100 px-4 py-2.5 text-sm dark:border-sky-800 dark:bg-sky-950/40">
          <span className="font-semibold text-sky-950 dark:text-sky-100">멘티 {countOf('mentee')}명 · 순위는 [멘티 순위 업로드]로 갱신 (멘티명·순위 엑셀)</span>
          <div className="flex flex-wrap items-center gap-2">
            <RankUploadButton />
            <RosterValuesUploadButton target="mentee" />
            <ExcelButton href="/api/nextlab/roster-export?tab=mentee&dedupe=1" label="재업로드용 엑셀 (1인 1행)" title="일괄 등록 템플릿과 같은 헤더 — [기존 정보 갱신] 모드로 다시 올릴 수 있습니다" />
            <ExcelButton href="/api/nextlab/mentoring-export?kind=mentee" label="멘티별 멘토링 현황" title="현재 범위의 멘티마다 배정 멘토 · 온/오프라인 회차와 시간 · 아이템 · 운영사" />
          </div>
        </div>
        <MembersManager members={menteeItems} rosterColumns={roster.columns.map((c) => ({ id: c.id, target: c.target, name: c.name }))} rosterValues={roster.values} mode="mentee" progress={progress} />
      </>
    );
  }

  if (tab === 'mentor') {
    // (P32) 서류 수령 현황 — 현재 범위(행사 전체 | 그룹)에 적용된 체크리스트가 사용 중일 때만 카드가 보인다
    const [groups, docStatus] = await Promise.all([listSupportTypes(ctx.programId), listMentorDocStatus(ctx.programId, ctx.supportTypeId ?? null)]);
    const groupList = groups.map((g) => ({ id: g.id, name: g.name }));
    // 그룹 지정·원천징수 override 는 범위(그룹)와 무관하게 행사 전체 그룹 기준으로 보여준다 —
    // listProgramMentors 는 범위 그룹만 남기므로 명부 행을 직접 조회 (P28)
    const mentorIds = memberItems.filter((m) => m.role === 'mentor').map((m) => m.id);
    const groupIds = groupList.map((g) => g.id);
    const rosterRows = groupIds.length
      ? await fetchAllIn<{ user_id: string; support_type_id: string; is_active: boolean; withholding_method: string | null }>(mentorIds, (chunk, from, to) =>
          createAdminClient().from('support_type_members').select('user_id, support_type_id, is_active, withholding_method').eq('member_role', 'mentor').in('user_id', chunk).in('support_type_id', groupIds).range(from, to),
        )
      : [];
    const mentorItems = memberItems.map((m) => {
      const mine = rosterRows.filter((r) => r.user_id === m.id);
      const mentorGroups: MentorGroupInfo[] = groupList.map((g) => {
        const row = mine.find((r) => r.support_type_id === g.id);
        return { id: g.id, name: g.name, designated: row?.is_active ?? false, withholding: row ? ((row.withholding_method ?? '') as Withholding) : null };
      });
      return { ...m, mentorGroups };
    });
    body = (
      <>
        <ActiveHelp />
        {docStatus.anyEnabled && (
          <MentorDocReceiptsPanel
            sections={docStatus.sections}
            mixed={docStatus.mixed}
            canEdit={denyUnless(ctx, 'mentors.docs') === null}
            exportHref="/api/nextlab/mentor-docs-export"
          />
        )}
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">멘토 계정 관리</h2>
            <p className="text-xs text-muted-foreground">정보 수정(그룹 지정·원천징수 포함) · 역할 변경 · 활성/비활성 · 로그인 안내 문자 · 화면 보기(대행). 진행현황·지급서류·운영사 평가는 [멘토 매칭 리스트]와 리포트에서 관리합니다.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RosterValuesUploadButton target="mentor" />
            <ExcelButton href="/api/nextlab/rounds-export" label="회차 엑셀" title="현재 범위의 멘토별 회차(일자·시간·방법·참가자·보고서·단가·정산 상태)" />
            <Button asChild variant="outline" size="sm" className="gap-1">
              <a href="/api/staff/mentor-docs-zip" title="멘토별 폴더로 정리된 ZIP — 멘토가 올린 지급서류(이력서·통장·신분증) 파일">
                <Download className="h-4 w-4" /> 멘토 서류 일괄 다운로드 (ZIP)
              </a>
            </Button>
          </div>
        </div>
        <MembersManager members={mentorItems} rosterColumns={roster.columns.map((c) => ({ id: c.id, target: c.target, name: c.name }))} rosterValues={roster.values} mode="mentor" />
      </>
    );
  }

  if (tab === 'institution' || tab === 'nextlab') {
    const roleLabel = tab === 'institution' ? '발주처' : '운영사';
    body = (
      <>
        <ActiveHelp />
        <p className="text-sm text-muted-foreground">
          {roleLabel} 담당자를 관리합니다. {tab === 'nextlab' ? '등급(PL/PM/부PM/옵저버)·직위·담당역할은 [정보 수정]에서 바꿉니다.' : '직위·담당역할은 [정보 수정]에서 바꿉니다.'}
        </p>
        <MembersManager members={memberItems.filter((m) => m.role === tab)} rosterColumns={[]} rosterValues={{}} mode="staff" />
      </>
    );
  }

  if (tab === 'inactive') {
    const inactiveMenteeIds = new Set(inactiveItems.filter((m) => m.role === 'mentee').map((m) => m.id));
    const [info, scopeCases] = await Promise.all([
      loadDeactivationInfo(ctx.programId, inactiveItems.map((m) => m.id)),
      inactiveMenteeIds.size ? listCases({ programId: ctx.programId, supportTypeId: ctx.supportTypeId ?? undefined, admin: true }) : Promise.resolve([] as CaseListItem[]),
    ]);
    const outcomeCases = mentoringCasesByMentee(scopeCases.filter((c) => c.mentee_id && inactiveMenteeIds.has(c.mentee_id)));
    const items: InactiveMemberItem[] = inactiveItems.map((m) => ({
      ...m,
      mentoringCases: m.role === 'mentee' ? (outcomeCases.get(m.id) ?? []) : undefined,
      memberDeactivatedAt: info[m.id]?.memberAt ?? null,
      removedFromProgram: info[m.id]?.removed ?? false,
      accountLockedAt: info[m.id]?.accountAt ?? null,
    }));
    body = (
      <>
        <div className="rounded-lg border border-amber-300 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          <b>비활성화된 회원</b> — 역할별 명단·인원 수·문자 대상에서 빠진 회원입니다. <b>이 행사 비활성화</b> = 이 행사에서만 제외(다른 행사 로그인 가능), <b>계정 잠금</b> = 모든 행사 로그인 차단. 둘 다 해당하면 둘 다 표시됩니다.
          되돌리면 원래 역할의 명단 탭으로 돌아갑니다. 데이터(케이스·회차·이력)는 그대로 남아 있습니다.
        </div>
        <InactiveMembersList members={items} />
      </>
    );
  }

  if (tab === 'mentor-match' || tab === 'mentee-match') {
    const { loadMatchingLists } = await import('@/lib/data/matching-lists');
    const [lists, groups] = await Promise.all([loadMatchingLists(ctx.programId, ctx.supportTypeId ?? null, { excludeInactiveMentees: true }), listSupportTypes(ctx.programId)]);
    const groupList = groups.map((g) => ({ id: g.id, name: g.name }));
    // 매칭정보 감추기 라운드 안내 (P54) — 현재 범위(그룹이면 그 그룹, 전체면 감추기 그룹 전부)
    const hiddenGroups = groups.filter((g) => !isMatchingPublished(g) && (!ctx.supportTypeId || g.id === ctx.supportTypeId));
    body = (
      <>
        {hiddenGroups.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
            <span>
              🔒 <b>{hiddenGroups.map((g) => g.name).join(', ')}</b> — 매칭정보 <b>감추기 중</b>입니다. 여기서 배정해도 멘토·멘티 화면에는 공개 전까지 보이지 않습니다.
            </span>
            <Link href="/nextlab/settings?tab=publish" className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600">매칭 공개 설정 →</Link>
          </div>
        )}
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {tab === 'mentee-match'
            ? '멘티를 등록하면 희망 멘토가 비어 있을 때 자동 확정되고, 아니면 희망분야 순으로 후보 3명이 추천됩니다. 이 범위의 멘티가 전원 배정되면 매칭된 멘토에게 로그인 안내 문자가 자동으로 1회 발송됩니다(발송 여부는 멘토 명단의 "안내 발송" 표시). 매칭정보 감추기 라운드는 공개할 때 발송 여부를 고릅니다.'
            : '멘토별 담당 멘티·매칭일·멘토 확인(로그인 후 대시보드 열람)·진행현황·지급서류를 한눈에 봅니다. 미배정 멘토는 배정 대기 상태입니다.'}
        </p>
        {tab === 'mentor-match' ? (
          <>
            <div className="flex justify-end"><DesiredUploadButton groups={groupList} defaultGroupId={ctx.supportTypeId ?? null} /></div>
            <MentorMatchList rows={lists.mentorRows} groups={groupList} currentGroupId={ctx.supportTypeId ?? null} />
          </>
        ) : (
          <MenteeMatchList rows={lists.menteeRows} mentors={lists.mentorRows} toolbarExtra={<><RankUploadButton /><DesiredUploadButton groups={groupList} defaultGroupId={ctx.supportTypeId ?? null} /></>} />
        )}
      </>
    );
  }

  if (tab === 'register') {
    const groups = await listSupportTypes(ctx.programId);
    const groupOpts = groups.filter((g) => g.status === 'active').map((g) => ({ id: g.id, code: g.code, name: g.name }));
    body = (
      <RegisterPanel
        groups={groupOpts}
        counts={{ mentee: countOf('mentee'), mentor: countOf('mentor'), nextlab: countOf('nextlab'), institution: countOf('institution') }}
        initialReg={reg}
        defaultGroupId={ctx.supportTypeId ?? null}
      />
    );
  }

  return (
    <main className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">회원 명단</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <b>{ctx.program.name}</b>{ctx.group ? ` · ${ctx.group.name}` : ''} — 역할은 이 행사 안에서의 역할입니다. 회원 정보를 수정하면 명단·진행현황·문서에 즉시 반영됩니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab !== 'register' && (
            <Link href="/nextlab/roster?tab=register" className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">
              + 회원 등록
            </Link>
          )}
          {(tab === 'mentee' || tab === 'mentor' || tab === 'institution' || tab === 'nextlab') && (
            <ExcelButton href={`/api/nextlab/roster-export?tab=${tab}`} label="엑셀 다운로드" />
          )}
        </div>
      </div>
      <SubTabs ariaLabel="회원 명단 탭" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, icon: t.icon, href: `/nextlab/roster?tab=${t.key}`, count: tabCounts[t.key] }))} />
      {body}
    </main>
  );
}
