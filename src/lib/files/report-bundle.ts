import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAllIn } from '@/lib/supabase/paginate';
import { safeFileName } from '@/lib/http/download';
import { buildDownloadName } from '@/lib/files/download-name-rule';
import { reportDocKey } from '@/lib/data/rounds';
import { observationRequiredMap } from '@/lib/workflow/observation-required';
import { kstYmd } from '@/lib/utils/kst';
import { convertedPdfMap } from '@/lib/converter/data';
import { isHwpFile } from '@/lib/converter/schedule-rule';
import { toPdfName } from '@/lib/files/report-bundle-shared';

/**
 * 컨설팅 보고서·관찰의견서 묶음 다운로드 목록 (2026-09-30).
 * 서버는 **파일 목록(ZIP 안 경로 + 짧은 서명 URL)** 만 만들고, 브라우저가 파일을 받아 ZIP 으로 묶는다
 * (Vercel 함수 응답 4.5MB 한도·60초 제한을 피하기 위해 — 라운드 전체는 수백 MB 가 될 수 있다).
 *  - case   (②) : "멘토명-멘티명/" 아래 그 멘토의 회차 보고서 + 멘티 관찰의견서 (mentorId 지정 시 그 멘토 회차만)
 *  - mentor (③) : "멘토명/멘티명/" — 그 멘토가 배정됐거나 회차를 진행한 멘티 전부
 *  - group  (④) : "라운드명/멘토명/멘티명/" — 그 라운드(사업그룹)의 멘티 전부
 * 회차 보고서의 멘토 폴더 = 그 회차를 진행한 멘토(멘토 교체 시 나뉨). 관찰의견서 = 올린 멘토, 모르면 마지막 멘토.
 */
/** cases = 화면에서 고른 여러 멘티(케이스) — 운영사·발주처만, `ids` 로 넘긴다 (2026-12-09) */
export type BundleScope = 'case' | 'mentor' | 'group' | 'cases';

/** 선택 멘티 묶음 최대 인원 */
export const BUNDLE_MAX_CASES = 200;

export interface BundleFile {
  path: string;
  url: string;
  /** (2026-12-05) 한글 원본 — 브라우저가 PDF 로 바꿔 path(.pdf)에 넣는다. 실패하면 원본을 표시 이름으로 */
  hwp?: 'hwp' | 'hwpx';
}

export interface BundleManifest {
  zipName: string;
  files: BundleFile[];
  /** 보고서가 아직 없는 멘티(폴더만 없는 경우) 수 — 안내용 */
  emptyCases: number;
}

const clean = (s: string | null | undefined, fallback: string) => safeFileName((s ?? '').trim() || fallback, 60);

interface CaseRow {
  id: string;
  owner_name: string;
  support_type_id: string;
  program_id: string;
}

export async function buildReportBundle(input: {
  programId: string;
  scope: BundleScope;
  /** case = 케이스 id · mentor = 멘토 id · group = 사업그룹 id */
  id: string;
  /** case 범위에서 특정 멘토 회차만 */
  mentorId?: string | null;
  /** cases 범위의 케이스 id 목록 */
  ids?: string[];
}): Promise<{ ok: true; manifest: BundleManifest } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data: program } = await admin.from('programs').select('name').eq('id', input.programId).maybeSingle();
  if (!program) return { ok: false, error: '행사를 찾을 수 없습니다.' };

  // 1) 대상 케이스
  let cases: CaseRow[] = [];
  let groupName = '';
  if (input.scope === 'case') {
    const { data } = await admin.from('cases').select('id, owner_name, support_type_id, program_id').eq('id', input.id).maybeSingle();
    if (!data || data.program_id !== input.programId) return { ok: false, error: '케이스를 찾을 수 없습니다.' };
    cases = [data];
  } else if (input.scope === 'cases') {
    const ids = Array.from(new Set(input.ids ?? [])).slice(0, BUNDLE_MAX_CASES);
    cases = (await fetchAllIn<CaseRow>(ids, (chunk, from, to) => admin.from('cases').select('id, owner_name, support_type_id, program_id').in('id', chunk).range(from, to))).filter((c) => c.program_id === input.programId);
  } else if (input.scope === 'mentor') {
    const [assigns, logs] = await Promise.all([
      admin.from('mentor_assignments').select('case_id').eq('mentor_id', input.id),
      admin.from('mentoring_logs').select('case_id').eq('mentor_id', input.id),
    ]);
    const ids = Array.from(new Set([...(assigns.data ?? []), ...(logs.data ?? [])].map((r) => r.case_id)));
    cases = (await fetchAllIn<CaseRow>(ids, (chunk, from, to) => admin.from('cases').select('id, owner_name, support_type_id, program_id').in('id', chunk).range(from, to))).filter((c) => c.program_id === input.programId);
  } else {
    const { data: g } = await admin.from('support_types').select('id, name, program_id').eq('id', input.id).maybeSingle();
    if (!g || g.program_id !== input.programId) return { ok: false, error: '라운드(사업그룹)를 찾을 수 없습니다.' };
    groupName = g.name;
    const { data } = await admin.from('cases').select('id, owner_name, support_type_id, program_id').eq('program_id', input.programId).eq('support_type_id', g.id);
    cases = data ?? [];
  }
  if (cases.length === 0) return { ok: false, error: '대상 멘티가 없습니다.' };
  const caseIds = cases.map((c) => c.id);

  // 2) 회차·보고서·관찰의견서·멘토 이름
  const [logs, docs, assigns] = await Promise.all([
    fetchAllIn<{ id: string; case_id: string; round_no: number; mentor_id: string }>(caseIds, (chunk, from, to) =>
      admin.from('mentoring_logs').select('id, case_id, round_no, mentor_id').in('case_id', chunk).not('report_registered_at', 'is', null).range(from, to),
    ),
    fetchAllIn<{ id: string; case_id: string; doc_key: string; doc_name: string; storage_path: string; mime_type: string | null; uploaded_by: string | null }>(caseIds, (chunk, from, to) =>
      admin.from('documents').select('id, case_id, doc_key, doc_name, storage_path, mime_type, uploaded_by').in('case_id', chunk).or('doc_key.like.mentoring_report:%,doc_key.eq.observation_report').range(from, to),
    ),
    fetchAllIn<{ case_id: string; mentor_id: string; is_active: boolean; assigned_at: string }>(caseIds, (chunk, from, to) =>
      admin.from('mentor_assignments').select('case_id, mentor_id, is_active, assigned_at').in('case_id', chunk).range(from, to),
    ),
  ]);
  const mentorIds = Array.from(new Set([...logs.map((l) => l.mentor_id), ...assigns.map((a) => a.mentor_id)]));
  const users = await fetchAllIn<{ id: string; name: string }>(mentorIds, (chunk, from, to) => admin.from('users').select('id, name').in('id', chunk).range(from, to));
  const mentorName = new Map(users.map((u) => [u.id, u.name]));
  const obsRequired = await observationRequiredMap(cases.map((c) => c.support_type_id));
  // (2026-12-05) 한글 보고서·관찰의견서는 PDF 로 — 운영사 PC 변환본(P77)이 있으면 그 PDF, 없으면 브라우저가 변환
  const converted = await convertedPdfMap(docs);
  const reportByLog = new Map(docs.filter((d) => d.doc_key.startsWith('mentoring_report:')).map((d) => [d.doc_key, d]));
  const obsByCase = new Map(docs.filter((d) => d.doc_key === 'observation_report').map((d) => [d.case_id, d]));
  const logsByCase = new Map<string, typeof logs>();
  for (const l of logs) (logsByCase.get(l.case_id) ?? logsByCase.set(l.case_id, []).get(l.case_id)!).push(l);
  /** 케이스의 마지막(활성 우선) 멘토 */
  const lastMentor = new Map<string, string>();
  for (const a of [...assigns].sort((x, y) => Number(x.is_active) - Number(y.is_active) || (x.assigned_at ?? '').localeCompare(y.assigned_at ?? ''))) lastMentor.set(a.case_id, a.mentor_id);

  // 동명이인 멘티 폴더 구분
  const nameCount = new Map<string, number>();
  for (const c of cases) nameCount.set(c.owner_name, (nameCount.get(c.owner_name) ?? 0) + 1);
  const menteeFolder = (c: CaseRow) => clean(nameCount.get(c.owner_name)! > 1 ? `${c.owner_name}_${c.id.slice(0, 4)}` : c.owner_name, '멘티');

  // 3) ZIP 안 경로
  const wanted: { path: string; storagePath: string; hwp?: 'hwp' | 'hwpx' }[] = [];
  const used = new Set<string>();
  const push = (dir: string, rawName: string, doc: { id: string; doc_name: string; storage_path: string; mime_type: string | null }) => {
    const pdfPath = converted.get(doc.id);
    const hwp = pdfPath ? null : isHwpFile(doc.doc_name || doc.storage_path, doc.mime_type) ?? isHwpFile(doc.storage_path);
    const fileName = pdfPath || hwp ? toPdfName(rawName) : rawName;
    const storagePath = pdfPath ?? doc.storage_path;
    let p = `${dir}/${safeFileName(fileName, 120)}`;
    for (let i = 2; used.has(p); i += 1) {
      const dot = p.lastIndexOf('.');
      p = dot > p.lastIndexOf('/') ? `${p.slice(0, dot)} (${i})${p.slice(dot)}` : `${p} (${i})`;
    }
    used.add(p);
    wanted.push({ path: p, storagePath, ...(hwp ? { hwp } : {}) });
  };
  const dirFor = (c: CaseRow, mentorId: string) => {
    const m = clean(mentorName.get(mentorId), '멘토');
    const mentee = menteeFolder(c);
    if (input.scope === 'case' || input.scope === 'cases') return `${m}-${mentee}`;
    if (input.scope === 'mentor') return `${m}/${mentee}`;
    return `${clean(groupName, '라운드')}/${m}/${mentee}`;
  };

  let emptyCases = 0;
  for (const c of [...cases].sort((a, b) => a.owner_name.localeCompare(b.owner_name, 'ko'))) {
    let added = 0;
    for (const l of (logsByCase.get(c.id) ?? []).sort((a, b) => a.round_no - b.round_no)) {
      if (input.scope === 'mentor' && l.mentor_id !== input.id) continue;
      if (input.scope === 'case' && input.mentorId && l.mentor_id !== input.mentorId) continue;
      const d = reportByLog.get(reportDocKey(l.id));
      if (!d) continue;
      // 파일명 규칙 = roundReportTitle (2026-11-10: 관찰의견서 라운드면 "…및 관찰 의견서(…)_N회차", 아니면 "책임멘토 멘토링 보고서(…)_N회차")
      push(dirFor(c, l.mentor_id), buildDownloadName({ docKey: `mentoring_report:${l.id}`, sourceName: d.doc_name || d.storage_path, menteeName: c.owner_name, mentorName: mentorName.get(l.mentor_id) ?? null, roundNo: l.round_no, observationRequired: obsRequired.get(c.support_type_id) ?? true }), d);
      added += 1;
    }
    const obs = obsByCase.get(c.id);
    const obsMentor = obs?.uploaded_by && mentorName.has(obs.uploaded_by) ? obs.uploaded_by : lastMentor.get(c.id) ?? null;
    // 관찰의견서를 내지 않는 라운드는 ZIP 에 관찰의견서를 넣지 않는다 (2026-12-21)
    const obsWanted = (obsRequired.get(c.support_type_id) ?? true) && obs && obsMentor && (input.scope !== 'mentor' || obsMentor === input.id) && (input.scope !== 'case' || !input.mentorId || obsMentor === input.mentorId);
    if (obs && obsMentor && obsWanted) {
      push(dirFor(c, obsMentor), buildDownloadName({ docKey: 'observation_report', sourceName: obs.doc_name || obs.storage_path, menteeName: c.owner_name, mentorName: mentorName.get(obsMentor) ?? null }), obs);
      added += 1;
    }
    if (added === 0) emptyCases += 1;
  }
  if (wanted.length === 0) return { ok: false, error: '아직 올라온 보고서·관찰의견서가 없습니다.' };

  // 4) 서명 URL (1시간 — 한글 변환까지 하면 라운드 전체는 수십 분이 걸릴 수 있다) — 100개씩
  const files: BundleFile[] = [];
  for (let i = 0; i < wanted.length; i += 100) {
    const chunk = wanted.slice(i, i + 100);
    const { data, error } = await admin.storage.from('documents').createSignedUrls(chunk.map((w) => w.storagePath), 3600);
    if (error) return { ok: false, error: `파일 주소를 만들지 못했습니다: ${error.message}` };
    chunk.forEach((w, idx) => {
      const url = data?.[idx]?.signedUrl;
      if (url) files.push({ path: w.path, url, ...(w.hwp ? { hwp: w.hwp } : {}) });
    });
  }

  // 5) ZIP 이름
  const today = kstYmd(new Date());
  const c0 = cases[0]!;
  const zipBase =
    input.scope === 'case'
      ? `${input.mentorId ? `${clean(mentorName.get(input.mentorId), '멘토')}-` : lastMentor.get(c0.id) ? `${clean(mentorName.get(lastMentor.get(c0.id)!), '멘토')}-` : ''}${menteeFolder(c0)}_컨설팅보고서`
      : input.scope === 'cases'
        ? `${clean(program.name, '행사')}_선택멘티${cases.length}명_컨설팅보고서`
      : input.scope === 'mentor'
        ? `${clean(mentorName.get(input.id), '멘토')}_담당멘티_컨설팅보고서`
        : `${clean(program.name, '행사')}_${clean(groupName, '라운드')}_컨설팅보고서`;
  return { ok: true, manifest: { zipName: safeFileName(`${zipBase}_${today}.zip`), files, emptyCases } };
}
