import { createClient as createSupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';
import { noStoreFetch } from '@/lib/supabase/no-store-fetch';
import { supabaseSecretKey } from '@/lib/supabase/secret-key';

/**
 * 비밀 키(secret, 없으면 예전 service_role)를 사용하는 관리자 전용 클라이언트 (RLS 우회).
 *
 * ⚠️ 서버 전용. 절대 클라이언트 번들에 포함되면 안 된다.
 * 관리자 계정 발급, 초대 링크 생성 등 특권 작업에만 사용한다.
 * 이 모듈을 'use client' 파일에서 import 하면 안 된다.
 */
export function createAdminClient() {
  const secretKey = supabaseSecretKey();
  if (!secretKey) {
    throw new Error('SUPABASE_SECRET_KEY(또는 예전 SUPABASE_SERVICE_ROLE_KEY) 환경변수가 설정되지 않았습니다.');
  }

  return createSupabaseClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    // 조회 결과를 Next.js 데이터 캐시에 담지 않는다 — 방금 바뀐 행을 예전 값으로 읽는 장애 방지 (no-store-fetch.ts)
    global: { fetch: noStoreFetch },
  });
}
