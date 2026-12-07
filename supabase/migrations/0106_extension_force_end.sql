-- (2026-12-07) 라운드 연장(예: 1기 3라운드) 강제종료 — 추가 시간을 쓰지 않겠다고 한 선정자를 검수·정산 없이 끝낸다.
--  선정 기록(extension_selected_at)은 그대로 두고 종료 시각·처리자·메모만 남겨 "2라운드까지 이력 + 3라운드 강제종료"를 모두 보존한다.
--  종료된 케이스는 추가 회차 칸·총 시간 상한이 사라지고(기본 회차로 복귀), 2라운드 정산 상태에 맞는 단계로 되돌린다.
alter table public.cases
  add column if not exists extension_ended_at timestamptz,
  add column if not exists extension_ended_by uuid references public.users(id) on delete set null,
  add column if not exists extension_end_note text;

comment on column public.cases.extension_ended_at is '라운드 연장(예: 1기 3라운드) 강제종료 시각 — 선정 기록은 유지, 추가 시간은 쓰지 않고 종료';
comment on column public.cases.extension_end_note is '라운드 연장 강제종료 메모(사유)';
