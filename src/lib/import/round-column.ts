/**
 * 멘토 엑셀 '라운드' 칸 해석 (P94) — 서버·클라이언트 공용, DB 접근 없음.
 *
 * 한 칸에 라운드를 콤마(,)로 여러 개 적을 수 있다. 각 값은 아래 중 하나로 그 행사의 라운드(사업그룹)를 찾는다.
 *  - 전체 이름        "C그룹 · 2기 2라운드"
 *  - 라운드 부분       "2기 2라운드"  (이름의 '·' 뒤)
 *  - 그룹 부분         "C그룹" 또는 "C"
 *  - 그룹 코드         "modu-2-2"
 *  - 이름의 일부       "2기2라운드" — 한 라운드에만 해당할 때만 인정
 * 여러 라운드에 해당하면(예: "2라운드") 모호하다는 오류, 없으면 없는 라운드 오류.
 */

export interface RoundGroup {
  id: string;
  name: string;
  code?: string | null;
}

export interface RoundResolution {
  ids: string[];
  /** 해석한 라운드 이름(중복 제거, 입력 순서) */
  names: string[];
  errors: string[];
}

/** 비교용 정규화 — NFKC, 공백·가운뎃점·구두점 제거, 소문자 */
export const roundKey = (s: string) =>
  (s ?? '')
    .normalize('NFKC')
    .replace(/[\s·・.,:：()（）[\]【】_-]/g, '')
    .toLowerCase();

function exactKeys(g: RoundGroup): Set<string> {
  const keys = new Set<string>();
  const add = (v: string | null | undefined) => {
    const k = roundKey(v ?? '');
    if (k) keys.add(k);
  };
  add(g.name);
  add(g.code);
  const parts = g.name.split(/[·・]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) for (const p of parts) add(p);
  // "C그룹" → "C"
  const groupPart = parts[0] ?? g.name;
  const letter = groupPart.normalize('NFKC').match(/^([A-Za-z])\s*그룹$/);
  if (letter) add(letter[1]);
  return keys;
}

export function resolveRoundCell(raw: string, groups: readonly RoundGroup[]): RoundResolution {
  const out: RoundResolution = { ids: [], names: [], errors: [] };
  const tokens = (raw ?? '')
    .normalize('NFKC')
    .split(/[,;，、\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return out;
  const indexed = groups.map((g) => ({ g, keys: exactKeys(g), full: roundKey(g.name) }));
  for (const token of tokens) {
    const k = roundKey(token);
    if (!k) continue;
    let hits = indexed.filter((x) => x.keys.has(k));
    if (hits.length === 0) hits = indexed.filter((x) => x.full.includes(k));
    if (hits.length === 1) {
      const g = hits[0]!.g;
      if (!out.ids.includes(g.id)) {
        out.ids.push(g.id);
        out.names.push(g.name);
      }
    } else if (hits.length > 1) {
      out.errors.push(`라운드 '${token}' 이(가) 여러 라운드에 해당합니다(${hits.map((h) => h.g.name).join(', ')}) — 전체 이름으로 적어 주세요`);
    } else {
      out.errors.push(`라운드 '${token}' 을(를) 찾을 수 없습니다`);
    }
  }
  return out;
}
