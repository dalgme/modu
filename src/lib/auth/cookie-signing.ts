import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * 서명 쿠키 3종(행사 컨텍스트·2단계 인증·대행)의 서명 키와 서명·확인.
 *
 * VIEW_AS_SECRET 이 있으면 그것만 쓴다. 없으면 Supabase 비밀 키에서 용도(label)별로 파생하는데,
 * 비밀 키를 바꾸는 순간 이미 심은 쿠키가 전부 무효가 되면 담당자는 문자 인증을, 모두는 행사 선택을 다시 해야 한다.
 * 그래서 새 키로 서명하고, 예전 키로 서명된 쿠키도 예전 변수가 남아 있는 동안은 인정한다.
 */
export function cookieSigningKeys(label: string): string[] {
  const explicit = process.env.VIEW_AS_SECRET;
  if (explicit) return [explicit];
  return [process.env.SUPABASE_SECRET_KEY?.trim(), process.env.SUPABASE_SERVICE_ROLE_KEY]
    .filter((k): k is string => !!k)
    .map((k) => createHmac('sha256', k).update(label).digest('hex'));
}

const mac = (json: string, key: string) => createHmac('sha256', key).update(json).digest('base64url');

/** `본문.서명` 형태의 쿠키 값. 서명 키가 없으면 null */
export function signCookie(json: string, label: string): string | null {
  const key = cookieSigningKeys(label)[0];
  if (!key) return null;
  return `${Buffer.from(json).toString('base64url')}.${mac(json, key)}`;
}

/** 서명이 맞으면 본문 JSON 문자열, 아니면 null */
export function openCookie(raw: string | undefined, label: string): string | null {
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const json = Buffer.from(raw.slice(0, dot), 'base64url').toString('utf8');
  const given = Buffer.from(raw.slice(dot + 1));
  for (const key of cookieSigningKeys(label)) {
    const expected = Buffer.from(mac(json, key));
    if (given.length === expected.length && timingSafeEqual(given, expected)) return json;
  }
  return null;
}
