/**
 * 매칭 순수 함수 (P25) — 서버·클라이언트 공용, DB 접근 없음.
 */

/**
 * 멘토 그룹 지정 규칙: 멘토는 기본적으로 행사 안 모든 그룹(라운드)에서 쓸 수 있다(정보 복제).
 * 그룹 명부(support_type_members)에 하나라도 지정되어 있으면 **지정된 그룹에서만** 후보가 된다.
 */
export function mentorEligibleForGroup(designatedGroupIds: ReadonlySet<string> | string[], groupId: string): boolean {
  const set = designatedGroupIds instanceof Set ? designatedGroupIds : new Set(designatedGroupIds);
  return set.size === 0 || set.has(groupId);
}

const norm = (s: string) => s.toLowerCase().replace(/[\s·,/()-]/g, '');

/**
 * 희망분야를 이루는 낱말 — "로컬/라이프스타일/뷰티/패션" → 로컬·라이프스타일·뷰티·패션,
 * "기타(소프트웨어/법률/AI 등)" → 소프트웨어·법률·ai (P93: 묶음 분류 항목 대응). '기타'·1글자는 제외.
 */
function needParts(need: string): string[] {
  return need
    .split(/[/·()（）,]/)
    .map((p) => norm(p.replace(/\s*등\s*$/, '')))
    .filter((p) => p.length >= 2 && p !== '기타');
}

/** 분야 적합: 정규화 후 동일하거나 한쪽이 다른 쪽을 포함(묶음 항목은 낱말 단위로도). 일치한 멘토 분야 문자열을 돌려준다. */
export function fieldMatches(need: string, expertise: string[]): string | null {
  const n = norm(need);
  if (!n) return null;
  const parts = needParts(need);
  for (const e of expertise) {
    const x = norm(e);
    if (!x) continue;
    if (x === n || x.includes(n) || n.includes(x)) return e;
  }
  for (const e of expertise) {
    const x = norm(e);
    if (x.length < 2) continue;
    const lower = e.toLowerCase();
    const hit = parts.some((p) =>
      /^[a-z0-9&]+$/.test(p) && p.length <= 3
        ? new RegExp(`(^|[^a-z0-9])${p}([^a-z0-9]|$)`).test(lower) // 'ai'·'ir' 은 영문 낱말 경계로만
        : x.includes(p) || p.includes(x),
    );
    if (hit) return e;
  }
  return null;
}

/** 멘티 희망분야(순위) ↔ 멘토 분야 연결 목록 — [배정] 팝업·확정 근거 표시용 */
export function matchedPairs(needs: string[], expertise: string[]): { rank: number; need: string; matched: string | null }[] {
  return needs.slice(0, 6).map((need, i) => ({ rank: i + 1, need, matched: fieldMatches(need, expertise) }));
}
