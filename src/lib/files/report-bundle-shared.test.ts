import { describe, expect, it } from 'vitest';

import { HWP_FAIL_SUFFIX, hwpFailedName, toPdfName } from './report-bundle-shared';

describe('보고서 묶음 ZIP — 한글 파일 PDF 이름', () => {
  it('확장자를 .pdf 로 (폴더의 점은 건드리지 않음)', () => {
    expect(toPdfName('B그룹 · 2기/홍길동/책임멘토 멘토링 보고서(…)_1회차.hwp')).toBe('B그룹 · 2기/홍길동/책임멘토 멘토링 보고서(…)_1회차.pdf');
    expect(toPdfName('a.b/보고서.HWPX')).toBe('a.b/보고서.pdf');
    expect(toPdfName('a.b/보고서')).toBe('a.b/보고서.pdf');
  });
  it('변환 실패 시 원본 이름', () => {
    expect(hwpFailedName('라운드/멘토/멘티/보고서_2회차.pdf', 'hwpx')).toBe(`라운드/멘토/멘티/보고서_2회차${HWP_FAIL_SUFFIX}.hwpx`);
  });
});
