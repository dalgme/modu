/**
 * 단가 행 고르기 (2026-11-02) — 단가 해석(resolveRate)과 미정산 회차 단가 재적용(reprice)이 같이 쓰는 순수 함수.
 * 순서: 그 그룹의 행 → 행사 기본 행(support_type_id null). 같은 범위 안에서는 적용일(effective_from) ≤ 기준일 중 가장 늦은 행.
 * 같은 적용일 행이 여럿이면 나중에 만든 행(created_at)이 이긴다.
 */
export interface RateRowLike {
  id: string;
  mode: string;
  unit_price: number | string;
  daily_cap_amount: number | string;
  effective_from: string;
  support_type_id: string | null;
  created_at?: string | null;
}

function latest<T extends RateRowLike>(rows: T[]): T | null {
  let best: T | null = null;
  for (const r of rows) {
    if (!best || r.effective_from > best.effective_from || (r.effective_from === best.effective_from && (r.created_at ?? '') > (best.created_at ?? ''))) best = r;
  }
  return best;
}

export function pickRateRow<T extends RateRowLike>(rows: T[], supportTypeId: string | null, mode: string, onDate: string): T | null {
  const usable = rows.filter((r) => r.mode === mode && r.effective_from <= onDate);
  const own = supportTypeId ? latest(usable.filter((r) => r.support_type_id === supportTypeId)) : null;
  return own ?? latest(usable.filter((r) => r.support_type_id === null));
}

/** 화면에 내려보내는 단가 행 (직렬화 가능한 값만) */
export interface RateRowLite {
  id: string;
  mode: string;
  unit_price: number;
  daily_cap_amount: number;
  effective_from: string;
  support_type_id: string | null;
  created_at: string | null;
}

/**
 * 회차 날짜의 시간당 단가 (2026-12-07) — 등록 화면이 서버(resolveRate)와 같은 규칙으로 고르게 한다.
 * 화면이 "오늘" 단가를 보여 주고 서버는 회차 날짜 단가를 저장해 금액이 달라 보이던 문제의 재발 방지.
 */
export function ratesOnDate(rows: RateRowLite[], supportTypeId: string | null, onDate: string): { online: number | null; offline: number | null } {
  const on = pickRateRow(rows, supportTypeId, 'online', onDate);
  const off = pickRateRow(rows, supportTypeId, 'offline', onDate);
  return { online: on ? Number(on.unit_price) : null, offline: off ? Number(off.unit_price) : null };
}
