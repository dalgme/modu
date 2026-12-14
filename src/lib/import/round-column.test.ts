import { describe, expect, it } from 'vitest';
import { resolveRoundCell } from './round-column';

const GROUPS = [
  { id: 'a', name: 'A그룹 · 1기 2라운드', code: 'modu-1-2' },
  { id: 'b', name: 'B그룹 · 2기 1라운드', code: 'modu-2-1' },
  { id: 'c', name: 'C그룹 · 2기 2라운드', code: 'modu-2-2' },
  { id: 'd', name: 'D그룹 · 2기 탈락자', code: 'modu-2-drop' },
];

describe('resolveRoundCell (P94)', () => {
  it('전체 이름·라운드 부분·그룹 부분·글자·코드로 찾는다', () => {
    expect(resolveRoundCell('C그룹 · 2기 2라운드', GROUPS).ids).toEqual(['c']);
    expect(resolveRoundCell('2기 2라운드', GROUPS).ids).toEqual(['c']);
    expect(resolveRoundCell('2기2라운드', GROUPS).ids).toEqual(['c']);
    expect(resolveRoundCell('C그룹', GROUPS).ids).toEqual(['c']);
    expect(resolveRoundCell('c', GROUPS).ids).toEqual(['c']);
    expect(resolveRoundCell('modu-2-2', GROUPS).ids).toEqual(['c']);
  });
  it('콤마로 여러 라운드, 중복은 한 번만', () => {
    const r = resolveRoundCell('2기 1라운드, 2기 2라운드, C', GROUPS);
    expect(r.ids).toEqual(['b', 'c']);
    expect(r.errors).toEqual([]);
  });
  it('모호하거나 없는 값은 오류', () => {
    expect(resolveRoundCell('2라운드', GROUPS).errors[0]).toContain('여러 라운드');
    expect(resolveRoundCell('3기 1라운드', GROUPS).errors[0]).toContain('찾을 수 없습니다');
  });
  it('빈 칸은 아무것도 하지 않는다', () => {
    expect(resolveRoundCell('', GROUPS)).toEqual({ ids: [], names: [], errors: [] });
  });
});
