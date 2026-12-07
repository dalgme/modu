'use client';

import { useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Ban } from 'lucide-react';

import { forceEndExtensionAction } from '@/lib/workflow/extension-actions';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';

const BACK_LABEL: Record<string, string> = {
  closed: '종결',
  settlement_batched: '품의 진행(2라운드 정산 그대로)',
  settlement_pending: '지급 대기(2라운드 정산 그대로)',
  closure_requested: '검수 대기',
};

/**
 * (2026-12-07) 라운드 연장(예: 1기 3라운드) 강제종료 — 추가 시간을 쓰지 않겠다고 한 선정자를 검수·정산 없이 끝낸다.
 * 서버 규칙(extensionForceEndPlan)이 막으면 버튼은 꺼지고 이유를 보인다. 메모(선택)는 상태 이력·감사 로그에 남는다.
 */
export function ExtensionForceEndButton({ caseId, menteeName, label, block, back, dropRounds }: { caseId: string; menteeName: string; label: string; block: string | null; back: string | null; dropRounds: number }) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();
  const note = useRef('');
  return (
    <>
      {dialog}
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1 border-violet-300 text-xs font-semibold text-violet-800 hover:bg-violet-50 dark:text-violet-200"
        disabled={pending || !!block}
        title={block ?? undefined}
        onClick={() =>
          void (async () => {
            note.current = '';
            const ok = await confirm({
              title: `${label} 강제종료 — ${menteeName}`,
              description: `추가로 받은 시간을 쓰지 않고 ${label}만 끝냅니다. 2라운드까지의 멘토링·정산 이력은 그대로 남고, "${label} 강제종료" 기록이 더해집니다.`,
              impact: [
                '검수·정산 없이 종료합니다 — 새 정산·품의를 만들지 않습니다.',
                back ? `케이스 단계: ${BACK_LABEL[back] ?? back}(으)로 돌아갑니다.` : '케이스 단계는 그대로 두고 추가 시간만 닫습니다(2라운드 진행·검수는 그대로).',
                ...(dropRounds > 0 ? [`아직 보고서가 없는 예정 회차 ${dropRounds}건을 지웁니다.`] : []),
                `멘토는 더 이상 ${label} 추가 회차를 등록할 수 없습니다. 되돌릴 수 없습니다.`,
              ],
              confirmLabel: `${label} 강제종료`,
              severity: 'danger',
              children: <Textarea autoFocus rows={2} placeholder="메모 (선택 — 예: 멘티가 추가 멘토링 미사용 의사 밝힘)" onChange={(e) => { note.current = e.target.value; }} />,
            });
            if (!ok) return;
            start(async () => {
              const r = await forceEndExtensionAction(caseId, note.current);
              if (!r.ok) {
                toast({ title: r.error, variant: 'destructive' });
                return;
              }
              toast({ title: r.message });
              router.refresh();
            });
          })()
        }
      >
        <Ban className="h-3.5 w-3.5" /> {label} 강제종료
      </Button>
      {block && <p className="max-w-[14rem] text-right text-[11px] text-muted-foreground">{block}</p>}
    </>
  );
}
