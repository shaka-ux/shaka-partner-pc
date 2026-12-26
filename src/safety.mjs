// ─────────────────────────────────────────────────────────────────────────────
// 샤카 파트너즈 PC 자동 올리기 — 5대 안전장치 (하드코딩 · 바꿀 수 없음)
//
//   이 파일의 숫자는 설정·명령줄·환경변수로 **올릴 수 없다**. 내리는 쪽(더 적게)만 허용한다.
//   1) 매체별 하루 1편 상한 — 네이버 블로그 1 · 티스토리 1 (하루 합계 2)
//   2) 발행 전 15~60분 랜덤 대기
//   3) 23:00~07:59 (KST) 에는 절대 올리지 않는다
//   4) 전용 로컬 Chrome 프로필만 사용 (~/.shaka-pc/chrome-profile) · 헤드리스 금지
//   5) 이상 신호(캡차 · 보호조치 · 로그인 풀림 · 요소 변경) 1회 → 즉시 중단 · 재시도 0
// ─────────────────────────────────────────────────────────────────────────────

export const SAFETY = Object.freeze({
  /** 매체별 하루 상한 — 화면·서버와 같은 값. */
  MAX_PER_DAY_PER_CHANNEL: Object.freeze({naver_blog: 1, tistory: 1}),
  /** 하루 합계 상한. */
  MAX_PER_DAY_TOTAL: 2,
  /** 발행 직전 랜덤 대기 (15~60분). */
  WAIT_BEFORE_PUBLISH_MIN_MS: 15 * 60 * 1000,
  WAIT_BEFORE_PUBLISH_MAX_MS: 60 * 60 * 1000,
  /** 이 시간대(KST 시)에는 올리지 않는다: 23:00 ~ 07:59. */
  QUIET_START_HOUR: 23,
  QUIET_END_HOUR: 8,
  /** 전용 로컬 Chrome 프로필 — 기본 Chrome 프로필은 건드리지 않는다. */
  CHROME_PROFILE_DIR: '~/.shaka-pc/chrome-profile',
  /** 이상 신호 1회 → 즉시 중단 · 재시도 0. */
  STOP_ON_FIRST_ANOMALY: true,
  /** 헤드리스 절대 금지. */
  ALLOW_HEADLESS: false,
  /** 내 PC 에 설치된 일반 브라우저만 쓴다. */
  SYSTEM_BROWSERS: Object.freeze(['chrome', 'msedge']),
  /** 동작 사이 랜덤 지연 (사람 같은 속도). */
  BETWEEN_ACTION_MIN_MS: 400,
  BETWEEN_ACTION_MAX_MS: 1200,
});

/** 서버 channelKey → 안전장치 채널 이름. */
export const CHANNEL_ALIAS = Object.freeze({blog: 'naver_blog', naver_blog: 'naver_blog', tistory: 'tistory'});
export const channelAliasOf = (channel) => CHANNEL_ALIAS[String(channel ?? '')] ?? null;

export class SafetyError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = 'SafetyError';
    this.code = code;
  }
}

export class AnomalyError extends Error {
  constructor(type, note, url) {
    super('이상 신호: ' + type);
    this.name = 'AnomalyError';
    this.type = type;
    this.note = note ?? null;
    this.url = url ?? null;
  }
}

/**
 * 매체별 하루 상한 중 실제로 쓸 값 — 설정이 더 작으면 설정, 크면 하드 상한(절대 못 올림).
 */
export function effectiveLimit(channel, requested) {
  const alias = channelAliasOf(channel);
  const hard = alias ? SAFETY.MAX_PER_DAY_PER_CHANNEL[alias] : 0;
  if (requested === undefined || requested === null || requested === '') return hard;
  const n = Math.floor(Number(requested));
  if (!Number.isFinite(n) || n < 0) return hard;
  return Math.min(n, hard);
}

/** KST 기준 시각 조각. */
export function kstParts(now = new Date()) {
  const d = new Date(new Date(now).getTime() + 9 * 3600 * 1000);
  return {hour: d.getUTCHours(), minute: d.getUTCMinutes(), day: d.toISOString().slice(0, 10)};
}

/** 23:00~07:59 (KST) 인가. */
export function isQuietHours(now = new Date()) {
  const {hour} = kstParts(now);
  return hour >= SAFETY.QUIET_START_HOUR || hour < SAFETY.QUIET_END_HOUR;
}

export function assertNotQuietHours(now = new Date()) {
  if (isQuietHours(now)) throw new SafetyError('quiet_hours', '지금은 올리지 않는 시간이에요 (23:00~07:59).');
  return true;
}

/** 매체 하루 상한 · 하루 합계 상한 검사. */
export function assertDailyLimits({channel, countToday = 0, totalToday = 0, requestedLimit} = {}) {
  const alias = channelAliasOf(channel);
  if (!alias) throw new SafetyError('unknown_channel', '알 수 없는 곳이에요: ' + String(channel));
  const limit = effectiveLimit(alias, requestedLimit);
  if (Number(countToday) >= limit) throw new SafetyError('daily_limit', '오늘 이 곳은 ' + limit + '편까지예요.');
  if (Number(totalToday) >= SAFETY.MAX_PER_DAY_TOTAL) throw new SafetyError('daily_total', '오늘은 ' + SAFETY.MAX_PER_DAY_TOTAL + '편까지예요.');
  return {ok: true, limit};
}

/** 발행 직전 랜덤 대기 ms — [15분, 60분]. */
export function randomWaitMs(rng = Math.random) {
  const min = SAFETY.WAIT_BEFORE_PUBLISH_MIN_MS;
  const max = SAFETY.WAIT_BEFORE_PUBLISH_MAX_MS;
  const r = Number(rng());
  const v = min + Math.floor((Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999999) : 0) * (max - min));
  return Math.min(max, Math.max(min, v));
}

/** 동작 사이 랜덤 지연 ms — [400, 1200]. */
export function randomBetween(min, max, rng = Math.random) {
  const r = Number(rng());
  const v = min + Math.floor((Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999999) : 0) * (max - min + 1));
  return Math.min(max, Math.max(min, v));
}

/**
 * 서버가 내려준 권장 창(window {start:'08:00', end:'10:00', clock:'08:42'})과 지금(KST) 비교.
 *   · 지금이 창 끝을 지났으면 'skip' (오늘은 쉰다)
 *   · 지금이 창 시작 전이면 'wait' — 권장 시각(clock)까지 기다린다
 *   · 그 안이면 'go'
 */
export function windowState(win, now = new Date()) {
  if (!win || typeof win !== 'object') return {state: 'go', waitMs: 0};
  const parse = (s) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const start = parse(win.start);
  const end = parse(win.end);
  const clock = parse(win.clock);
  const {hour, minute} = kstParts(now);
  const nowMin = hour * 60 + minute;
  if (end !== null && nowMin >= end) return {state: 'skip', waitMs: 0};
  if (clock !== null && nowMin < clock) {
    const diffMin = clock - nowMin;
    return {state: 'wait', waitMs: diffMin * 60 * 1000};
  }
  if (start !== null && nowMin < start) {
    return {state: 'wait', waitMs: (clock !== null ? clock - nowMin : start - nowMin) * 60 * 1000};
  }
  return {state: 'go', waitMs: 0};
}

/** 브라우저 실행 전 안전 검사 — 헤드리스 금지 · 내 PC 의 일반 브라우저만. */
export function assertSafeBrowserLaunch({headless = false, browser = 'chrome'} = {}) {
  if (headless || SAFETY.ALLOW_HEADLESS) throw new SafetyError('headless_forbidden', '헤드리스 브라우저는 쓸 수 없어요.');
  if (!SAFETY.SYSTEM_BROWSERS.includes(browser)) throw new SafetyError('browser_forbidden', 'Chrome 또는 Edge 만 쓸 수 있어요.');
  return true;
}

/** 전용 프로필 폴더 — 홈 폴더 아래 ~/.shaka-pc/chrome-profile. */
export function resolveProfileDir(homeDir) {
  return String(homeDir ?? '').replace(/[\\/]+$/, '') + '/.shaka-pc/chrome-profile';
}

// ── 이상 신호 판정 (말 그대로의 화면 글자·주소만 본다 · 쿠키는 읽지 않는다) ─────
export const ANOMALY_PATTERNS = Object.freeze({
  captcha_needed: Object.freeze([
    '로봇 확인', '로봇이 아닙니다', '자동화된 접근', '보안문자', '자동입력 방지', '캡차', 'captcha',
  ]),
  protected: Object.freeze([
    '보호조치', '비정상적인 접근', '비정상적인 이용', '이용이 제한', '일시적으로 이용이 제한', '접근이 제한되었', '운영정책 위반',
  ]),
  login_expired: Object.freeze([
    '로그인이 필요', '로그인 후 이용', '다시 로그인', '로그인 정보를 확인',
  ]),
});

/**
 * 화면 주소·보이는 글자로 이상 신호를 판정한다 → 'captcha_needed' | 'protected' | 'login_expired' | null.
 * 우선순위: 캡차 → 보호조치 → 로그인 풀림.
 */
export function classifyAnomaly({url = '', text = ''} = {}) {
  const t = String(text ?? '').replace(/\s+/g, ' ');
  const u = String(url ?? '').toLowerCase();
  const has = (words) => words.some((w) => t.includes(w));
  if (has(ANOMALY_PATTERNS.captcha_needed) || /captcha|nid\.naver\.com\/nidlogin\.login.*captcha/.test(u)) return 'captcha_needed';
  if (has(ANOMALY_PATTERNS.protected)) return 'protected';
  if (/nidlogin|accounts\.kakao\.com\/oauth\/authorize|\/auth\/login|tistory\.com\/auth\/login/.test(u)) return 'login_expired';
  if (has(ANOMALY_PATTERNS.login_expired)) return 'login_expired';
  return null;
}

/** 이상 신호면 던진다 — 1회 즉시 중단. */
export function assertNoAnomaly({url, text}) {
  const type = classifyAnomaly({url, text});
  if (type) throw new AnomalyError(type, (String(text ?? '').replace(/\s+/g, ' ').trim() || String(url ?? '')).slice(0, 200), String(url ?? ''));
  return true;
}

/** 사람이 읽는 사유 한 줄. */
export const ANOMALY_LABEL = Object.freeze({
  captcha_needed: '로봇 확인이 떴어요',
  protected: '잠시 멈췄어요 (보호조치가 떴어요)',
  login_expired: '로그인이 풀렸어요',
});
