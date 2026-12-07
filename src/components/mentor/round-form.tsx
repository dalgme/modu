'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, Clock, MapPin, Monitor, Plus, Users } from 'lucide-react';

import { submitRoundAction } from '@/lib/workflow/mentor-actions';
import type { RoundParticipant } from '@/lib/workflow/rounds';
import { amountForMinutes, HOURLY_ONLY_NOTICE } from '@/lib/settlement/round-amount';
import { ratesOnDate, type RateRowLite } from '@/lib/settlement/rate-pick';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { kstTodayYmd, toKstParts } from '@/lib/utils/kst';
import { OVERNIGHT_MAX_MINUTES, hmPlus, roundSpan, roundTimeRangeLabel } from '@/lib/workflow/round-time';

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO → KST 날짜·시각(정시로 내림 — 1시간 단위, 2026-10-06) — 회차는 항상 한국시간 기준으로 다룬다 (P31, 공용 유틸 `kst.ts` 로 통일 P35-D) */
function kstParts(iso: string): { date: string; time: string } {
  const p = toKstParts(iso);
  if (!p) return { date: '', time: '' };
  // (2026-10-06) 멘토링 시간은 1시간 단위 — 기본값도 정시로 내린다
  return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: `${pad(p.hh)}:00` };
}

function todayKst(): string {
  return kstTodayYmd();
}

/** 이전 회차 정보 — 방법·장소·시간을 기본값으로 이어받는다 (P31) */
export interface LastRoundDefaults {
  mode: 'online' | 'offline';
  startedAt: string;
  endedAt: string;
  place: string | null;
}

function durationLabel(minutes: number): string {
  if (minutes <= 0) return '-';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}시간${m > 0 ? ` ${m}분` : ''}` : `${m}분`;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export interface ParticipantOption {
  key: string;
  name: string;
  /** representative = 멘티 본인·팀 대표 / member = 팀원 */
  role: 'representative' | 'member';
  subLabel?: string;
}

/**
 * 시각 선택 — 24시간제, **정시만**(00분). 멘토링 시간은 1시간 단위로만 등록한다 (2026-10-06, 분 단위는 수당 지급 불가).
 * 종료 칸(startHm 지정)은 시작보다 이르거나 같은 시각을 '다음 날'로 보여 준다 — 00:00 = 자정(24:00), 02:00(다음 날) (2026-11-10, round-time.ts)
 */
export function TimeSelect({ id, value, onChange, startHm }: { id: string; value: string; onChange: (v: string) => void; startHm?: string }) {
  const [h] = value.split(':');
  const cls = 'h-10 rounded-md border border-input bg-background px-2 text-base tabular-nums sm:text-sm';
  return (
    <span className="inline-flex items-center gap-1">
      <select id={id} value={h} onChange={(e) => onChange(`${e.target.value}:00`)} className={cls} aria-label="시">
        {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((hh) => {
          const nextDay = !!startHm && `${hh}:00` <= startHm;
          return (
            <option key={hh} value={hh}>
              {nextDay ? (hh === '00' ? '24:00 (자정)' : `${hh}:00 (다음 날)`) : `${hh}:00`}
            </option>
          );
        })}
      </select>
    </span>
  );
}

/** 종료 기본값 — 시작 + n분, 자정을 넘으면 다음 날 시각으로 돈다 (round-time.ts hmPlus) */
export function plusMinutes(hhmm: string, add: number): string {
  return hmPlus(hhmm, add);
}

/** 시작 시각을 바꿀 때 종료 시각 — 기존 운영시간(1~12시간)을 유지, 아니면 1시간 */
export function endAfterStartChange(date: string, prevStart: string, prevEnd: string, nextStart: string): string {
  const span = roundSpan(date, prevStart, prevEnd);
  const keep = span && span.minutes > 0 && span.minutes <= OVERNIGHT_MAX_MINUTES ? span.minutes : 60;
  return hmPlus(nextStart, keep);
}

/** 1시간 단위 등록 강조 안내 (2026-10-06) — 등록·일정 수정·정정 화면 공용 */
export function HourlyOnlyNotice() {
  return (
    <p role="alert" className="rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 dark:bg-red-950/40 dark:text-red-200">
      ⚠ {HOURLY_ONLY_NOTICE}
    </p>
  );
}

/** 정시가 아닌 예전 회차를 수정할 때 (2026-12-07) — 시간 칸은 정시만 고를 수 있어 정시로 맞춘 값으로 시작한다 */
export function OffHourNotice({ from, to }: { from: string; to: string }) {
  return (
    <p className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
      원래 등록된 시각은 <b>{from}</b> 입니다(정시가 아님). 1시간 단위로 맞춰 <b>{to}</b> 로 채워 두었습니다 — 실제 진행 시각에 맞게 시작·종료를 고른 뒤 저장하세요.
    </p>
  );
}

/** 지난 일시로 등록할 때의 안내 (2026-09-29) — 등록은 막지 않는다. 일정 수정 화면도 같은 문구를 쓴다 */
export function PastScheduleNotice() {
  return (
    <p role="note" className="rounded-lg bg-violet-100 px-3 py-2 text-sm font-medium text-violet-900 dark:bg-violet-950/60 dark:text-violet-100">
      날짜/시간이 이미 지난 일정을 등록합니다. 다음에는 [예약 일정/시간]을 미리 등록해 주세요.
    </p>
  );
}

/**
 * 회차 1단계 등록 (계획/실행) — 통계·정산의 기본데이터.
 * 일자·시간(1시간 단위)·방법·참가자는 전부 클릭 선택, 장소만 직접 입력.
 * 사전(계획)·사후(실행) 등록 모두 가능하고, 보고서(실서류)는 2단계에서 등록한다.
 */
export function RoundForm({ caseId, nextRoundNo, maxRounds, rates: todayRates, rateRows, supportTypeId = null, participantOptions, lastRound = null, triggerLabel, disabled = false, disabledHint }: {
  caseId: string;
  /** 버튼 문구 (기본: "N차 예정 등록") — 회차 행마다 버튼을 두고 레이어 팝업으로 연다 (2026-09-29) */
  triggerLabel?: string;
  /** 앞 회차가 아직 없을 때 등 — 버튼만 보이고 눌리지 않는다 */
  disabled?: boolean;
  disabledHint?: string;
  nextRoundNo: number;
  maxRounds: number;
  rates: { online: number | null; offline: number | null };
  /** 단가 이력 행 — 있으면 고른 일자의 단가로 보여 준다(서버 저장과 같은 규칙). 없으면 rates(오늘 단가) */
  rateRows?: RateRowLite[];
  supportTypeId?: string | null;
  /** 멘티(대표) + 팀원 선택지 — 첫 항목이 멘티 본인 */
  participantOptions: ParticipantOption[];
  /** 직전 회차 — 방법·장소·시간 기본값 (P31). 없으면 오프라인 14:00~15:00 */
  lastRound?: LastRoundDefaults | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const lastStart = lastRound ? kstParts(lastRound.startedAt) : null;
  const lastEnd = lastRound ? kstParts(lastRound.endedAt) : null;
  const [mode, setMode] = useState<'online' | 'offline'>(lastRound?.mode ?? 'offline');
  const [date, setDate] = useState(todayKst());
  const [startTime, setStartTime] = useState(lastStart?.time ?? '14:00');
  const [endTime, setEndTime] = useState(lastEnd && lastStart && lastEnd.time !== lastStart.time ? lastEnd.time : plusMinutes(lastStart?.time ?? '14:00', 60));
  const [place, setPlace] = useState(lastRound?.place ?? '');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(participantOptions.length ? [participantOptions[0]!.key] : []));
  const full = nextRoundNo > maxRounds;

  // 일시는 항상 한국시간(+09:00)으로 해석 — 단말 시간대와 무관 (P31)
  // 종료가 시작과 같거나 이르면 다음 날 (21:00~00:00, 23:00~02:00) — 서버 검증과 같은 규칙 (round-time.ts)
  const span = useMemo(() => roundSpan(date, startTime, endTime), [date, startTime, endTime]);
  const startDate = useMemo(() => new Date(span?.startIso ?? NaN), [span]);
  const endDate = useMemo(() => new Date(span?.endIso ?? NaN), [span]);
  const minutes = span ? (span.overnight && span.minutes > OVERNIGHT_MAX_MINUTES ? -1 : span.minutes) : 0;
  const isPlan = startDate.getTime() > Date.now();
  // 회차 단가 = 시작한 날(KST) 기준 — 서버 resolveRate 와 같은 규칙 (2026-12-07)
  const rates = useMemo(() => (rateRows && date ? ratesOnDate(rateRows, supportTypeId, date) : todayRates), [rateRows, supportTypeId, date, todayRates]);
  const chosen = participantOptions.filter((p) => selected.has(p.key));

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const submit = () => {
    if (Number.isNaN(startDate.getTime())) return toast({ title: '일자를 선택하세요.', variant: 'destructive' });
    if (minutes === 0) return toast({ title: '시작과 종료 시각이 같습니다.', variant: 'destructive' });
    if (minutes < 0) return toast({ title: `자정을 넘는 회차는 최대 ${OVERNIGHT_MAX_MINUTES / 60}시간까지 등록할 수 있습니다.`, variant: 'destructive' });
    if (chosen.length === 0) return toast({ title: '참가자를 1명 이상 선택하세요.', variant: 'destructive' });
    const participants: RoundParticipant[] = chosen.map((p) => ({ name: p.name, role: p.role }));
    start(async () => {
      const r = await submitRoundAction({
        caseId,
        mode,
        startedAt: startDate.toISOString(),
        endedAt: endDate.toISOString(),
        place,
        participants,
      });
      if (!r.ok) {
        toast({ title: r.error, variant: 'destructive' });
        return;
      }
      toast({ title: `${r.roundNo}회차를 ${isPlan ? '예정으로 ' : ''}등록했습니다. 진행 후 [보고서 업로드]로 보고서를 올리세요.` });
      setOpen(false);
      setPlace('');
      router.refresh();
    });
  };

  const d = new Date(`${date}T00:00:00+09:00`);
  const dateLabel = Number.isNaN(d.getTime()) ? date : `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 (${WEEKDAYS[toKstParts(d)?.weekday ?? 0]})`;

  const blocked = disabled || full;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={blocked}
        title={blocked ? (full ? `회차 상한(${maxRounds}회) 도달` : disabledHint) : undefined}
        className="gap-1 border-dashed border-primary/60 text-primary hover:bg-primary/5"
      >
        <Plus className="h-4 w-4" /> {triggerLabel ?? `${nextRoundNo}차 예정 등록`}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-w-2xl">
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <DialogTitle className="text-base">{nextRoundNo}회차 일정 등록</DialogTitle>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${isPlan ? 'bg-sky-100 text-sky-800' : 'bg-emerald-100 text-emerald-800'}`}>
            {isPlan ? '예약(사전) 등록' : '지난 일정(사후) 등록'}
          </span>
        </div>
        <DialogDescription className="sr-only">일자·시간·방법·참가자·장소를 고르고 등록합니다.</DialogDescription>
      </DialogHeader>
      {!isPlan && <PastScheduleNotice />}
      <HourlyOnlyNotice />
      <p className="text-xs text-muted-foreground">
        일시·방법·참가자는 통계와 지급액 정산의 기본데이터입니다. 보고서는 멘토링을 진행한 뒤 이 회차 행의 [보고서 업로드]로 올립니다.
        {lastRound && <span className="ml-1 text-primary">이전 회차의 방법·시간·장소를 기본값으로 채웠습니다.</span>}
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="r-date">일자</Label>
          <Input id="r-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label>시간 (24시간제 · 1시간 단위 · 자정 넘김 가능)</Label>
          <div className="flex flex-wrap items-center gap-1">
            <TimeSelect
              id="r-start"
              value={startTime}
              onChange={(v) => {
                setEndTime(endAfterStartChange(date, startTime, endTime, v));
                setStartTime(v);
              }}
            />
            <span className="text-sm text-muted-foreground">~</span>
            <TimeSelect id="r-end" value={endTime} onChange={setEndTime} startHm={startTime} />
            <span className={`ml-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold tabular-nums ${minutes > 0 ? 'bg-primary/10 text-primary' : 'bg-destructive/10 text-destructive'}`}>
              {minutes > 0 ? `${durationLabel(minutes)} 운영` : '시간 확인'}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label>방법</Label>
          <div className="flex gap-2">
            {(['offline', 'online'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm ${mode === m ? 'border-primary bg-primary/10 font-semibold' : ''}`}
              >
                {m === 'online' ? '온라인' : '오프라인'}
                <span className="ml-1 text-xs text-muted-foreground">
                  {rates[m] != null ? `시간당 ${rates[m]!.toLocaleString('ko-KR')}원` : '단가 미설정'}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="r-place">{mode === 'online' ? '온라인 도구·링크' : '장소'}</Label>
          <Input id="r-place" value={place} onChange={(e) => setPlace(e.target.value)} placeholder={mode === 'online' ? '예: Zoom' : '예: 세종 창업카페 2층'} />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label>참가자 <span className="text-xs font-normal text-muted-foreground">(클릭으로 복수 선택 — 멘티 개인·팀 대표·팀원)</span></Label>
        <div className="flex flex-wrap gap-1.5">
          {participantOptions.map((p) => {
            const on = selected.has(p.key);
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => toggle(p.key)}
                className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
              >
                {p.name}
                <span className={`ml-1 text-xs ${on ? 'text-primary-foreground/80' : 'text-muted-foreground'}`}>
                  {p.role === 'representative' ? '대표' : p.subLabel || '팀원'}
                </span>
              </button>
            );
          })}
        </div>
        {participantOptions.length <= 1 && (
          <p className="text-[11px] text-muted-foreground">목록에 없는 팀원은 이 화면의 [팀원 정보] 칸(회차 목록 위)에서 추가하면 여기에 나타납니다. 운영사도 케이스 상세의 [팀 정보]에서 등록할 수 있습니다.</p>
        )}
      </div>

      {/* 선택 요약 — 등록 전 한눈에 확인 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
        <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4 text-primary" /> <b>{dateLabel}</b></span>
        <span className="inline-flex items-center gap-1.5 tabular-nums"><Clock className="h-4 w-4 text-primary" /> {span && minutes > 0 ? roundTimeRangeLabel(span.startIso, span.endIso) : `${startTime} ~ ${endTime}`} <b className="text-primary">({durationLabel(Math.max(0, minutes))})</b></span>
        <span className="inline-flex items-center gap-1.5"><Monitor className="h-4 w-4 text-primary" /> <b>{mode === 'online' ? '온라인' : '오프라인'}</b></span>
        {/* 회차 금액 = 시간당 단가 × 운영시간 (P50) — 서버 저장과 같은 함수 */}
        {rates[mode] != null && minutes > 0 && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">금액 <b className="text-primary">{amountForMinutes(rates[mode]!, minutes).toLocaleString('ko-KR')}원</b></span>
        )}
        <span className="inline-flex items-center gap-1.5"><Users className="h-4 w-4 text-primary" /> {chosen.length > 0 ? chosen.map((p) => p.name).join(' · ') : <span className="text-destructive">참가자 미선택</span>} {chosen.length > 0 && <b>({chosen.length}명)</b>}</span>
        <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 text-primary" /> {place.trim() || <span className="text-muted-foreground">장소 미입력</span>}</span>
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
          취소
        </Button>
        <Button onClick={submit} disabled={pending}>
          {pending ? '등록 중…' : isPlan ? '예정 등록' : '회차 등록'}
        </Button>
      </div>
    </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
