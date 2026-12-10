import { describe, expect, it } from 'vitest';
import { splitList } from './split-values';
import { fieldMatches } from '@/lib/matching/eligibility';

const NEEDS = ['로컬/라이프스타일/뷰티/패션', '마케팅/브랜딩/판로', '사업기획/경영전략/컨설팅', '기타(소프트웨어/법률/AI 등)', '투자유치/IR', 'F&B'];

describe('splitList (P93)', () => {
  it('사전에 있는 슬래시 항목 6개를 콤마로 나눠 그대로 둔다', () => {
    const dict = new Set(NEEDS);
    expect(splitList(NEEDS.join(', '), dict)).toEqual(NEEDS);
    expect(splitList('로컬 / 라이프스타일 / 뷰티 / 패션,F&B', dict)).toEqual(['로컬/라이프스타일/뷰티/패션', 'F&B']);
  });
  it('괄호 안 슬래시·콤마는 나누지 않는다', () => {
    expect(splitList('기타(소프트웨어/법률, AI 등), 마케팅')).toEqual(['기타(소프트웨어/법률, AI 등)', '마케팅']);
  });
  it('사전에 없는 슬래시 표기는 예전처럼 나눈다', () => {
    expect(splitList('마케팅/재무, 투자')).toEqual(['마케팅', '재무', '투자']);
    expect(splitList('세종·대전')).toEqual(['세종', '대전']);
  });
});

describe('fieldMatches — 묶음 희망분야', () => {
  it('묶음 항목의 낱말로 멘토 분야와 연결한다', () => {
    expect(fieldMatches('로컬/라이프스타일/뷰티/패션', ['재무', '패션 디자인'])).toBe('패션 디자인');
    expect(fieldMatches('마케팅/브랜딩/판로', ['브랜딩 전략'])).toBe('브랜딩 전략');
    expect(fieldMatches('기타(소프트웨어/법률/AI 등)', ['AI 서비스'])).toBe('AI 서비스');
  });
  it("짧은 영문(AI·IR)은 낱말 경계로만 — 'email' 에 걸리지 않는다", () => {
    expect(fieldMatches('기타(소프트웨어/법률/AI 등)', ['email 마케팅'])).toBeNull();
    expect(fieldMatches('투자유치/IR', ['IR 피칭'])).toBe('IR 피칭');
  });
});
