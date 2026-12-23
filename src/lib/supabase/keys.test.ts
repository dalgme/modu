import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { supabasePublicKey } from './public-key';
import { supabaseKeyHeaders, supabaseSecretKey } from './secret-key';

const NAMES = ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const saved: Record<string, string | undefined> = {};

describe('Supabase 새 키·예전 키 겸용', () => {
  beforeEach(() => {
    for (const n of NAMES) {
      saved[n] = process.env[n];
      delete process.env[n];
    }
  });
  afterEach(() => {
    for (const n of NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });

  it('예전 키만 있으면 예전 키를 쓴다 (지금 운영 상태)', () => {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'legacy-anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'legacy-service';
    expect(supabasePublicKey()).toBe('legacy-anon');
    expect(supabaseSecretKey()).toBe('legacy-service');
  });

  it('새 키가 있으면 새 키를 쓰고, 지우면 예전 키로 돌아간다', () => {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'legacy-anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'legacy-service';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = ' sb_publishable_test\n';
    process.env.SUPABASE_SECRET_KEY = ' sb_secret_test\n';
    expect(supabasePublicKey()).toBe('sb_publishable_test');
    expect(supabaseSecretKey()).toBe('sb_secret_test');
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    process.env.SUPABASE_SECRET_KEY = '';
    expect(supabasePublicKey()).toBe('legacy-anon');
    expect(supabaseSecretKey()).toBe('legacy-service');
  });

  it('둘 다 없으면 빈 값', () => {
    expect(supabasePublicKey()).toBe('');
    expect(supabaseSecretKey()).toBe(null);
  });

  it('새 키는 Authorization 헤더로 보내지 않는다', () => {
    expect(supabaseKeyHeaders('sb_secret_test')).toEqual({ apikey: 'sb_secret_test' });
    expect(supabaseKeyHeaders('a.b.c')).toEqual({ apikey: 'a.b.c', authorization: 'Bearer a.b.c' });
  });

  it('키 환경변수는 정해진 파일에서만 읽는다 (새 코드가 예전 키를 직접 읽는 것 방지)', () => {
    const src = join(__dirname, '..', '..');
    const allowed = ['lib/supabase/public-key.ts', 'lib/supabase/secret-key.ts', 'lib/auth/cookie-signing.ts'];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts')) {
          const rel = path.slice(src.length + 1).replace(/\\/g, '/');
          if (!allowed.includes(rel) && /process\.env\.(NEXT_PUBLIC_SUPABASE_(ANON|PUBLISHABLE)|SUPABASE_(SERVICE_ROLE|SECRET))_KEY/.test(readFileSync(path, 'utf8'))) hits.push(rel);
        }
      }
    };
    walk(src);
    expect(hits).toEqual([]);
  });
});
