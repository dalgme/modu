import { describe, expect, it } from 'vitest';

import { isPdfBytes, normalizeUploadMime, pdfOnlyNameError } from './pdf-only';

describe('pdf-only', () => {
  it('PDF 이름만 통과', () => {
    expect(pdfOnlyNameError('보고서.pdf', 'application/pdf')).toBeNull();
    expect(pdfOnlyNameError('보고서.PDF', '')).toBeNull();
    expect(pdfOnlyNameError('보고서.pdf', 'application/octet-stream')).toBeNull();
    expect(pdfOnlyNameError('보고서.hwp', '')).not.toBeNull();
    expect(pdfOnlyNameError('보고서.hwpx', 'application/hwp+zip')).not.toBeNull();
    expect(pdfOnlyNameError('보고서.docx', '')).not.toBeNull();
    expect(pdfOnlyNameError('pdf', '')).not.toBeNull();
  });
  it('브라우저가 알려 주는 종류는 보지 않는다 — 한컴 PC 의 비표준 PDF 종류도 통과(진짜 PDF 판정은 서버 바이트 검사)', () => {
    expect(pdfOnlyNameError('보고서.pdf', 'application/haansoftpdf')).toBeNull();
    expect(normalizeUploadMime('보고서.pdf', 'application/haansoftpdf')).toBe('application/pdf');
    expect(normalizeUploadMime('보고서.PDF', '')).toBe('application/pdf');
    expect(normalizeUploadMime('사진.jpg', 'image/jpeg')).toBe('image/jpeg');
    expect(normalizeUploadMime('파일', '')).toBe('application/octet-stream');
  });
  it('파일 앞 바이트 %PDF- 확인', () => {
    expect(isPdfBytes(new TextEncoder().encode('%PDF-1.7\n...'))).toBe(true);
    expect(isPdfBytes(new Uint8Array([0xef, 0xbb, 0xbf].concat(Array.from(new TextEncoder().encode('%PDF-1.4')))))).toBe(true);
    expect(isPdfBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]))).toBe(false); // HWP 5.0 (CFB)
    expect(isPdfBytes(new TextEncoder().encode('PK\u0003\u0004'))).toBe(false); // HWPX·DOCX (zip)
  });
});
