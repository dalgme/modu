/**
 * 브라우저까지 나가는 Supabase 공개 키 (RLS 적용). 새 publishable 키가 있으면 그것을, 없으면 예전 anon 키를 쓴다.
 *
 * Supabase 가 예전 anon·service_role 키를 2027년 초에 없앨 예정이라 두 방식을 모두 받는다.
 * 되돌리기 = NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY 를 지우고 재배포 (예전 키 변수는 그대로 둔다).
 *
 * `process.env.NEXT_PUBLIC_*` 는 빌드 때 글자 그대로 치환되므로 이름을 변수로 바꿔 읽지 말 것.
 */
export function supabasePublicKey(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
}
