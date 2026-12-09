import { NextlabCaseDetail } from '../../cases/[id]/case-detail-view';

export const maxDuration = 60;

/** (2026-12-09) 검수 전용 케이스 화면 — 멘토 배정·매칭 추천·멘티 정보·팀 정보를 빼고 검수 패널 → 회차 보고서·관찰의견서 순으로 */
export default async function Page({ params }: { params: { id: string } }) {
  return <NextlabCaseDetail id={params.id} mode="review" />;
}
