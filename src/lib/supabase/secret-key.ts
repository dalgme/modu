/**
 * 서버 전용 Supabase 비밀 키 (RLS 우회). 새 secret 키가 있으면 그것을, 없으면 예전 service_role 키를 쓴다.
 * 되돌리기 = SUPABASE_SECRET_KEY 를 지우고 재배포 (예전 키 변수는 그대로 둔다).
 *
 * ⚠️ 'use client' 파일에서 import 금지. 미들웨어(Edge)에서도 쓰이므로 Node 전용 모듈을 import 하지 않는다.
 */
export function supabaseSecretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
}

/**
 * supabase-js 없이 REST 를 직접 부를 때의 인증 헤더.
 * 새 키는 JWT 가 아니라서 `Authorization: Bearer` 로 보내면 안 된다 — apikey 헤더로만 보낸다.
 */
export function supabaseKeyHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, authorization: `Bearer ${key}` };
}
