'use server';

import { revalidatePath } from 'next/cache';

import { realRoleOrNull } from '@/lib/auth/guards';
import { contextOrNull } from '@/lib/programs/context';
import { denyUnless } from '@/lib/auth/capabilities';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAudit } from '@/lib/workflow/audit';
import { EXTENSION_REOPEN_STATUSES, extensionForceEndPlan, extensionRestoreStatus, extensionSelectBlock, extensionUsed, groupExtensionOf, hoursText, mentorChangedSinceSelection, minutesOf } from '@/lib/workflow/extension-rule';
import { rebalanceGroupSession } from '@/lib/workflow/group-mentoring';

/**
 * 라운드 연장 선정·해제 (2026-11-25) — 회원 명단 > 멘티 [정보 수정] > 라운드 선택의 "1기 3라운드" 칩.
 *  선정: 케이스에 선정 표시. 검수 이후(종결 요청·정산 대기·품의·종결)라 멘토가 회차를 더 등록할 수 없는 케이스는 '진행 중'으로 다시 열고
 *        (종결 케이스는 끝까지 담당한 멘토 배정을 되살린다) 선정 전 단계를 기록해 둔다. 이미 확정된 정산·품의는 그대로 둔다.
 *  해제: 연장분(기본 회차 칸을 넘는 회차, 또는 상한−추가 시간을 넘는 시간)을 쓰지 않았을 때만. 다시 연 케이스는 정산 상태에 맞는 단계로 되돌린다.
 *  운영사 실제 신원 + case.manage, 컨텍스트 행사 케이스만. 감사 case.extension_select / case.extension_unselect.
 */
type Result = { ok: true; message: string } | { ok: false; error: string };

export async function setCaseExtensionAction(caseId: string, selected: boolean): Promise<Result> {
  const actor = await realRoleOrNull(['nextlab']);
  if (!actor) return { ok: false, error: '운영사 담당자만 실행할 수 있습니다.' };
  const ctx = await contextOrNull(actor);
  if (!ctx) return { ok: false, error: '행사를 먼저 선택하세요.' };
  const denied = denyUnless(ctx, 'case.manage');
  if (denied) return { ok: false, error: denied };

  const admin = createAdminClient();
  const { data: row } = await admin.from('cases').select('*').eq('id', caseId).maybeSingle();
  const c = row as { id: string; program_id: string; support_type_id: string; status: string; owner_name: string; extension_selected_at?: string | null; extension_prev_status?: string | null; extension_ended_at?: string | null } | null;
  if (!c || c.program_id !== ctx.programId) return { ok: false, error: '이 행사의 케이스가 아닙니다.' };
  const { data: g } = await admin.from('support_types').select('*').eq('id', c.support_type_id).maybeSingle();
  const group = groupExtensionOf(g as never);
  if (!group.label) return { ok: false, error: '이 라운드에는 연장 선정 기능이 없습니다.' };
  const label = group.label;
  const now = new Date().toISOString();

  if (selected) {
    if (c.extension_selected_at) return { ok: true, message: `이미 ${label} 선정자입니다.` };
    const block = extensionSelectBlock(c.status);
    if (block) return { ok: false, error: block };
    const reopen = EXTENSION_REOPEN_STATUSES.includes(c.status);
    const patch: Record<string, unknown> = { extension_selected_at: now, extension_selected_by: actor.id, extension_prev_status: c.status };
    if (reopen) {
      patch.status = 'in_progress';
      patch.closed_at = null;
    }
    const { data: upd, error } = await admin.from('cases').update(patch as never).eq('id', c.id).eq('status', c.status as never).select('id');
    if (error) return { ok: false, error: `선정 저장에 실패했습니다: ${error.message}` };
    if (!upd || upd.length === 0) return { ok: false, error: '그사이 케이스 단계가 바뀌었습니다. 다시 열어 주세요.' };
    let revived: string | null = null;
    if (reopen) {
      // 종결된 케이스 = 배정이 끝나 있다 — 끝까지 담당한 멘토 배정을 되살려 멘토가 추가 회차를 등록하게 한다
      const { data: active } = await admin.from('mentor_assignments').select('id').eq('case_id', c.id).eq('is_active', true).maybeSingle();
      if (!active) {
        const { data: last } = await admin.from('mentor_assignments').select('id, mentor_id').eq('case_id', c.id).eq('end_kind', 'case_closed').order('ended_at', { ascending: false }).limit(1).maybeSingle();
        if (last) {
          await admin.from('mentor_assignments').update({ is_active: true, ended_at: null, ended_by: null, end_kind: null } as never).eq('id', last.id);
          revived = last.mentor_id;
        }
      }
      await admin.from('case_status_history').insert({ case_id: c.id, from_status: c.status as never, to_status: 'in_progress', changed_by: actor.id, note: `${label} 선정 — 추가 멘토링을 위해 다시 진행 중으로` });
    }
    await logAudit(admin, {
      actorId: actor.id,
      programId: c.program_id,
      action: 'case.extension_select',
      entityType: 'cases',
      entityId: c.id,
      metadata: { case_id: c.id, label, from_status: c.status, reopened: reopen, revived_mentor_id: revived, extra_hours: group.extraHours, total_hours: group.totalHours },
    });
    revalidatePath('/nextlab/roster');
    return {
      ok: true,
      message: `${c.owner_name} — ${label} 선정. 멘토가 추가 ${group.extraHours}시간(총 ${group.totalHours ?? '-'}시간까지) 회차를 등록할 수 있습니다.${reopen ? ' 케이스를 진행 중으로 다시 열었습니다(기존 정산·품의는 그대로).' : ''}`,
    };
  }

  // 해제
  if (!c.extension_selected_at) return { ok: true, message: `${label} 선정자가 아닙니다.` };
  if (c.extension_ended_at) return { ok: false, error: `${label} 강제종료된 멘티는 선정을 해제할 수 없습니다(이력 보존).` };
  const [{ data: logs }, { data: ext }, { data: sets }, { data: assigns }] = await Promise.all([
    admin.from('mentoring_logs').select('id, mentor_id, started_at, ended_at, settlement_id').eq('case_id', c.id),
    admin.from('round_extension_requests').select('extra_rounds').eq('case_id', c.id).eq('status', 'approved'),
    admin.from('settlements').select('status').eq('case_id', c.id).neq('status', 'canceled'),
    admin.from('mentor_assignments').select('id, mentor_id, assigned_at, ended_at, is_active, end_kind').eq('case_id', c.id),
  ]);
  const rows = logs ?? [];
  const baseRounds = Number((g as { required_rounds?: number } | null)?.required_rounds ?? 0) + (ext ?? []).reduce((s, r) => s + Number(r.extra_rounds ?? 0), 0);
  const totalMinutes = rows.reduce((s, l) => s + minutesOf(l.started_at, l.ended_at), 0);
  if (extensionUsed({ roundCount: rows.length, baseRounds, totalMinutes, group })) {
    return { ok: false, error: `${label} 추가 회차가 이미 등록돼 있어 해제할 수 없습니다(지금 ${rows.length}회 · ${hoursText(totalMinutes)}). 추가 회차를 삭제한 뒤 해제하세요.` };
  }
  // 다시 연 케이스였고 정산 안 된 회차가 없으면 정산 상태에 맞는 단계로 되돌린다
  // (진행 중으로 연 뒤 추가 회차 없이 종결 요청·보완 요청·재배정 대기(멘토 변경)로 간 경우도 같다 — 검수할 새 회차가 없어 그대로 두면 멈춘다)
  // 규칙은 강제종료와 같은 함수(extensionRestoreStatus)
  const back = rows.every((l) => l.settlement_id)
    ? extensionRestoreStatus({ prevStatus: c.extension_prev_status, status: c.status, reportedUnsettled: 0, settlementStatuses: (sets ?? []).map((s) => s.status) })
    : null;
  const patch: Record<string, unknown> = { extension_selected_at: null, extension_selected_by: null, extension_prev_status: null };
  if (back) {
    patch.status = back;
    if (back === 'closed') patch.closed_at = now;
  }
  const { data: upd, error } = await admin.from('cases').update(patch as never).eq('id', c.id).eq('status', c.status as never).select('id');
  if (error) return { ok: false, error: `해제 저장에 실패했습니다: ${error.message}` };
  if (!upd || upd.length === 0) return { ok: false, error: '그사이 케이스 단계가 바뀌었습니다. 다시 열어 주세요.' };
  if (back) {
    await restoreAssignmentsAfterExtension(admin, { caseId: c.id, selectedAt: c.extension_selected_at, back, actorId: actor.id, now, reason: `${label} 선정 해제 — 이전 멘토로 복귀`, logs: rows, assigns: assigns ?? [] });
    await admin.from('case_status_history').insert({ case_id: c.id, from_status: c.status as never, to_status: back as never, changed_by: actor.id, note: `${label} 선정 해제 — 선정 전 단계로` });
  }
  await logAudit(admin, {
    actorId: actor.id,
    programId: c.program_id,
    action: 'case.extension_unselect',
    entityType: 'cases',
    entityId: c.id,
    metadata: { case_id: c.id, label, restored_status: back },
  });
  revalidatePath('/nextlab/roster');
  return { ok: true, message: `${c.owner_name} — ${label} 선정을 해제했습니다.${back ? ' 케이스를 선정 전 단계로 되돌렸습니다.' : ''}` };
}

type Admin = ReturnType<typeof createAdminClient>;

/**
 * 선정 해제·강제종료로 단계를 되돌릴 때 멘토 배정 정리 (2026-11-26 규칙 그대로).
 * 선정 뒤 멘토를 바꿨는데 새 멘토가 아무 회차도 하지 않았다면 새 배정은 회수로 끝내고 이전 멘토 배정을 선정 전 모습으로 되돌린다.
 * 그렇지 않고 종결로 돌아가면 활성 배정을 '종결'로 끝낸다(끝까지 담당한 멘토 = 열람 유지).
 */
async function restoreAssignmentsAfterExtension(
  admin: Admin,
  input: {
    caseId: string;
    selectedAt: string | null | undefined;
    back: string;
    actorId: string;
    now: string;
    reason: string;
    logs: { mentor_id: string | null }[];
    assigns: { id: string; mentor_id: string; assigned_at: string | null; ended_at: string | null; is_active: boolean }[];
  },
): Promise<void> {
  const { caseId, selectedAt, back, actorId, now, reason, logs, assigns } = input;
  const active = assigns.find((a) => a.is_active);
  const changed = mentorChangedSinceSelection(assigns, selectedAt);
  const prior = changed
    ? assigns
        .filter((a) => !a.is_active && a.ended_at && new Date(a.ended_at).getTime() > new Date(selectedAt ?? 0).getTime() && logs.some((l) => l.mentor_id === a.mentor_id))
        .sort((x, y) => new Date(y.ended_at ?? 0).getTime() - new Date(x.ended_at ?? 0).getTime())[0]
    : undefined;
  if (changed && prior && (!active || !logs.some((l) => l.mentor_id === active.mentor_id))) {
    if (active) await admin.from('mentor_assignments').update({ is_active: false, ended_at: now, ended_by: actorId, end_kind: 'recalled', end_reason: reason } as never).eq('id', active.id);
    if (back === 'closed') await admin.from('mentor_assignments').update({ end_kind: 'case_closed' } as never).eq('id', prior.id);
    else await admin.from('mentor_assignments').update({ is_active: true, ended_at: null, ended_by: null, end_kind: null } as never).eq('id', prior.id);
  } else if (back === 'closed') {
    await admin.from('mentor_assignments').update({ is_active: false, ended_at: now, ended_by: actorId, end_kind: 'case_closed' } as never).eq('case_id', caseId).eq('is_active', true);
  }
}

/**
 * (2026-12-07) 라운드 연장(예: 1기 3라운드) 강제종료 — 추가 시간을 쓰지 않겠다고 한 선정자를 검수·정산 없이 끝낸다.
 *  - 선정 기록은 그대로 두고 extension_ended_at·처리자·메모를 남긴다(2라운드까지 이력 + 3라운드 강제종료 이력 모두 보존).
 *  - 2라운드가 끝났던 케이스는 2라운드 정산 상태에 맞는 단계(품의·지급 대기·종결)로 되돌리고 남은 예정 회차(연장분)는 지운다.
 *    새 정산·품의는 만들지 않는다(검수 없음). 2라운드 진행 중에 선정된 케이스는 단계를 그대로 두고 추가 시간만 닫는다.
 *  - 규칙 = extension-rule.ts extensionForceEndPlan (화면 버튼·서버 공용). 운영사 실제 신원 + case.manage. 감사 case.extension_force_end.
 */
export async function forceEndExtensionAction(caseId: string, note: string): Promise<Result> {
  const actor = await realRoleOrNull(['nextlab']);
  if (!actor) return { ok: false, error: '운영사 담당자만 실행할 수 있습니다.' };
  const ctx = await contextOrNull(actor);
  if (!ctx) return { ok: false, error: '행사를 먼저 선택하세요.' };
  const denied = denyUnless(ctx, 'case.manage');
  if (denied) return { ok: false, error: denied };

  const admin = createAdminClient();
  const { data: row } = await admin.from('cases').select('*').eq('id', caseId).maybeSingle();
  const c = row as { id: string; program_id: string; support_type_id: string; status: string; owner_name: string; extension_selected_at?: string | null; extension_prev_status?: string | null; extension_ended_at?: string | null } | null;
  if (!c || c.program_id !== ctx.programId) return { ok: false, error: '이 행사의 케이스가 아닙니다.' };
  const { data: g } = await admin.from('support_types').select('*').eq('id', c.support_type_id).maybeSingle();
  const group = groupExtensionOf(g as never);
  if (!group.label) return { ok: false, error: '이 라운드에는 연장 선정 기능이 없습니다.' };
  const label = group.label;
  const now = new Date().toISOString();

  const [{ data: logs }, { data: ext }, { data: sets }, { data: assigns }] = await Promise.all([
    admin.from('mentoring_logs').select('id, mentor_id, started_at, ended_at, report_registered_at, settlement_id, group_session_id').eq('case_id', c.id),
    admin.from('round_extension_requests').select('extra_rounds').eq('case_id', c.id).eq('status', 'approved'),
    admin.from('settlements').select('status').eq('case_id', c.id).neq('status', 'canceled'),
    admin.from('mentor_assignments').select('id, mentor_id, assigned_at, ended_at, is_active, end_kind').eq('case_id', c.id),
  ]);
  const rows = logs ?? [];
  const baseRounds = Number((g as { required_rounds?: number } | null)?.required_rounds ?? 0) + (ext ?? []).reduce((s, r) => s + Number(r.extra_rounds ?? 0), 0);
  const plan = extensionForceEndPlan({
    label,
    selected: !!c.extension_selected_at,
    ended: !!c.extension_ended_at,
    status: c.status,
    prevStatus: c.extension_prev_status,
    logs: rows.map((l) => ({ id: l.id, reported: !!l.report_registered_at, settled: !!l.settlement_id })),
    baseRounds,
    settlementStatuses: (sets ?? []).map((s) => s.status),
  });
  if (plan.block) return { ok: false, error: plan.block };

  const memo = note.trim().slice(0, 500) || null;
  const patch: Record<string, unknown> = { extension_ended_at: now, extension_ended_by: actor.id, extension_end_note: memo };
  if (plan.back) {
    patch.status = plan.back;
    if (plan.back === 'closed') patch.closed_at = now;
  }
  const { data: upd, error } = await admin.from('cases').update(patch as never).eq('id', c.id).eq('status', c.status as never).is('extension_ended_at', null).select('id');
  if (error) return { ok: false, error: `강제종료 저장에 실패했습니다: ${error.message}` };
  if (!upd || upd.length === 0) return { ok: false, error: '그사이 케이스 단계가 바뀌었습니다. 다시 열어 주세요.' };

  // 남은 예정 회차(연장분) 정리 — 보고서·정산 없는 회차만. 그룹멘토링 회차면 세션 대표를 다시 고른다
  const dropped = rows.filter((l) => plan.dropLogIds.includes(l.id));
  if (dropped.length > 0) {
    const { error: delErr } = await admin.from('mentoring_logs').delete().in('id', dropped.map((l) => l.id)).is('report_registered_at', null).is('settlement_id', null);
    if (delErr) console.error('[forceEndExtension] planned round delete failed:', delErr.message);
    for (const sid of Array.from(new Set(dropped.map((l) => l.group_session_id).filter(Boolean)))) await rebalanceGroupSession(sid);
  }
  if (plan.back) {
    await restoreAssignmentsAfterExtension(admin, { caseId: c.id, selectedAt: c.extension_selected_at, back: plan.back, actorId: actor.id, now, reason: `${label} 강제종료`, logs: rows.filter((l) => !plan.dropLogIds.includes(l.id)), assigns: assigns ?? [] });
    await admin.from('case_status_history').insert({ case_id: c.id, from_status: c.status as never, to_status: plan.back as never, changed_by: actor.id, note: `${label} 강제종료 — 추가 멘토링 없이 종료(검수·정산 없음)${memo ? `: ${memo}` : ''}` });
  }
  const usedMinutes = rows.filter((l) => !plan.dropLogIds.includes(l.id)).reduce((s, l) => s + minutesOf(l.started_at, l.ended_at), 0);
  await logAudit(admin, {
    actorId: actor.id,
    programId: c.program_id,
    action: 'case.extension_force_end',
    entityType: 'cases',
    entityId: c.id,
    metadata: { case_id: c.id, label, from_status: c.status, restored_status: plan.back, dropped_round_ids: plan.dropLogIds, used_hours: usedMinutes / 60, note: memo },
  });
  revalidatePath('/nextlab/review');
  revalidatePath('/nextlab/roster');
  revalidatePath(`/nextlab/cases/${c.id}`);
  const where = plan.back ? ` 케이스는 2라운드 정산 상태에 맞춰 '${plan.back === 'closed' ? '종결' : plan.back === 'settlement_batched' ? '품의 진행' : plan.back === 'settlement_pending' ? '지급 대기' : '검수 대기'}'로 돌아갔습니다.` : ' 케이스 단계는 그대로이며 추가 시간만 닫았습니다.';
  return { ok: true, message: `${c.owner_name} — ${label} 강제종료했습니다(추가 시간 미사용, 검수·정산 없음).${where}${dropped.length ? ` 남은 예정 회차 ${dropped.length}건을 지웠습니다.` : ''}` };
}
