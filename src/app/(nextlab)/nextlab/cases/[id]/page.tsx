import { NextlabCaseDetail } from './case-detail-view';

export const maxDuration = 60;

export default async function Page({ params }: { params: { id: string } }) {
  return <NextlabCaseDetail id={params.id} mode="full" />;
}
