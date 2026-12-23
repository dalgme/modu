import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cookieSigningKeys, openCookie, signCookie } from './cookie-signing';

const NAMES = ['VIEW_AS_SECRET', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const saved: Record<string, string | undefined> = {};
const LABEL = 'modu:ctx:v1';
const JSON_BODY = '{"v":1,"u":"사용자"}';

/** 이 변경 전 코드가 만들던 쿠키 값 (context-cookie.ts 의 옛 구현 그대로) */
function oldCookie(json: string, serviceKey: string): string {
  const key = createHmac('sha256', serviceKey).update(LABEL).digest('hex');
  return `${Buffer.from(json).toString('base64url')}.${createHmac('sha256', key).update(json).digest().toString('base64url')}`;
}

describe('서명 쿠키 — Supabase 키를 바꿔도 로그인 상태가 풀리지 않는다', () => {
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

  it('새 키를 넣기 전에는 예전 코드와 똑같은 값을 만든다', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'legacy';
    expect(signCookie(JSON_BODY, LABEL)).toBe(oldCookie(JSON_BODY, 'legacy'));
  });

  it('새 키를 넣은 뒤에도 예전 키로 서명된 쿠키를 인정한다', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'legacy';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
    expect(openCookie(oldCookie(JSON_BODY, 'legacy'), LABEL)).toBe(JSON_BODY);
  });

  it('새로 심는 쿠키는 새 키로 서명해, 나중에 예전 변수를 지워도 유효하다', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'legacy';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
    const value = signCookie(JSON_BODY, LABEL)!;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(openCookie(value, LABEL)).toBe(JSON_BODY);
    expect(openCookie(oldCookie(JSON_BODY, 'legacy'), LABEL)).toBe(null);
  });

  it('조작·다른 용도·형식 오류는 거부한다', () => {
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
    const value = signCookie(JSON_BODY, LABEL)!;
    const forged = `${Buffer.from('{"v":1,"u":"다른 사람"}').toString('base64url')}.${value.split('.')[1]}`;
    expect(openCookie(forged, LABEL)).toBe(null);
    expect(openCookie(value, 'modu:mfa:v1')).toBe(null);
    for (const bad of [undefined, '', '.', 'abc', `${value}x`]) expect(openCookie(bad, LABEL)).toBe(null);
  });

  it('VIEW_AS_SECRET 이 있으면 그것만 쓰고, 아무 키도 없으면 서명하지 않는다', () => {
    expect(signCookie(JSON_BODY, LABEL)).toBe(null);
    expect(openCookie(oldCookie(JSON_BODY, 'legacy'), LABEL)).toBe(null);
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
    process.env.VIEW_AS_SECRET = 'explicit';
    expect(cookieSigningKeys(LABEL)).toEqual(['explicit']);
  });
});
