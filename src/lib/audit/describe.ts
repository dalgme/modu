/**
 * 감사로그 액션 코드 → 사람이 읽는 설명 (클라이언트·서버 공용, 순수 함수).
 * 기본 표에는 이 설명을 보여주고, 원본(액션 코드·대상·메타데이터)은 "소스" 팝업에서 본다.
 */
export interface AuditLike {
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata: unknown;
  actorName: string | null;
  programName?: string | null;
  onBehalfOfName?: string | null;
  /** 대상 이름 (users → 회원명, cases → 멘티/닉네임) */
  targetName?: string | null;
}

/** metadata 에서 이름 비슷한 값을 찾는다 (대상 표시 폴백) — name / target_name / owner_name / title / email */
export function auditTargetLabel(l: AuditLike): string | null {
  if (l.targetName) return l.targetName;
  const m = meta(l.metadata);
  for (const k of ['target_name', 'name', 'owner_name', 'title', 'email', 'program']) {
    const v = str(m[k]);
    if (v) return v;
  }
  return null;
}

export interface AuditDescription {
  /** 한 줄 설명 (주어 = 수행자) */
  text: string;
  /** 분류 라벨 (배지) */
  category: string;
}

const ROLE: Record<string, string> = { institution: '발주처', nextlab: '운영사', mentor: '멘토', mentee: '멘티' };
const GRADE: Record<string, string> = { pl: '메인 담당(PL)', pm: 'PM', deputy_pm: '부PM', observer: '옵저버' };
const SETTING_KEY: Record<string, string> = {
  program: '행사 기본 정보',
  support_type: '사업그룹',
  support_type_document: '그룹 필수서류',
  consulting_rate: '컨설팅 단가',
  operating_limit: '운영 한도',
  withholding: '원천징수 방식',
  closure_policy: '종결 게이트 정책',
  round_report_policy: '보고서 서명 정책',
  report_template: '보고서 양식',
  survey_template: '만족도 양식',
  tag: '키워드 사전',
  staff_permissions: '담당 등급별 권한',
};

function meta(m: unknown): Record<string, unknown> {
  return m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const won = (n: number | null) => (n === null ? '' : `${n.toLocaleString('ko-KR')}원`);

/** 액션 코드 사전 — 접두(prefix) 순으로 매칭한다. 새 액션을 추가하면 여기에 한 줄 보탠다. */
const RULES: { test: (a: string) => boolean; category: string; text: (a: string, m: Record<string, unknown>, l: AuditLike) => string }[] = [
  { test: (a) => a === 'account.bootstrap', category: '계정', text: (_a, m) => `플랫폼 통합관리자 계정을 최초 생성했습니다 (${str(m.email) ?? ''})` },
  { test: (a) => a === 'account.create', category: '계정', text: (_a, m) => `${ROLE[str(m.role) ?? ''] ?? '회원'} 계정을 발급했습니다 (${str(m.email) ?? ''})` },
  { test: (a) => a === 'mentee.invite', category: '계정', text: (_a, m) => `멘티 계정을 발급하고 케이스에 연결했습니다 (${str(m.email) ?? ''})` },
  { test: (a) => a === 'account.delete', category: '계정', text: (_a, m) => `회원 계정을 삭제했습니다 (${str(m.email) ?? str(m.name) ?? ''})` },
  { test: (a) => a === 'account.activate', category: '계정', text: () => '회원 계정을 활성화했습니다' },
  { test: (a) => a === 'account.deactivate', category: '계정', text: () => '회원 계정을 비활성화했습니다 (로그인 차단)' },
  { test: (a) => a === 'account.reset_password', category: '계정', text: () => '회원의 임시 비밀번호를 재발급했습니다' },
  { test: (a) => a === 'account.password_reset_sms', category: '계정', text: () => '회원이 휴대폰 문자 인증으로 비밀번호를 재설정했습니다' },
  { test: (a) => a === 'platform.account.reset_password', category: '플랫폼', text: () => '플랫폼 콘솔에서 임시 비밀번호를 재발급했습니다' },
  { test: (a) => a === 'platform.account.activate', category: '플랫폼', text: () => '플랫폼 콘솔에서 계정을 활성화했습니다' },
  { test: (a) => a === 'platform.account.deactivate', category: '플랫폼', text: () => '플랫폼 콘솔에서 계정을 비활성화했습니다' },
  { test: (a) => a === 'platform.membership.add', category: '플랫폼', text: (_a, m) => `계정을 행사 '${str(m.program) ?? ''}'에 ${ROLE[str(m.role) ?? ''] ?? ''} 역할로 소속시켰습니다` },
  { test: (a) => a === 'platform.membership.remove', category: '플랫폼', text: (_a, m) => `계정의 행사 '${str(m.program) ?? ''}' 소속을 해제했습니다` },
  { test: (a) => a === 'platform.admin_granted', category: '플랫폼', text: () => '플랫폼 부관리자를 지정했습니다' },
  { test: (a) => a === 'platform.admin_revoked', category: '플랫폼', text: () => '플랫폼 부관리자 권한을 해제했습니다' },
  { test: (a) => a === 'platform.admin_created', category: '플랫폼', text: (_a, m) => `새 플랫폼 부관리자 계정을 발급했습니다 (${str(m.email) ?? ''})` },
  { test: (a) => a === 'program.create', category: '행사', text: (_a, m) => `행사 '${str(m.name) ?? ''}'를 개설했습니다${m.clone_from ? ' (기존 행사 설정 복제)' : ''}${m.first_account ? ' · 첫 운영사 계정 발급' : ''}` },
  { test: (a) => a === 'program.update', category: '행사', text: () => '행사 개설정보(행사명·기관명·기간·기본 회차 등)를 수정했습니다' },
  { test: (a) => a === 'program.status', category: '행사', text: (_a, m) => (str(m.status) === 'ended' ? '행사를 종료 상태로 바꿨습니다' : '행사를 다시 진행 중으로 바꿨습니다') },
  { test: (a) => a === 'program.staff_added', category: '행사', text: (_a, m) => `행사에 ${ROLE[str(m.role) ?? ''] ?? '스태프'} 담당자를 추가했습니다${m.created ? ' (새 계정 발급)' : ''}` },
  { test: (a) => a === 'membership.add', category: '회원', text: (_a, m) => `기존 계정을 이 행사에 ${ROLE[str(m.role) ?? ''] ?? ''} 역할로 추가했습니다` },
  { test: (a) => a === 'membership.update', category: '회원', text: (_a, m) => `이 행사 소속을 ${ROLE[str(m.role) ?? ''] ?? ''} 역할로 다시 활성화했습니다` },
  { test: (a) => a === 'membership.role', category: '회원', text: (_a, m) => `이 행사에서의 역할을 ${ROLE[str(m.previous_role) ?? ''] ?? '?'} → ${ROLE[str(m.role) ?? ''] ?? '?'} 로 바꿨습니다${str(m.grade) ? ` (등급 ${GRADE[str(m.grade) ?? ''] ?? str(m.grade)})` : ''}` },
  { test: (a) => a === 'membership.grade', category: '회원', text: (_a, m) => `운영사 담당 등급을 ${str(m.previous_grade) ? `${GRADE[str(m.previous_grade) ?? ''] ?? '?'} → ` : ''}${GRADE[str(m.grade) ?? ''] ?? '메인 담당(PL)'} 로 지정했습니다${str(m.duty) ? ` · 담당: ${str(m.duty)}` : ''}` },
  { test: (a) => a === 'membership.profile', category: '회원', text: (_a, m) => `회원 정보를 수정했습니다${str(m.name) ? ` (${str(m.name)})` : ''}${str(m.position) ? ` · 직위 ${str(m.position)}` : ''}` },
  { test: (a) => a === 'roster.column_add', category: '회원', text: (_a, m) => `${str(m.target) === 'mentor' ? '멘토' : '멘티'} 리스트에 임의 컬럼 '${str(m.name) ?? ''}' 을 추가했습니다` },
  { test: (a) => a === 'roster.column_delete', category: '회원', text: (_a, m) => `${str(m.target) === 'mentor' ? '멘토' : '멘티'} 리스트의 임의 컬럼 '${str(m.name) ?? ''}' 을 삭제했습니다` },
  { test: (a) => a === 'sms.login_guide', category: '문자', text: () => '로그인 안내 문자를 발송했습니다' },
  { test: (a) => a === 'mentor_docs.checklist_saved', category: '설정', text: (_a, m) => m.cleared === true ? '멘토 서류 수령 목록의 그룹 별도 설정을 해제했습니다 (행사 공통 따름)' : `멘토 서류 수령 목록을 저장했습니다${m.enabled === true ? ' · 사용' : m.enabled === false ? ' · 미사용' : ''}${typeof m.count === 'number' ? ` · 서류 ${m.count}종` : ''}${str(m.support_type_id) ? ' (그룹 전용)' : ' (행사 공통)'}` },
  { test: (a) => a === 'program.feature', category: '플랫폼', text: (_a, m) => `행사 기능(${str(m.key) ?? ''})을 ${m.enabled === true ? '활성화' : '비활성화'}했습니다` },
  { test: (a) => a === 'account.self_register', category: '회원', text: (_a, m) => `확인코드로 운영사 총괄담당자(PL) 계정을 직접 등록했습니다${str(m.email) ? ` (${str(m.email)})` : ''}` },
  { test: (a) => a === 'mentor_docs.receipt', category: '멘토', text: (_a, m) => `멘토 서류 ${Array.isArray(m.item_keys) ? `${m.item_keys.length}종` : ''} 수령 여부를 ${m.received === true ? '수령' : '미수령'}으로 기록했습니다` },
  { test: (a) => a === 'round.report', category: '회차', text: (_a, m) => `${num(m.round_no) ?? ''}회차 보고서(2단계)를 등록했습니다${str(m.report_kind) === 'file' ? ' (파일 업로드)' : ' (웹 작성)'}` },
  { test: (a) => a === 'case.team_info', category: '케이스', text: (_a, m) => `아이템 정보를 저장했습니다${str(m.item) ? ` (${str(m.item)})` : ''}` },
  { test: (a) => a === 'case.team_member_add', category: '케이스', text: (_a, m) => `팀원 '${str(m.name) ?? ''}' 을 추가했습니다` },
  { test: (a) => a === 'case.team_member_update', category: '케이스', text: (_a, m) => `팀원 '${str(m.name) ?? ''}' 정보를 수정했습니다` },
  { test: (a) => a === 'case.team_member_delete', category: '케이스', text: (_a, m) => `팀원 '${str(m.name) ?? ''}' 을 삭제했습니다` },
  { test: (a) => a === 'membership.remove', category: '회원', text: () => '이 행사 소속을 해제했습니다 (계정·다른 행사 활동 유지)' },
  { test: (a) => a === 'mentor.desired_upload', category: '매칭', text: (_a, m) => `'${str(m.group_name) ?? '사업그룹'}' 멘토 희망 멘티 수를 엑셀로 올렸습니다${num(m.updated) != null ? ` (반영 ${num(m.updated)}명` : ''}${num(m.cleared) ? ` · 해제 ${num(m.cleared)}명` : ''}${num(m.updated) != null ? ')' : ''}` },
  { test: (a) => a === 'group.matching_publish', category: '설정', text: (_a, m) => `'${str(m.group_name) ?? '사업그룹'}' 매칭정보를 공개했습니다${num(m.mentors_notified) ? ` (멘토 ${num(m.mentors_notified)}명 안내 문자)` : ''}${num(m.mentees_notified) ? ` (멘티 ${num(m.mentees_notified)}명 알림)` : ''}` },
  { test: (a) => a === 'group.matching_hide', category: '설정', text: (_a, m) => `'${str(m.group_name) ?? '사업그룹'}' 매칭정보를 다시 감췄습니다` },
  { test: (a) => a === 'case.progress_reset', category: '케이스', text: () => '진행 내용을 초기화했습니다 (테스트 회차·보고서·관찰의견서·검수 기록 정리, 멘토 배정·사업계획서 유지) — 이전 진행 기록은 감사 로그에만 남습니다' },
  { test: (a) => a === 'mentee.round_add', category: '케이스', text: (_a, m) => `멘티를 라운드에 추가했습니다${str(m.group_name) ? ` (${str(m.group_name)})` : ''}` },
  { test: (a) => a === 'mentee.round_remove', category: '케이스', text: (_a, m) => `멘티를 라운드에서 뺐습니다 — 진행 기록 없는 케이스 삭제${str(m.group_name) ? ` (${str(m.group_name)})` : ''}` },
  { test: (a) => a === 'case.create', category: '케이스', text: (_a, m) => `멘티(케이스)를 등록했습니다${m.predecessor_case_id ? ' (이전 단계에서 승계)' : ''}` },
  { test: (a) => a === 'case.delete', category: '케이스', text: (_a, m) => `케이스 '${str(m.owner_name) ?? ''}/${str(m.business_name) ?? ''}' 를 완전 삭제했습니다 (회차 ${num(m.rounds) ?? 0} · 정산 ${num(m.settlements) ?? 0} · 파일 ${num(m.files) ?? 0})` },
  { test: (a) => a === 'case.mentee_linked_existing', category: '케이스', text: (_a, m) => `이메일·휴대폰이 일치하는 기존 계정을 멘티로 연결했습니다 (${str(m.matched_by) === 'email' ? '이메일' : '휴대폰'} 일치)` },
  { test: (a) => a === 'case.succession', category: '케이스', text: () => '다음 단계 사업그룹으로 케이스를 승계 개설했습니다' },
  { test: (a) => a === 'case.assign_mentor', category: '배정', text: () => '멘토를 배정했습니다' },
  { test: (a) => a === 'case.reassign_mentor', category: '배정', text: (_a, m) => `멘토를 교체했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}` },
  { test: (a) => a === 'case.recall_mentor', category: '배정', text: () => '멘토 배정을 회수했습니다' },
  { test: (a) => a === 'match.recommend', category: '매칭', text: (_a, m) => `AI 멘토 매칭 추천을 생성했습니다${m.used_model ? ' (모델 근거 포함)' : ' (객관 점수만)'}` },
  { test: (a) => a === 'match.adoption', category: '매칭', text: (_a, m) => (num(m.recommended_rank) ? `추천 ${num(m.recommended_rank)}순위 멘토를 채택해 배정했습니다` : '추천과 무관하게 멘토를 배정했습니다') },
  { test: (a) => a === 'round.create', category: '회차', text: (_a, m) => `컨설팅 회차(1단계 계획/실행)를 등록했습니다${num(m.round_no) ? ` (${num(m.round_no)}회차)` : ''}${str(m.mode) ? ` · ${str(m.mode) === 'online' ? '온라인' : '오프라인'}` : ''}${m.group === true ? ' · 그룹멘토링' : ''}${m.planned === true ? ' · 사전 계획' : ''}` },
  { test: (a) => a === 'group_mentoring.create', category: '회차', text: (_a, m) => `그룹멘토링 일정을 등록했습니다${num(m.mentees) ? ` (멘티 ${num(m.mentees)}명 · 각 1회차)` : ''}${num(m.fee) ? ` · 수당 1회분 ${num(m.fee)!.toLocaleString('ko-KR')}원` : ''}` },
  { test: (a) => a === 'group_mentoring.update', category: '회차', text: () => '그룹멘토링 일정을 수정했습니다 (참여 멘티 전원)' },
  { test: (a) => a === 'group_mentoring.delete', category: '회차', text: () => '그룹멘토링을 삭제했습니다 (참여 멘티 회차 포함)' },
  { test: (a) => a === 'round.update', category: '회차', text: (_a, m) => `컨설팅 회차 내용을 수정했습니다${num(m.photos_added) ? ` (사진 ${num(m.photos_added)}장 추가)` : ''}` },
  { test: (a) => a === 'round.delete', category: '회차', text: (_a, m) => `컨설팅 회차를 삭제했습니다${num(m.round_no) ? ` (${num(m.round_no)}회차)` : ''}` },
  // (P31) 계획 회차 일정 수정·삭제·정리, 운영사 정정, 메시지, 현장 서명
  { test: (a) => a === 'round.plan_update', category: '회차', text: (_a, m) => `${num(m.round_no) ?? ''}회차(계획) 일정을 수정했습니다${str(m.day) ? ` → ${str(m.day)}` : ''}${str(m.mode) ? ` · ${str(m.mode) === 'online' ? '온라인' : '오프라인'}` : ''}` },
  { test: (a) => a === 'round.plan_delete', category: '회차', text: (_a, m) => `${num(m.round_no) ?? ''}회차(계획)를 삭제했습니다${num(m.renumbered) ? ` (뒤 ${num(m.renumbered)}회차 번호 당김)` : ''}` },
  { test: (a) => a === 'round.plan_dropped', category: '회차', text: (_a, m) => `배정이 끝난 멘토의 계획 회차 ${num(m.dropped) ?? 0}건을 정리했습니다` },
  { test: (a) => a === 'round.amount_recalculated', category: '회차', text: (_a, m) => `${num(m.round_no) ?? ''}회차 금액을 시간당 단가 × 운영시간으로 다시 계산했습니다${num(m.amount) != null ? ` (${Number(m.amount).toLocaleString('ko-KR')}원)` : ''}` },
  { test: (a) => a === 'round.corrected', category: '회차', text: (_a, m) => `운영사가 ${num(m.round_no) ?? ''}회차 일시·방법·장소를 정정했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}${m.signature_kept ? ' (멘티 서명 유지)' : ''}` },
  { test: (a) => a === 'message.send', category: '메시지', text: (_a, m) => `${ROLE[str(m.sender_role) ?? ''] ?? ''} 명의로 1:1 메시지를 보냈습니다` },
  { test: (a) => a === 'signature.collect', category: '회차', text: () => '멘티 확인 서명을 현장에서 수집했습니다' },
  { test: (a) => a === 'round.mentee_signed', category: '회차', text: (_a, m) => (m.collected_by_operator ? '운영사 담당자가 멘토 대행 중 멘티 확인 서명을 현장 수집했습니다' : m.collected_on_device ? '멘토 단말에서 멘티 확인 서명을 현장 수집했습니다' : '멘티가 회차 보고서를 확인 서명했습니다') },
  { test: (a) => a === 'round.report_render_failed', category: '회차', text: () => '회차 보고서 PDF 생성에 실패했습니다 (회차 저장은 유지)' },
  { test: (a) => a === 'round.extension_requested', category: '요청', text: (_a, m) => `추가 회차 ${num(m.extra_rounds) ?? 1}회를 요청했습니다` },
  { test: (a) => a.startsWith('round.extension_'), category: '요청', text: (a) => (a.endsWith('approved') ? '추가 회차 요청을 승인했습니다' : '추가 회차 요청을 반려했습니다') },
  { test: (a) => a === 'case.closure_requested', category: '종결', text: () => '관찰의견서를 제출하고 종결을 요청했습니다' },
  { test: (a) => a === 'case.review_approve', category: '검수', text: () => '종결 검수를 승인하고 정산을 확정했습니다' },
  { test: (a) => a === 'case.review_revision', category: '검수', text: (_a, m) => `종결 검수에서 보완을 요청했습니다${str(m.comment) ? ` — ${str(m.comment)}` : ''}` },
  { test: (a) => a === 'case.withdrawn', category: '종결', text: (_a, m) => `멘티를 중도 종료 처리했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}` },
  { test: (a) => a === 'mentor.withdrawal_requested', category: '요청', text: () => '멘토가 중도 종료를 요청했습니다' },
  { test: (a) => a === 'mentor.withdrawal_approved', category: '요청', text: () => '멘토 변경(중도 종료) 요청을 승인했습니다 (재배정 대기)' },
  { test: (a) => a === 'mentor.early_closure_approved', category: '요청', text: () => '멘토 중도 종결 요청을 승인했습니다 (검수 대기)' },
  { test: (a) => a === 'mentor.withdrawal_rejected', category: '요청', text: () => '멘토 변경·중도 종결 요청을 반려했습니다' },
  { test: (a) => a === 'mentor.force_ended', category: '배정', text: () => '운영사 결정으로 멘토 배정을 강제 종료했습니다 (사유는 운영사·발주처만 열람)' },
  { test: (a) => a === 'mentor.docs_zip_export', category: '멘토', text: (_a, m) => `멘토 서류를 일괄 다운로드했습니다 (파일 ${num(m.files) ?? 0}건${str(m.role) === 'institution' ? ' · 발주처' : ''})` },
  { test: (a) => a === 'mentor.change_requested', category: '요청', text: () => '멘티가 멘토 변경을 요청했습니다' },
  { test: (a) => a.startsWith('mentor.change_'), category: '요청', text: (a) => (a.endsWith('accepted') ? '멘토 변경 요청을 수락해 교체했습니다' : '멘토 변경 요청을 반려했습니다') },
  { test: (a) => a === 'mentor.payment_doc_check', category: '멘토', text: () => '멘토 지급서류(이력서·통장사본·신분증) 수령 여부를 기록했습니다 (비밀번호 재인증)' },
  { test: (a) => a === 'mentor.group_review', category: '멘토', text: () => '그룹 안에서 멘토 평가·메모를 남겼습니다' },
  { test: (a) => a === 'mentor.signature_saved', category: '멘토', text: () => '멘토가 서명 이미지를 등록했습니다' },
  { test: (a) => a === 'mentor.profile_update', category: '멘토', text: (_a, m) => (m.by_staff ? '운영사가 멘토 프로필(분야·권역 등)을 수정했습니다' : '멘토가 본인 프로필을 수정했습니다') },
  { test: (a) => a.startsWith('settlement.confirmed'), category: '정산', text: (a, m) => (a.endsWith('statement') ? (str(m.status) === 'failed' ? '정산서 PDF 생성에 실패했습니다' : '정산서 PDF를 생성했습니다') : `정산을 확정 저장했습니다${num(m.net) ? ` (실지급 ${won(num(m.net))})` : ''}`) },
  { test: (a) => a === 'settlement.canceled', category: '정산', text: (_a, m) => `확정 정산을 취소했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}` },
  { test: (a) => a === 'batch.created', category: '품의', text: () => '지급 품의 묶음을 만들었습니다' },
  { test: (a) => a === 'batch.submitted', category: '품의', text: () => '지급 품의를 발주처에 제출했습니다' },
  { test: (a) => a === 'batch.unsubmitted', category: '품의', text: () => '지급 품의 제출을 철회했습니다' },
  { test: (a) => a === 'batch.confirmed', category: '품의', text: () => '발주처가 정산을 확인했습니다 (열린 정산이 없는 케이스는 종결)' },
  { test: (a) => a === 'batch.paid', category: '품의', text: () => '지급 완료로 기록했습니다' },
  // P31 정산·품의·리포트 추가 규칙
  { test: (a) => a === 'settlement.partial_confirmed', category: '정산', text: (_a, m) => `부분 정산을 확정 저장했습니다${num(m.net) ? ` (실지급 ${won(num(m.net))})` : ''}` },
  { test: (a) => a === 'settlement.rolled_back', category: '정산', text: (_a, m) => `정산 스냅샷을 자동 취소(롤백)했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}` },
  { test: (a) => a === 'settlement.withholding_recomputed', category: '정산', text: (_a, m) => (str(m.reason) === 'batch_reverted_to_draft' ? '품의가 작성 중으로 돌아가 원천징수를 원복했습니다' : '품의 단위 과세최저한 초과로 원천징수를 다시 계산했습니다') },
  { test: (a) => a === 'batch.item_added', category: '품의', text: (_a, m) => `정산 건을 품의에 편성했습니다${num(m.net) ? ` (실지급 ${won(num(m.net))})` : ''}` },
  { test: (a) => a === 'batch.item_removed', category: '품의', text: (_a, m) => `정산 건을 품의에서 제외했습니다${num(m.net) ? ` (실지급 ${won(num(m.net))})` : ''}` },
  { test: (a) => a === 'batch.returned', category: '품의', text: (_a, m) => `발주처가 지급 품의를 반려했습니다${str(m.reason) ? ` — ${str(m.reason)}` : ''}` },
  { test: (a) => a === 'batch.meta_updated', category: '품의', text: () => '품의 제목·메모를 수정했습니다' },
  { test: (a) => a === 'report.renamed' || a === 'report.hidden' || a === 'report.unhidden', category: '리포트', text: (a) => (a === 'report.renamed' ? '종합결과리포트 제목을 변경했습니다' : a === 'report.hidden' ? '종합결과리포트를 숨겼습니다' : '종합결과리포트를 복원했습니다') },
  { test: (a) => a === 'batch.deleted', category: '품의', text: () => '지급 품의 묶음을 삭제했습니다' },
  { test: (a) => a === 'document.attach', category: '서류', text: (_a, m) => `서류를 첨부했습니다${str(m.doc_key) ? ` (${str(m.doc_key)})` : ''}` },
  { test: (a) => a === 'document.delete', category: '서류', text: () => '서류를 삭제했습니다' },
  { test: (a) => a === 'document.visibility', category: '서류', text: (_a, m) => (m.mentor_visible ? '서류를 멘토에게 공개로 바꿨습니다' : '서류를 멘토 비공개로 바꿨습니다') },
  { test: (a) => a === 'survey.submitted', category: '만족도', text: () => '멘티가 만족도 조사에 응답했습니다' },
  { test: (a) => a === 'survey.campaign_created', category: '조사', text: (_a, m) => `조사를 개설했습니다 — ${str(m.title) ?? ''} (대상 ${num(m.targets) ?? 0}명 스냅샷)` },
  { test: (a) => a === 'survey.campaign_notified', category: '조사', text: (_a, m) => `조사 ${m.only_unresponded ? '미참여자 독려' : '초대'} 문자를 발송했습니다 (발송 ${num(m.sent) ?? 0} · 실패 ${num(m.failed) ?? 0})` },
  { test: (a) => a === 'survey.campaign_closed', category: '조사', text: () => '조사를 종료했습니다' },
  { test: (a) => a === 'survey.campaign_reopened', category: '조사', text: () => '조사를 다시 열었습니다' },
  { test: (a) => a === 'survey.satisfaction_reminded', category: '조사', text: (_a, m) => `만족도 미응답 멘티에게 독려 문자를 발송했습니다 (발송 ${num(m.sent) ?? 0} · 실패 ${num(m.failed) ?? 0})` },
  { test: (a) => a === 'settings.update', category: '설정', text: (_a, m) => `운영 설정을 변경했습니다 — ${SETTING_KEY[str(m.key) ?? ''] ?? str(m.key) ?? ''}` },
  { test: (a) => a.startsWith('sms.api'), category: '문자', text: (a) => (a.includes('test') ? '행사별 문자 API로 테스트 발송을 했습니다' : a.includes('delete') || a.includes('revoke') ? '행사별 문자 API 등록을 해제했습니다' : '행사별 문자 API 자격증명을 등록·갱신했습니다 (비밀번호 재인증)') },
  { test: (a) => a === 'sms.bulk_send', category: '문자', text: (_a, m) => { const n = num(m.total) ?? num(m.count); return `문자를 일괄 발송했습니다${n ? ` (대상 ${n}건${num(m.sent) !== null ? ` · 발송 ${num(m.sent)} · 실패 ${num(m.failed) ?? 0}` : ''})` : ''}${str(m.fatal_error) ? ' — 발송사 오류로 중단' : ''}`; } },
  { test: (a) => a === 'sms.schedule', category: '문자', text: (_a, m) => `문자 예약 발송을 등록했습니다${num(m.total) ? ` (${num(m.total)}명)` : ''}` },
  { test: (a) => a === 'sms.schedule_cancel', category: '문자', text: () => '문자 예약 발송을 취소했습니다' },
  { test: (a) => a === 'sms.mentor_weekly_reminder', category: '문자', text: (_a, m) => `멘토 리마인더 문자를 발송했습니다${Array.isArray(m.groups) && m.groups.length ? ` — ${(m.groups as string[]).join('·')}` : ''} (대상 ${num(m.eligible) ?? 0} · 발송 ${num(m.sent) ?? 0} · 실패 ${num(m.failed) ?? 0}${m.manual ? ' · 수동' : ' · 자동'})` },
  { test: (a) => a === 'sms.mentor_reminder_setting', category: '문자', text: (_a, m) => (m.cleared ? '그룹 리마인더 설정을 해제했습니다(행사 공통 적용)' : `멘토 리마인더 설정을 저장했습니다 (${m.support_type_id ? '그룹' : '행사 공통'} · ${m.enabled ? '자동발송 켜짐' : '꺼짐'})`) },
  // 로그인 보안 (P35-A) — 매 시도는 login_attempts 에만 두고, 감사에는 잠금·2단계 인증 이벤트만 남긴다
  { test: (a) => a === 'auth.login_failed', category: '로그인', text: (_a, m) => `로그인에 실패했습니다${str(m.reason) ? ` (${str(m.reason)})` : ''}` },
  { test: (a) => a === 'auth.lockout', category: '로그인', text: (_a, m) => (str(m.scope) === 'ip' ? `로그인 실패가 반복되어 접속 IP 를 ${num(m.minutes) ?? 15}분간 차단했습니다` : `로그인 실패가 반복되어 계정을 ${num(m.minutes) ?? 15}분간 잠갔습니다`) },
  { test: (a) => a === 'auth.mfa_sent', category: '로그인', text: (_a, m) => `2단계 인증번호를 문자로 보냈습니다${str(m.phone) ? ` (${str(m.phone)})` : ''}` },
  { test: (a) => a === 'auth.mfa_resent', category: '로그인', text: (_a, m) => `2단계 인증번호를 다시 보냈습니다${str(m.phone) ? ` (${str(m.phone)})` : ''}` },
  { test: (a) => a === 'auth.mfa_verified', category: '로그인', text: (_a, m) => `2단계 인증을 통과했습니다${m.remember ? ' (이 기기 30일 기억)' : ''}` },
  { test: (a) => a === 'auth.mfa_failed', category: '로그인', text: (_a, m) => (str(m.reason) === 'exhausted' ? `2단계 인증번호를 ${num(m.max_attempts) ?? 5}회 틀려 로그아웃했습니다` : '2단계 인증에 실패했습니다') },
  { test: (a) => a === 'auth.mfa_skipped_no_sms', category: '로그인', text: () => '문자 발송이 설정되지 않아 2단계 인증을 건너뛰고 로그인했습니다 (플랫폼 잠김 방지 예외)' },
  { test: (a) => a === 'membership.deactivate', category: '회원', text: (_a, m) => `이 행사에서 회원을 비활성화했습니다${m.lock_account ? ' (계정 잠금 포함)' : ''}${m.bulk ? ' · 일괄' : ''}` },
  { test: (a) => a === 'membership.activate', category: '회원', text: (_a, m) => `이 행사에서 회원을 다시 활성화했습니다${m.bulk ? ' · 일괄' : ''}` },
  { test: (a) => a === 'notification.settings', category: '문자', text: (_a, m) => { const ch = Array.isArray(m.changed) ? (m.changed as { key: string; on: boolean }[]) : []; return `자동발송 설정을 변경했습니다${ch.length ? ` — 켬 ${ch.filter((c) => c.on).length} · 끔 ${ch.filter((c) => !c.on).length} (${ch.slice(0, 5).map((c) => c.key).join(', ')}${ch.length > 5 ? ' 외' : ''})` : ''} · 꺼진 항목 ${num(m.off_count) ?? 0}개`; } },
  { test: (a) => a === 'auth.mfa_skipped_no_phone', category: '로그인', text: (_a, m) => `휴대폰 번호가 등록되지 않아 2단계 인증을 건너뛰고 로그인했습니다 — 번호를 등록하세요${str(m.email) ? ` (${str(m.email)})` : ''}` },
  { test: (a) => a === 'auth.mfa_bypassed', category: '로그인', text: (_a, m) => `예외 계정(MFA_BYPASS_EMAILS)이라 2단계 인증 없이 로그인했습니다${str(m.email) ? ` (${str(m.email)})` : ''}` },
  { test: (a) => a === 'auth.trusted_device', category: '로그인', text: (_a, m) => `이 기기를 ${num(m.days) ?? 30}일간 신뢰 기기로 등록했습니다` },
  { test: (a) => a === 'auth.trusted_device_revoked', category: '로그인', text: (_a, m) => `회원의 신뢰 기기를 해제했습니다${num(m.count) !== null ? ` (${num(m.count)}대)` : ''} — 다음 로그인부터 인증번호를 다시 묻습니다` },
  { test: (a) => a === 'impersonation.start', category: '대행', text: (_a, m) => `${str(m.target_name) ?? '회원'} 님 화면 대행을 시작했습니다` },
  { test: (a) => a === 'impersonation.stop', category: '대행', text: () => '화면 대행을 종료했습니다' },
  { test: (a) => a === 'inquiry.create', category: '문의', text: (_a, m) => `문의를 등록했습니다${str(m.subject) ? ` — ${str(m.subject)}` : ''}` },
  { test: (a) => a === 'inquiry.answer', category: '문의', text: (_a, m) => (m.edit ? '멘티 문의 답변을 수정했습니다' : '멘티 문의에 답변했습니다') },
  { test: (a) => a === 'board.delete', category: '게시판', text: (_a, m) => `게시판 글을 삭제했습니다${str(m.title) ? ` — ${str(m.title)}` : ''}${m.by_author ? ' (작성자 본인)' : ''}` },
  { test: (a) => a === 'operator_request.read', category: '요청', text: (_a, m) => `발주처 요청을 확인했습니다${str(m.title) ? ` — ${str(m.title)}` : ''}` },
  { test: (a) => a === 'operator_request.assign', category: '요청', text: (_a, m) => `발주처 요청의 담당을 맡았습니다${m.takeover ? ' (인계)' : ''}${str(m.title) ? ` — ${str(m.title)}` : ''}` },
  { test: (a) => a === 'operator_request.done', category: '요청', text: (_a, m) => `발주처 요청을 처리 완료했습니다${str(m.title) ? ` — ${str(m.title)}` : ''}` },
  { test: (a) => a === 'case.mentoring_outcome', category: '케이스', text: (_a, m) => { const L: Record<string, string> = { gave_up: '멘토링 포기', ended: '멘토링 종료' }; const after = str(m.after); return after ? `${str(m.mentee) ? `${str(m.mentee)} 멘티를 ` : ''}'${L[after] ?? after}'로 표시했습니다` : `${str(m.mentee) ? `${str(m.mentee)} 멘티의 ` : ''}멘토링 포기·종료 구분을 해제했습니다`; } },
  { test: (a) => a === 'account.test_delete', category: '회원', text: (_a, m) => `테스트 계정 ${str(m.label) ?? ''}을(를) 완전 삭제했습니다 — 케이스 ${num(m.cases) ?? 0} · 회차 ${num(m.rounds) ?? 0} · 정산 ${num(m.settlements) ?? 0}건 (삭제 보관함에 보관)` },
  { test: (a) => a === 'account.test_restore', category: '회원', text: () => '삭제 보관함에서 테스트 계정을 복원했습니다' },
  { test: (a) => a === 'sms.delay_nudge_template', category: '문자', text: (_a, m) => (m.after === '(기본 문구)' ? '지연 독려 문자 문구를 기본 문구로 되돌렸습니다' : '지연 독려 문자 문구를 수정했습니다') },
  { test: (a) => a === 'case.extension_select', category: '케이스', text: (_a, m) => `${str(m.label) ?? '라운드 연장'} 선정자로 지정했습니다 (추가 ${num(m.extra_hours) ?? 0}시간 · 총 ${num(m.total_hours) ?? '-'}시간까지${m.reopened ? ' · 케이스를 진행 중으로 다시 엶' : ''})` },
  { test: (a) => a === 'support_type.observation_required', category: '설정', text: (_a, m) => `'${str(m.group_name) ?? '라운드'}' 관찰의견서 제출을 ${m.after === false ? '불필요' : '필요'}로 바꿨습니다` },
  { test: (a) => a === 'tag.need_categories_added', category: '설정', text: (_a, m) => `희망분야 태그 사전에 분류 항목을 추가했습니다${Array.isArray(m.labels) ? ` (${(m.labels as unknown[]).map(String).join(', ')})` : ''}` },
  { test: (a) => a === 'mentee.round_needs_reset', category: '회원', text: (_a, m) => `${str(m.group_name) ?? '라운드'} 희망분야를 비웠습니다(이전 라운드에서 복사된 값 ${num(m.cleared_cases) ?? 0}건 · 새 수요조사 대비)` },
  { test: (a) => a === 'case.extension_force_end', category: '케이스', text: (_a, m) => `${str(m.label) ?? '라운드 연장'} 강제종료 — 추가 시간 미사용, 검수·정산 없이 종료${m.restored_status ? ' (2라운드 정산 상태로 되돌림)' : ''}${str(m.note) ? ` · ${str(m.note)}` : ''}` },
  { test: (a) => a === 'case.extension_unselect', category: '케이스', text: (_a, m) => `${str(m.label) ?? '라운드 연장'} 선정을 해제했습니다${m.restored_status ? ' (선정 전 단계로 되돌림)' : ''}` },
  { test: (a) => a === 'sms.observation_request', category: '문자', text: (_a, m) => `관찰의견서 제출 요청 문자를 보냈습니다 (미제출 멘티 ${num(m.mentees) ?? 0}명${m.sent ? '' : m.outcome === 'no_phone' ? ' · 번호 없음으로 미발송' : ' · 접수 실패'})` },
  { test: (a) => a === 'support_type.group_mentoring', category: '설정', text: (_a, m) => { const after = (m.after ?? {}) as { group_mentoring_enabled?: boolean; group_mentoring_max_per_mentor?: number }; return after.group_mentoring_enabled ? `라운드 그룹멘토링을 사용으로 바꿨습니다 (멘토 1인당 ${after.group_mentoring_max_per_mentor ?? 1}회)` : '라운드 그룹멘토링을 미사용으로 바꿨습니다'; } },
  { test: (a) => a === 'support_type.survey_enabled', category: '설정', text: (_a, m) => { const after = (m.after ?? {}) as { survey_enabled?: boolean }; return `라운드 설문조사를 ${after.survey_enabled ? '사용' : '미사용'}으로 바꿨습니다`; } },
  { test: (a) => a === 'case.memo', category: '메모', text: (_a, m) => `메모: ${str(m.body) ?? ''}` },
  { test: (a) => a === 'membership.staff_groups', category: '회원', text: (_a, m) => (num(m.count) ? `담당 그룹 ${num(m.count)}개를 지정했습니다` : '담당 그룹 지정을 해제했습니다(전체)') },
  { test: (a) => a === 'report.snapshot', category: '리포트', text: (_a, m) => `종합결과리포트를 생성했습니다${str(m.title) ? ` — ${str(m.title)}` : ''}` },
  { test: (a) => a === 'report.export', category: '리포트', text: (_a, m) => `종합결과리포트를 ${String(str(m.format) ?? '').toUpperCase()} 로 내보냈습니다` },
];

export function describeAudit(l: AuditLike): AuditDescription {
  const m = meta(l.metadata);
  const rule = RULES.find((r) => r.test(l.action));
  const base = rule ? { text: rule.text(l.action, m, l), category: rule.category } : { text: `${l.action} 작업을 수행했습니다`, category: l.action.split('.')[0] ?? '기타' };
  // 대행(view-as) 기록: on_behalf_of 가 있으면 " · {명의} 대행" 을 붙인다 (P31). 이름을 못 받았으면 표기만.
  if (str(m.on_behalf_of)) {
    const who = l.onBehalfOfName ? `${l.onBehalfOfName} 대행` : '대행';
    return { ...base, text: `${base.text} · ${who}` };
  }
  return base;
}

/** 대행으로 남은 기록인지 (metadata.via === 'view-as') — 화면 배지용 */
export function isViaViewAs(metadata: unknown): boolean {
  return meta(metadata).via === 'view-as';
}

/** 소스 팝업용: 사람이 보기 좋게 정리한 JSON 문자열 */
export function auditSource(l: AuditLike & { id?: string; created_at?: string; program_id?: string | null; actor_id?: string | null }): string {
  return JSON.stringify(
    {
      id: l.id,
      created_at: l.created_at,
      action: l.action,
      program_id: l.program_id ?? null,
      actor_id: l.actor_id ?? null,
      entity_type: l.entity_type,
      entity_id: l.entity_id,
      metadata: l.metadata ?? null,
    },
    null,
    2,
  );
}
