/**
 * 복수 값 칸 나누기 (P93) — 서버·클라이언트 공용, DB 접근 없음.
 *
 * 규칙
 * 1. 콤마·세미콜론·전각 콤마·모점(,;，、)으로 먼저 나눈다. 괄호 안은 나누지 않는다
 *    — "기타(소프트웨어/법률, AI 등)" 은 한 값.
 * 2. 나눈 조각에 슬래시·가운뎃점(/·)이 있으면
 *    - 태그 사전(known)에 그 조각이 그대로 있으면 한 값으로 둔다 — "로컬/라이프스타일/뷰티/패션".
 *    - 없으면 괄호 밖 슬래시·가운뎃점으로 더 나눈다(예전 "마케팅/재무" 표기 호환).
 */

const PRIMARY = /[;,，、]/;
const SECONDARY = /[/·]/;

/** 괄호 밖에서만 sep 으로 나눈다. 짝이 안 맞는 괄호는 끝까지 괄호 안으로 본다. */
export function splitOutsideParens(v: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of v) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth -= 1;
    if (depth === 0 && sep.test(ch)) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** 사전 대조용 정규화 — NFKC + 앞뒤 공백 + 슬래시·가운뎃점 주변 공백 제거 */
export const normalizeValue = (s: string) =>
  (s ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s*([/·])\s*/g, '$1')
    .replace(/\s+/g, ' ');

export function splitList(v: string, known?: ReadonlySet<string> | null): string[] {
  const text = (v ?? '').normalize('NFKC');
  const out: string[] = [];
  for (const raw of splitOutsideParens(text, PRIMARY)) {
    const piece = normalizeValue(raw);
    if (!piece) continue;
    if (!SECONDARY.test(piece) || known?.has(piece)) {
      out.push(piece);
      continue;
    }
    // 괄호 밖에 슬래시가 없으면(괄호 안에만 있으면) 한 값
    const parts = splitOutsideParens(piece, SECONDARY).map(normalizeValue).filter(Boolean);
    out.push(...parts);
  }
  return out;
}
