'use client';

import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';

import { FileActions } from '@/components/files/file-preview';
import { BundleDownloadButton } from '@/components/files/bundle-download-button';
import { MergedReportButton, type MergedStatusProps } from '@/components/files/merged-report-button';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export interface MenteeFileRowView {
  caseId: string;
  menteeName: string;
  groupName: string;
  mentorName: string | null;
  requiredRounds: number;
  rounds: { roundNo: number; docId: string | null; fileName: string | null }[];
  observation: { docId: string; name: string } | null;
  merged: MergedStatusProps;
}

/** 한 번에 고를 수 있는 멘티 수 — 서버 BUNDLE_MAX_CASES 와 같게 */
const MAX_PICK = 200;
const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/**
 * (2026-12-09) 리포트 [보고서 파일] 멘티 표 — 멘티·멘토 이름 검색 + 체크로 고른 멘티의 회차 보고서·관찰의견서만 ZIP.
 * ZIP 은 기존 묶음 받기와 같은 경로(브라우저가 받아 묶음, 한글은 PDF 로 변환) — 폴더 "멘토명-멘티명/".
 */
export function ReportFilesMenteeTable({ rows }: { rows: MenteeFileRowView[] }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const fileCount = (r: MenteeFileRowView) => r.rounds.filter((x) => x.docId).length + (r.observation ? 1 : 0);
  const shown = useMemo(() => {
    const k = norm(q);
    return k ? rows.filter((r) => norm(r.menteeName).includes(k) || (r.mentorName && norm(r.mentorName).includes(k))) : rows;
  }, [rows, q]);
  const shownWithFiles = shown.filter((r) => fileCount(r) > 0);
  const allShownPicked = shownWithFiles.length > 0 && shownWithFiles.every((r) => picked.has(r.caseId));
  const toggle = (id: string) =>
    setPicked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else if (n.size < MAX_PICK) n.add(id);
      return n;
    });
  const toggleShown = () =>
    setPicked((prev) => {
      const n = new Set(prev);
      if (allShownPicked) shownWithFiles.forEach((r) => n.delete(r.caseId));
      else for (const r of shownWithFiles) if (n.size < MAX_PICK) n.add(r.caseId);
      return n;
    });
  const pickedRows = rows.filter((r) => picked.has(r.caseId));
  const pickedFiles = pickedRows.reduce((s, r) => s + fileCount(r), 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background/95 p-2 backdrop-blur">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="멘티·멘토 이름 검색" className="h-9 pl-8" />
        </div>
        <span className="text-xs text-muted-foreground">
          {q ? `검색 ${shown.length}명 · ` : ''}선택 <b className="text-foreground">{picked.size}</b>명{picked.size ? ` · 파일 ${pickedFiles}개` : ''}
          {picked.size >= MAX_PICK ? ` (최대 ${MAX_PICK}명)` : ''}
        </span>
        {picked.size > 0 && (
          <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => setPicked(new Set())}>
            <X className="h-3.5 w-3.5" /> 선택 해제
          </Button>
        )}
        <BundleDownloadButton scope="cases" id="" ids={Array.from(picked)} disabled={picked.size === 0 || pickedFiles === 0} label={picked.size ? `선택한 멘티 ${picked.size}명 파일 ZIP` : '멘티를 선택하세요'} variant="default" />
      </div>
      {pickedRows.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {pickedRows.slice(0, 30).map((r) => (
            <button key={r.caseId} type="button" onClick={() => toggle(r.caseId)} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary" title="선택 해제">
              {r.menteeName} <X className="h-3 w-3" />
            </button>
          ))}
          {pickedRows.length > 30 && <span className="text-[11px] text-muted-foreground">외 {pickedRows.length - 30}명</span>}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{rows.length === 0 ? '등록된 멘티가 없습니다.' : '검색 결과가 없습니다.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 py-1.5">
                  <input type="checkbox" aria-label="보이는 멘티 모두 선택" checked={allShownPicked} onChange={toggleShown} disabled={shownWithFiles.length === 0} className="h-4 w-4" />
                </th>
                <th className="py-1.5">멘티</th><th>멘토</th><th>회차 보고서</th><th>관찰의견서</th><th>합본 PDF</th><th className="text-right">②</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const files = fileCount(r);
                const on = picked.has(r.caseId);
                return (
                  <tr key={r.caseId} className={`border-t align-top ${on ? 'bg-primary/5' : ''}`}>
                    <td className="py-2">
                      <input type="checkbox" aria-label={`${r.menteeName} 선택`} checked={on} onChange={() => toggle(r.caseId)} disabled={files === 0} className="h-4 w-4" title={files === 0 ? '받을 파일이 없습니다' : undefined} />
                    </td>
                    <td className="py-2">
                      <p className="font-medium">{r.menteeName}</p>
                      <p className="text-[11px] text-muted-foreground">{r.groupName}</p>
                    </td>
                    <td className="py-2 text-sm">{r.mentorName ?? <span className="text-muted-foreground">미배정</span>}</td>
                    <td className="py-2">
                      <div className="flex flex-col gap-1">
                        {Array.from({ length: Math.max(r.requiredRounds, r.rounds.length) }, (_, i) => i + 1).map((no) => {
                          const rd = r.rounds.find((x) => x.roundNo === no);
                          return (
                            <div key={no} className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="w-10 shrink-0 font-semibold">{no}회차</span>
                              {rd?.docId && rd.fileName ? (
                                <>
                                  <span className="max-w-[220px] truncate text-muted-foreground" title={rd.fileName}>{rd.fileName}</span>
                                  <FileActions docId={rd.docId} name={rd.fileName} />
                                </>
                              ) : (
                                <span className="text-muted-foreground">{rd ? '보고서 대기' : '미등록'}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-2">
                      {r.observation ? (
                        <div className="flex flex-col gap-1 text-xs">
                          <span className="max-w-[200px] truncate text-muted-foreground" title={r.observation.name}>{r.observation.name}</span>
                          <FileActions docId={r.observation.docId} name={r.observation.name} />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">미제출</span>
                      )}
                    </td>
                    <td className="py-2"><MergedReportButton caseId={r.caseId} status={r.merged} compact={false} /></td>
                    <td className="py-2 text-right">{files > 0 ? <BundleDownloadButton scope="case" id={r.caseId} label="ZIP" size="xs" /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
