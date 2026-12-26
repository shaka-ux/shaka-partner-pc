import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAFETY, SafetyError, AnomalyError, ANOMALY_LABEL, CHANNEL_ALIAS,
  effectiveLimit, channelAliasOf, kstParts, isQuietHours, assertNotQuietHours, assertDailyLimits,
  randomWaitMs, randomBetween, windowState, assertSafeBrowserLaunch, resolveProfileDir,
  classifyAnomaly, assertNoAnomaly,
} from '../src/safety.mjs';

// ── 5대 안전장치 상수 — 바꿀 수 없다 ──────────────────────────────────────────
test('S1 상수 하드코딩 — 매체별 1편(네이버 블로그·티스토리) · 합계 2 · 15~60분 대기 · 심야 23~08 · 전용 프로필 · 이상 신호 1회 중단', () => {
  assert.deepEqual(SAFETY.MAX_PER_DAY_PER_CHANNEL, {naver_blog: 1, tistory: 1});
  assert.equal(SAFETY.MAX_PER_DAY_TOTAL, 2);
  assert.equal(SAFETY.WAIT_BEFORE_PUBLISH_MIN_MS, 15 * 60 * 1000);
  assert.equal(SAFETY.WAIT_BEFORE_PUBLISH_MAX_MS, 60 * 60 * 1000);
  assert.equal(SAFETY.QUIET_START_HOUR, 23);
  assert.equal(SAFETY.QUIET_END_HOUR, 8);
  assert.equal(SAFETY.CHROME_PROFILE_DIR, '~/.shaka-pc/chrome-profile');
  assert.equal(SAFETY.STOP_ON_FIRST_ANOMALY, true);
  assert.equal(SAFETY.ALLOW_HEADLESS, false);
  assert.deepEqual([...SAFETY.SYSTEM_BROWSERS], ['chrome', 'msedge']);
  // 얼려 두었다 — 실행 중에 바꿀 수 없다
  assert.equal(Object.isFrozen(SAFETY), true);
  assert.equal(Object.isFrozen(SAFETY.MAX_PER_DAY_PER_CHANNEL), true);
  assert.throws(() => { SAFETY.MAX_PER_DAY_TOTAL = 99; }, TypeError);
  assert.throws(() => { SAFETY.ALLOW_HEADLESS = true; }, TypeError);
  assert.throws(() => { SAFETY.MAX_PER_DAY_PER_CHANNEL.naver_blog = 5; }, TypeError);
  assert.throws(() => { SAFETY.SYSTEM_BROWSERS.push('firefox'); }, TypeError);
  assert.equal(SAFETY.MAX_PER_DAY_TOTAL, 2, '바꾼 뒤에도 그대로');
  assert.deepEqual([...SAFETY.SYSTEM_BROWSERS], ['chrome', 'msedge']);
});

test('S2 effectiveLimit — 설정으로는 내릴 수만 있다(절대 못 올림) · 서버 채널 키와 안전 이름을 같이 본다', () => {
  assert.equal(effectiveLimit('naver_blog'), 1);
  assert.equal(effectiveLimit('blog'), 1);
  assert.equal(effectiveLimit('tistory'), 1);
  assert.equal(effectiveLimit('naver_blog', 5), 1, '올리려 해도 1');
  assert.equal(effectiveLimit('blog', 99), 1);
  assert.equal(effectiveLimit('tistory', 0), 0, '0 은 내리는 쪽');
  assert.equal(effectiveLimit('tistory', -3), 1, '이상한 값이면 하드 상한');
  assert.equal(effectiveLimit('tistory', 'abc'), 1);
  assert.equal(effectiveLimit('insta'), 0, '안전장치 채널이 아닌 곳은 0');
  assert.equal(effectiveLimit(''), 0);
  assert.equal(channelAliasOf('blog'), 'naver_blog');
  assert.equal(channelAliasOf('naver_blog'), 'naver_blog');
  assert.equal(channelAliasOf('tistory'), 'tistory');
  assert.equal(channelAliasOf('wordpress'), null);
  assert.deepEqual(Object.keys(CHANNEL_ALIAS).sort(), ['blog', 'naver_blog', 'tistory']);
});

test('S3 assertDailyLimits — 매체 1편 · 하루 2편 · 모르는 곳', () => {
  assert.deepEqual(assertDailyLimits({channel: 'naver_blog', countToday: 0, totalToday: 0}), {ok: true, limit: 1});
  assert.throws(() => assertDailyLimits({channel: 'naver_blog', countToday: 1, totalToday: 1}), (e) => e instanceof SafetyError && e.code === 'daily_limit');
  assert.throws(() => assertDailyLimits({channel: 'tistory', countToday: 1, totalToday: 1}), (e) => e.code === 'daily_limit');
  assert.throws(() => assertDailyLimits({channel: 'tistory', countToday: 0, totalToday: 2}), (e) => e.code === 'daily_total');
  assert.throws(() => assertDailyLimits({channel: 'insta', countToday: 0, totalToday: 0}), (e) => e.code === 'unknown_channel');
  // 설정 값이 작으면 그 값이 상한
  assert.throws(() => assertDailyLimits({channel: 'tistory', countToday: 0, totalToday: 0, requestedLimit: 0}), (e) => e.code === 'daily_limit');
});

test('S4 심야 금지 — 23:00~07:59 (KST) 은 올리지 않는다 · 08:00~22:59 만', () => {
  assert.equal(isQuietHours(new Date('2026-12-27T23:00:00+09:00')), true, '23:00');
  assert.equal(isQuietHours(new Date('2026-12-27T23:59:00+09:00')), true);
  assert.equal(isQuietHours(new Date('2026-12-28T00:30:00+09:00')), true);
  assert.equal(isQuietHours(new Date('2026-12-28T07:59:00+09:00')), true, '07:59');
  assert.equal(isQuietHours(new Date('2026-12-28T08:00:00+09:00')), false, '08:00');
  assert.equal(isQuietHours(new Date('2026-12-27T22:59:00+09:00')), false, '22:59');
  // UTC 로 적어도 KST 로 판정한다
  assert.equal(isQuietHours(new Date('2026-12-27T14:30:00Z')), true, 'UTC 14:30 = KST 23:30');
  assert.equal(isQuietHours(new Date('2026-12-27T00:30:00Z')), false, 'UTC 00:30 = KST 09:30');
  assert.throws(() => assertNotQuietHours(new Date('2026-12-27T23:10:00+09:00')), (e) => e instanceof SafetyError && e.code === 'quiet_hours');
  assert.equal(assertNotQuietHours(new Date('2026-12-27T09:00:00+09:00')), true);
  assert.equal(kstParts(new Date('2026-12-27T14:30:00Z')).day, '2026-12-27');
});

test('S5 랜덤 대기 — 발행 전 15~60분 · 동작 사이 0.4~1.2초', () => {
  const MIN = 15 * 60 * 1000, MAX = 60 * 60 * 1000;
  assert.equal(randomWaitMs(() => 0), MIN);
  assert.ok(randomWaitMs(() => 0.5) >= MIN + Math.floor(0.49 * (MAX - MIN)));
  for (const r of [0, 0.01, 0.25, 0.5, 0.75, 0.99, 0.999999, 1, 5, -1, NaN]) {
    const v = randomWaitMs(() => r);
    assert.ok(v >= MIN && v <= MAX, `rng ${r} → ${v}`);
  }
  assert.ok(randomWaitMs(() => 1) >= MAX - 60_000 && randomWaitMs(() => 1) <= MAX, '1 이어도 60분을 넘지 않는다');
  for (const r of [0, 0.5, 0.999999]) {
    const v = randomBetween(SAFETY.BETWEEN_ACTION_MIN_MS, SAFETY.BETWEEN_ACTION_MAX_MS, () => r);
    assert.ok(v >= SAFETY.BETWEEN_ACTION_MIN_MS && v <= SAFETY.BETWEEN_ACTION_MAX_MS, `between ${v}`);
  }
});

test('S6 windowState — 권장 시간대 창: 시작 전 wait(clock 까지) · 안이면 go · 끝을 지나면 skip', () => {
  const win = {start: '08:00', end: '10:00', clock: '08:42', label: '08:42 (08:00~10:00)'};
  assert.equal(windowState(win, new Date('2026-12-27T07:30:00+09:00')).state, 'wait');
  assert.equal(windowState(win, new Date('2026-12-27T07:30:00+09:00')).waitMs, 72 * 60 * 1000);
  assert.equal(windowState(win, new Date('2026-12-27T08:50:00+09:00')).state, 'go');
  assert.equal(windowState(win, new Date('2026-12-27T10:00:00+09:00')).state, 'skip');
  assert.equal(windowState(win, new Date('2026-12-27T15:00:00+09:00')).state, 'skip');
  assert.equal(windowState(null, new Date('2026-12-27T15:00:00+09:00')).state, 'go', '창이 없으면 막지 않는다');
});

test('S7 전용 로컬 크롬 프로필 · 헤드리스 금지 · 내 PC 일반 브라우저만', () => {
  assert.equal(resolveProfileDir('/home/u'), '/home/u/.shaka-pc/chrome-profile');
  assert.equal(resolveProfileDir('C:\\Users\\u'), 'C:\\Users\\u/.shaka-pc/chrome-profile');
  assert.ok(SAFETY.CHROME_PROFILE_DIR.endsWith('.shaka-pc/chrome-profile'));
  assert.throws(() => assertSafeBrowserLaunch({headless: true, browser: 'chrome'}), (e) => e instanceof SafetyError && e.code === 'headless_forbidden');
  assert.throws(() => assertSafeBrowserLaunch({headless: false, browser: 'firefox'}), (e) => e.code === 'browser_forbidden');
  assert.equal(assertSafeBrowserLaunch({headless: false, browser: 'chrome'}), true);
  assert.equal(assertSafeBrowserLaunch({headless: false, browser: 'msedge'}), true);
});

test('S8 이상 신호 판정 — 캡차 · 보호조치 · 로그인 풀림 → 1회 즉시 중단(AnomalyError)', () => {
  assert.equal(classifyAnomaly({url: 'https://blog.naver.com/x/12345', text: '이용약관 개인정보처리방침'}), null);
  assert.equal(classifyAnomaly({url: 'https://blog.naver.com/x/12345', text: '로봇이 아닙니다. 보안문자를 입력하세요.'}), 'captcha_needed');
  assert.equal(classifyAnomaly({url: 'https://nid.naver.com/nidlogin.login?mode=form', text: '네이버 로그인'}), 'login_expired');
  assert.equal(classifyAnomaly({url: 'https://blog.naver.com/x', text: '비정상적인 접근이 감지되어 보호조치 중입니다.'}), 'protected');
  assert.equal(classifyAnomaly({url: 'https://www.tistory.com/auth/login', text: '카카오 로그인'}), 'login_expired');
  assert.equal(classifyAnomaly({url: 'https://blog.naver.com/x', text: '로그인이 필요합니다.'}), 'login_expired');
  assert.equal(classifyAnomaly({}), null);
  // 캡차가 보호조치보다 우선 · 캡차 문구가 로그인 화면에 떠도 캡차
  assert.equal(classifyAnomaly({url: 'https://nid.naver.com/nidlogin.login', text: '로봇 확인이 필요합니다'}), 'captcha_needed');
  assert.throws(() => assertNoAnomaly({url: 'https://blog.naver.com/x', text: '로봇이 아닙니다'}), (e) => e instanceof AnomalyError && e.type === 'captcha_needed');
  assert.equal(assertNoAnomaly({url: 'https://blog.naver.com/x', text: '정상 글'}), true);
  assert.equal(ANOMALY_LABEL.captcha_needed, '로봇 확인이 떴어요');
  assert.equal(ANOMALY_LABEL.login_expired, '로그인이 풀렸어요');
  assert.ok(ANOMALY_LABEL.protected.includes('보호조치'));
});
