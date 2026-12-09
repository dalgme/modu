/**
 * 다른 라운드로 멘티를 추가·승계할 때 새 케이스로 옮기지 않는 멘티 프로필 값 (2026-12-09).
 * 순위·희망 멘토·희망분야는 라운드마다 새로 받는다(2기 2라운드는 수요조사를 새로 함) — 라운드 칩 추가(addMenteeRoundAction)와
 * 승계(succeedCases)가 같은 값을 쓴다.
 */
export const ROUND_SPECIFIC_PROFILE_RESET = { rank: null, preferred_mentor: null, needs: [] as string[] } as const;
