'use client';

import { useState } from 'react';
import { FolderDown, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { HWP_FAIL_SUFFIX, hwpFailedName } from '@/lib/files/report-bundle-shared';

interface Manifest {
  zipName: string;
  files: { path: string; url: string; hwp?: 'hwp' | 'hwpx' }[];
  emptyCases: number;
}

const FAIL_LIST_NAME = 'PDF 변환 실패 목록.txt';

/**
 * 컨설팅 보고서·관찰의견서 ZIP 받기 (2026-09-30).
 * 서버(`/api/files/report-bundle`)에서 파일 목록만 받고, 브라우저가 파일을 4개씩 내려받아 폴더 구조대로 ZIP 으로 묶는다.
 * 큰 라운드 전체도 서버 한도(응답 4.5MB·60초) 없이 받을 수 있다. 진행률을 버튼에 표시한다.
 * (2026-12-05) 한글(HWP·HWPX) 파일은 이 브라우저에서 PDF 로 바꿔 넣는다(rhwp — 제출용 묶음과 같은 엔진, 한 번에 하나씩).
 * 운영사 PC 변환본이 있으면 서버가 그 PDF 를 준다. 바꾸지 못한 파일은 원본을 "… (PDF 변환 실패·원본).hwp" 로 넣고
 * ZIP 맨 위 "PDF 변환 실패 목록.txt"·알림으로 알린다.
 */
export function BundleDownloadButton({
  scope,
  id,
  ids,
  disabled = false,
  mentorId,
  label,
  variant = 'outline',
  size = 'sm',
  className,
}: {
  scope: 'case' | 'mentor' | 'group' | 'cases';
  /** cases 범위면 빈 문자열, 대신 ids */
  id: string;
  ids?: string[];
  disabled?: boolean;
  mentorId?: string | null;
  label: string;
  variant?: 'outline' | 'default' | 'secondary';
  size?: 'sm' | 'xs';
  className?: string;
}) {
  const { toast } = useToast();
  const [progress, setProgress] = useState<{ done: number; total: number; hwpDone: number; hwpTotal: number } | null>(null);
  const busy = progress !== null;

  const run = async () => {
    setProgress({ done: 0, total: 0, hwpDone: 0, hwpTotal: 0 });
    try {
      const qs = new URLSearchParams({ scope, id, ...(mentorId ? { mentor: mentorId } : {}), ...(ids && ids.length ? { ids: ids.join(',') } : {}) });
      const res = await fetch(`/api/files/report-bundle?${qs.toString()}`, { credentials: 'same-origin' });
      const body = (await res.json().catch(() => ({}))) as Partial<Manifest> & { error?: string };
      if (!res.ok || !body.files) {
        toast({ title: body.error ?? '파일 목록을 불러오지 못했습니다.', variant: 'destructive' });
        return;
      }
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const files = body.files;
      const hwpTotal = files.filter((f) => f.hwp).length;
      const toPdf = hwpTotal > 0 ? (await import('@/lib/files/hwp-render')).hwpToPdf : null;
      let done = 0;
      let hwpDone = 0;
      let failed = 0;
      const convertFailed: string[] = [];
      const tick = () => setProgress({ done, total: files.length, hwpDone, hwpTotal });
      tick();
      // 한글 변환은 WASM 한 벌이라 하나씩 (내려받기는 4개씩 동시에)
      let convertChain: Promise<unknown> = Promise.resolve();
      const convert = (bytes: Uint8Array) => {
        const next = convertChain.then(() => toPdf!(bytes));
        convertChain = next.catch(() => undefined);
        return next;
      };
      const queue = [...files];
      const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          try {
            const r = await fetch(f.url);
            if (!r.ok) throw new Error(String(r.status));
            if (f.hwp && toPdf) {
              const bytes = new Uint8Array(await r.arrayBuffer());
              try {
                zip.file(f.path, await convert(bytes));
              } catch {
                const orig = hwpFailedName(f.path, f.hwp);
                zip.file(orig, bytes);
                convertFailed.push(orig);
              }
              hwpDone += 1;
            } else {
              zip.file(f.path, await r.blob());
            }
          } catch {
            failed += 1;
          }
          done += 1;
          tick();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (failed === files.length) {
        toast({ title: '파일을 받지 못했습니다. 네트워크를 확인한 뒤 다시 시도하세요.', variant: 'destructive' });
        return;
      }
      if (convertFailed.length > 0) {
        const text = ['한글(HWP·HWPX) 파일 중 PDF 로 바꾸지 못해 원본을 넣은 파일입니다(암호·배포용·손상 문서 등).', `파일 이름 끝 "${HWP_FAIL_SUFFIX.trim()}" 표시`, '', ...convertFailed].join('\r\n');
        zip.file(FAIL_LIST_NAME, '\ufeff' + text);
      }
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = body.zipName ?? '컨설팅보고서.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      toast({
        title: `ZIP 저장: 파일 ${files.length - failed}개${hwpTotal ? ` (한글 ${hwpTotal - convertFailed.length}개 PDF 변환)` : ''}`,
        description:
          [
            failed ? `받지 못한 파일 ${failed}개` : '',
            convertFailed.length ? `PDF 로 바꾸지 못한 한글 파일 ${convertFailed.length}개는 원본으로 넣었습니다 — ZIP 안 「${FAIL_LIST_NAME}」` : '',
            body.emptyCases ? `보고서가 아직 없는 멘티 ${body.emptyCases}명은 빠졌습니다.` : '',
          ]
            .filter(Boolean)
            .join(' · ') || undefined,
      });
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'ZIP 을 만들지 못했습니다.', variant: 'destructive' });
    } finally {
      setProgress(null);
    }
  };

  return (
    <Button type="button" variant={variant} size="sm" onClick={run} disabled={busy || disabled} className={cn('gap-1', size === 'xs' && 'h-7 px-2 text-xs', className)}>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderDown className="h-3.5 w-3.5" />}
      {busy ? (progress.total ? `받는 중 ${progress.done}/${progress.total}${progress.hwpTotal ? ` · 한글→PDF ${progress.hwpDone}/${progress.hwpTotal}` : ''}` : '목록 준비 중…') : label}
    </Button>
  );
}
