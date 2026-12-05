/**
 * 보고서 묶음 ZIP — 한글 파일 PDF 변환 이름 규칙 (2026-12-05). 서버 목록·브라우저 조립·테스트 공용, 중립.
 * 한글(HWP·HWPX) 파일은 ZIP 안에서 같은 이름의 .pdf 로 넣는다(브라우저가 rhwp 로 변환, 운영사 PC 변환본이 있으면 그 PDF).
 * 변환에 실패하면 원본을 "{이름} (PDF 변환 실패·원본).hwp" 로 넣고 끝난 뒤 목록으로 알린다.
 */
export const HWP_FAIL_SUFFIX = ' (PDF 변환 실패·원본)';

/** 확장자를 .pdf 로 (경로 포함 가능) */
export function toPdfName(path: string): string {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  return dot > slash ? `${path.slice(0, dot)}.pdf` : `${path}.pdf`;
}

/** 변환 실패 시 원본을 넣을 경로 — "….pdf" → "… (PDF 변환 실패·원본).hwp" */
export function hwpFailedName(pdfPath: string, ext: 'hwp' | 'hwpx'): string {
  const base = pdfPath.toLowerCase().endsWith('.pdf') ? pdfPath.slice(0, -4) : pdfPath;
  return `${base}${HWP_FAIL_SUFFIX}.${ext}`;
}
