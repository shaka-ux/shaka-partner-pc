import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, statSync, existsSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {main, COMMANDS, HELP} from '../bin/shaka-pc.mjs';
import {configPath, statePath, loadConfig, loadState} from '../src/config.mjs';
import {randomWaitMs, AnomalyError} from '../src/safety.mjs';
import {windowsTaskXml, macLaunchPlist, linuxCronLine, parseAt, validateJitter, nextRunAt, windowLabel, schedulePlan, taskXmlUtf16Bytes} from '../src/schedule.mjs';
import {publishWordpress} from '../src/adapters/wordpress.mjs';
import {normalizeNaverPostUrl, composeNaverBody, publishNaverBlog} from '../src/adapters/naver-blog.mjs';
import {normalizeTistoryPostUrl, composeTistoryBody} from '../src/adapters/tistory.mjs';
import {SELECTOR_VERSION} from '../src/selectors.mjs';

const TMP_PREFIX = 'shaka-pc-test-';
function tmpHome(t) {
  const home = mkdtempSync(join(tmpdir(), TMP_PREFIX));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  return home;
}
const TOKEN = 'pk_test_0123456789abcdefghij';
const BLOG_JOB = {
  postId: '11111111-1111-4111-8111-111111111111', channelKey: 'blog', channelLabel: '네이버 블로그',
  title: '쏘렌토 무보증 장기렌트 글', bodyText: '본문입니다. 상담 후 확정됩니다.', bodyHtml: '<p>본문입니다.</p>',
  hashtags: ['#장기렌트'], images: [{url: 'https://partner.shaka.kr/card/1.png', alt: '카드', place: '본문'}],
  trackingLink: 'https://www.shaka.kr/?raf=SHAKA01&stg=tax&exp=A&sub=blog&lk=lnk_1&pp=ABCD1234',
  writeUrl: 'https://blog.naver.com/shaka_blog?Redirect=Write', blogId: 'shaka_blog',
  window: {start: '08:00', end: '10:00', clock: '08:42', label: '08:42 (08:00~10:00)'}, expiresAt: '2026-12-30T08:00:00.000Z',
};
const JOBS_OK = {contract: 'pc-v1', serverTime: '2026-12-27T09:00:00+09:00', killSwitch: false, limits: {perChannel: 1, total: 2, usedToday: 0}, jobs: [BLOG_JOB], blocked: []};

function routerFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    let body;
    try { body = init.body ? JSON.parse(String(init.body)) : undefined; } catch { body = init.body; }
    calls.push({url: u, method, body});
    const r = (await handler(u, method, body)) || {status: 404, json: {ok: false, error: {code: 'NOT_FOUND'}}};
    const status = r.status ?? 200;
    return {ok: status >= 200 && status < 300, status, statusText: '', json: async () => r.json};
  };
  fn.calls = calls;
  return fn;
}
const pairOk = (extra) => ({status: 201, json: {ok: true, data: {token: TOKEN, agent: {id: 'a1', name: 'PC 자동화'}, partner: {code: 'SHAKA01', name: '박범상'}, ...(extra || {})}}});

async function withIo(argv, deps = {}) {
  const out = [], err = [];
  const code = await main(argv, {
    ...deps,
    stdout: (s) => out.push(String(s)),
    stderr: (s) => err.push(String(s)),
  });
  return {code, out: out.join('\n'), err: err.join('\n')};
}

async function seedPair(t, fetchImpl) {
  const home = tmpHome(t);
  const r = await withIo(['pair', '--code', 'SHAKA-7K2M', '--engine', 'chatgpt'], {home, fetchImpl});
  assert.equal(r.code, 0, r.err);
  return home;
}

// ── 도움말 · 명령 목록 ────────────────────────────────────────────────────────
test('CLI1 도움말 — 명령 8개(pair·login·run·status·pause·resume·schedule·uninstall)가 모두 보인다', async (t) => {
  const home = tmpHome(t);
  const r = await withIo(['--help'], {home});
  assert.equal(r.code, 0);
  assert.deepEqual(COMMANDS, ['pair', 'login', 'run', 'status', 'pause', 'resume', 'schedule', 'uninstall']);
  for (const c of COMMANDS) assert.ok(HELP.includes(c), c);
  assert.ok(r.out.includes('pair --code SHAKA-XXXX --engine'));
  assert.ok(r.out.includes('안전장치'));
  const unknown = await withIo(['nope'], {home});
  assert.equal(unknown.code, 1);
  assert.ok(unknown.err.includes('모르는 명령'));
});

// ── pair · config 0600 ────────────────────────────────────────────────────────
test('CLI2 pair — pickle/pair 호출(PC 자동화 · mcp · pc:chatgpt) · config 0600 · 비밀번호·쿠키 0', async (t) => {
  const home = tmpHome(t);
  const fetchImpl = routerFetch((u) => (u.includes('/api/v1/pickle/pair') ? pairOk() : null));
  const r = await withIo(['pair', '--code', 'shaka-7k2m', '--engine', 'chatgpt'], {home, fetchImpl});
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('샤카 계정 연결 완료 · 내 PC 자동화(chatgpt)'));
  assert.ok(r.out.includes('shaka-partner-pc login --channel blog'));
  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.ok(call.url.endsWith('/api/v1/pickle/pair'));
  assert.equal(call.method, 'POST');
  assert.deepEqual(call.body, {code: 'SHAKA-7K2M', agent: {name: 'PC 자동화', platform: 'mcp', version: 'pc:chatgpt'}});
  // 파일 권한 0600 · 내용에 열쇠만
  const file = configPath(home);
  assert.equal(existsSync(file), true);
  assert.equal(statSync(file).mode & 0o777, 0o600, 'config.json 은 나만 읽기(0600)');
  const saved = loadConfig(home);
  assert.equal(saved.token, TOKEN);
  assert.equal(saved.engine, 'chatgpt');
  assert.equal(saved.contract, 'pc-v1');
  assert.equal(saved.partner.code, 'SHAKA01');
  const raw = readFileSync(file, 'utf8');
  assert.equal(/password|cookie|NID_AUT|NID_SES/i.test(raw), false, '비밀번호·쿠키는 저장하지 않는다');
});

test('CLI3 pair 검증 — 코드 없음 · 코드 모양 · 모르는 엔진 → 1 로 끝난다(요청 0)', async (t) => {
  const home = tmpHome(t);
  const fetchImpl = routerFetch(() => pairOk());
  const noCode = await withIo(['pair', '--engine', 'claude'], {home, fetchImpl});
  assert.equal(noCode.code, 1);
  const bad = await withIo(['pair', '--code', 'NOPE', '--engine', 'claude'], {home, fetchImpl});
  assert.equal(bad.code, 1);
  const eng = await withIo(['pair', '--code', 'SHAKA-7K2M', '--engine', 'gemini'], {home, fetchImpl});
  assert.equal(eng.code, 1);
  assert.ok(eng.err.includes('chatgpt'));
  assert.equal(fetchImpl.calls.length, 0);
  // 서버 거절(만료 코드) → 1 · 메시지
  const expired = routerFetch(() => ({status: 401, json: {ok: false, error: {code: 'PAIRING_EXPIRED', message: '시간이 지났어요'}}}));
  const r = await withIo(['pair', '--code', 'SHAKA-7K2M', '--engine', 'claude'], {home, fetchImpl: expired});
  assert.equal(r.code, 1);
  assert.ok(r.err.includes('연결하지 못했어요'));
  assert.equal(existsSync(configPath(home)), false);
});

test('CLI4 status — 열쇠는 가려서 보여 준다 · pause/resume', async (t) => {
  const fetchedHome = tmpHome(t);
  const fetchImpl = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : null));
  const home = await seedPair(t, fetchImpl);
  void fetchedHome;
  const st = await withIo(['status'], {home});
  assert.equal(st.code, 0);
  assert.ok(st.out.includes('엔진: chatgpt'));
  assert.ok(st.out.includes('SHAKA01'));
  assert.ok(st.out.includes('예약: 매일 08:30~09:15'));
  assert.equal(st.out.includes(TOKEN), false, '열쇠 원문은 화면에 안 보인다');
  assert.ok(st.out.includes('pk_tes…ghij'), st.out);
  const p = await withIo(['pause'], {home});
  assert.equal(p.code, 0);
  assert.equal(loadState(home).paused, true);
  const st2 = await withIo(['status'], {home});
  assert.ok(st2.out.includes('일시정지 중'));
  const rs = await withIo(['resume'], {home});
  assert.equal(rs.code, 0);
  assert.equal(loadState(home).paused, false);
  // 연결 전 status
  const empty = await withIo(['status'], {home: tmpHome(t)});
  assert.ok(empty.out.includes('아직 연결 전'));
});

// ── schedule ────────────────────────────────────────────────────────────────
test('SCH1 Windows XML — RandomDelay PT45M · StartBoundary · run --scheduled / macOS plist · Linux cron', () => {
  const xml = windowsTaskXml({nodePath: 'C:\\Users\\u\\node.exe', cliPath: 'C:\\Users\\u\\app\\bin\\shaka-pc.mjs', at: '08:30', jitterMin: 45, startDate: '2026-12-28'});
  assert.ok(xml.includes('<RandomDelay>PT45M</RandomDelay>'));
  assert.ok(xml.includes('<StartBoundary>2026-12-28T08:30:00</StartBoundary>'));
  assert.ok(xml.includes('<Command>C:\\Users\\u\\node.exe</Command>'));
  assert.ok(xml.includes('run --scheduled'));
  assert.ok(xml.includes('<LogonType>InteractiveToken</LogonType>'));
  // ★ 스키마 sequence: Enabled → StartBoundary → RandomDelay → ScheduleByDay (schtasks /Create /XML 이 순서를 본다)
  assert.ok(xml.indexOf('<Enabled>true</Enabled>') < xml.indexOf('<StartBoundary>'), 'Enabled 가 StartBoundary 보다 먼저');
  assert.ok(xml.indexOf('<StartBoundary>') < xml.indexOf('<RandomDelay>'), 'StartBoundary 가 RandomDelay 보다 먼저');
  assert.ok(xml.indexOf('<RandomDelay>') < xml.indexOf('<ScheduleByDay>'), 'RandomDelay 가 ScheduleByDay 보다 먼저');
  const buf = taskXmlUtf16Bytes(xml);
  assert.deepEqual([...buf.subarray(0, 2)], [0xFF, 0xFE], 'UTF-16LE BOM');
  assert.equal(buf.subarray(2).toString('utf16le'), xml, '선언(UTF-16)과 실제 바이트가 같다');
  const plist = macLaunchPlist({nodePath: '/usr/local/bin/node', cliPath: '/Users/u/.shaka-pc/app/bin/shaka-pc.mjs', at: '08:30', jitterMin: 45, logDir: '/Users/u/.shaka-pc/logs'});
  assert.ok(plist.includes('<key>Label</key><string>kr.shaka.pc</string>'));
  assert.ok(plist.includes('<key>Hour</key><integer>8</integer><key>Minute</key><integer>30</integer>'));
  assert.ok(plist.includes('RANDOM % 2701'));
  assert.ok(plist.includes('run --scheduled'));
  assert.ok(plist.includes('/Users/u/.shaka-pc/logs/launchd.out.log'));
  const cron = linuxCronLine({nodePath: '/usr/bin/node', cliPath: '/h/app/bin/shaka-pc.mjs', at: '08:30', jitterMin: 45});
  assert.ok(cron.startsWith('30 8 * * *'));
  assert.ok(cron.includes('run --scheduled'));
  // crontab 은 % 를 줄바꿈으로 바꾼다 → 이스케이프된 \% 만 쓴다 · RANDOM 은 bash 전용 → bash -c
  assert.ok(cron.includes('\\%'), cron);
  assert.equal(cron.includes(' % '), false, '이스케이프 없는 % 가 없다');
  assert.ok(cron.includes("bash -c 'sleep $((RANDOM \\% 2701)); exec"), cron);
  // 검증 · 라벨 · 다음 실행
  assert.deepEqual(parseAt('08:30'), {hour: 8, minute: 30});
  assert.throws(() => parseAt('25:00'));
  assert.throws(() => parseAt('8'));
  assert.throws(() => validateJitter(999));
  assert.equal(windowLabel('08:30', 45), '08:30~09:15');
  assert.equal(windowLabel('23:40', 45), '23:40~00:25');
  const next = nextRunAt({at: '08:30', jitterMin: 45, now: new Date('2026-12-27T09:00:00+09:00')});
  assert.equal(new Date(new Date(next).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16), '2026-12-28T08:30');
  const same = schedulePlan({platform: 'win32', home: 'C:\\Users\\u', nodePath: 'C:\\Users\\u\\node.exe', cliPath: 'C:\\Users\\u\\app\\bin\\shaka-pc.mjs'});
  assert.equal(same.kind, 'schtasks');
  assert.ok(same.filePath.endsWith('shaka-pc-task.xml'));
  assert.equal(same.install[0][0], 'schtasks');
});

test('SCH2 schedule install/remove — plist 파일 쓰고 launchctl 부르고 다음 실행 시각을 알린다', async (t) => {
  const fetchImpl = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : u.includes('pc/heartbeat') ? {status: 200, json: {ok: true, data: {received: true}}} : null));
  const home = await seedPair(t, fetchImpl);
  const execs = [];
  const deps = {home, fetchImpl, platform: 'darwin', uid: 501, now: () => new Date('2026-12-27T08:00:00+09:00'), exec: (cmd, args) => { execs.push([cmd, ...args]); return 'ok'; }};
  const pr = await withIo(['schedule', 'print'], deps);
  assert.equal(pr.code, 0);
  assert.ok(pr.out.includes('kr.shaka.pc'));
  const r = await withIo(['schedule', 'install', '--at', '08:30'], deps);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('매일 08:30~09:15 사이에 자동 실행을 등록했어요'));
  const plistFile = join(home, 'Library', 'LaunchAgents', 'kr.shaka.pc.plist');
  assert.equal(existsSync(plistFile), true);
  assert.ok(execs.some(e => e[0] === 'launchctl' && e[1] === 'bootstrap' && e[2] === 'gui/501' && e[3] === plistFile), JSON.stringify(execs));
  const hb = fetchImpl.calls.filter(c => c.url.includes('pc/heartbeat')).pop();
  assert.ok(hb, '예약 직후 heartbeat');
  assert.ok(typeof hb.body.nextRunAt === 'string' && hb.body.nextRunAt.includes('T23:30:00'), JSON.stringify(hb.body));
  const rm = await withIo(['schedule', 'remove'], deps);
  assert.equal(rm.code, 0);
  assert.equal(existsSync(plistFile), false);
  assert.ok(execs.some(e => e[0] === 'launchctl' && e[1] === 'bootout'));
});

test('SCH3 uninstall — 예약 파일 · config · state 를 지운다', async (t) => {
  const fetchImpl = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : null));
  const home = await seedPair(t, fetchImpl);
  const execs = [];
  const deps = {home, fetchImpl, platform: 'darwin', uid: 501, exec: (cmd, args) => { execs.push([cmd, ...args]); return ''; }};
  await withIo(['schedule', 'install'], deps);
  await withIo(['pause'], deps);
  assert.equal(existsSync(configPath(home)), true);
  assert.equal(existsSync(statePath(home)), true);
  const r = await withIo(['uninstall'], deps);
  assert.equal(r.code, 0);
  // README 의 「uninstall 로 열쇠 폐기」 — 서버 pc/disconnect 를 먼저 부른다
  const disc = fetchImpl.calls.find(c => c.url.includes('/api/v1/pc/disconnect'));
  assert.ok(disc, 'pc/disconnect 호출');
  assert.equal(disc.method, 'POST');
  assert.equal(existsSync(configPath(home)), false);
  assert.equal(existsSync(statePath(home)), false);
  assert.equal(existsSync(join(home, 'Library', 'LaunchAgents', 'kr.shaka.pc.plist')), false);
  assert.ok(r.out.includes('지웠어요'));
});

test('SCH4 schedule install(win32) — 작업 XML 을 UTF-16LE(BOM) 으로 쓰고 schtasks /Create /XML 을 부른다', async (t) => {
  const fetchImpl = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : u.includes('pc/heartbeat') ? {status: 200, json: {ok: true, data: {received: true}}} : null));
  const home = await seedPair(t, fetchImpl);
  const execs = [];
  const deps = {home, fetchImpl, platform: 'win32', exec: (cmd, args) => { execs.push([cmd, ...args]); return ''; }};
  const r = await withIo(['schedule', 'install', '--at', '08:30'], deps);
  assert.equal(r.code, 0, r.err);
  const xmlFile = join(home, '.shaka-pc', 'shaka-pc-task.xml');
  assert.equal(existsSync(xmlFile), true);
  const bytes = readFileSync(xmlFile);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xFF, 0xFE], 'UTF-16LE BOM');
  const text = bytes.subarray(2).toString('utf16le');
  assert.ok(text.includes('<RandomDelay>PT45M</RandomDelay>'));
  assert.ok(text.indexOf('<Enabled>true</Enabled>') < text.indexOf('<StartBoundary>'));
  assert.ok(text.indexOf('<StartBoundary>') < text.indexOf('<RandomDelay>'));
  assert.ok(text.indexOf('<RandomDelay>') < text.indexOf('<ScheduleByDay>'));
  assert.ok(execs.some(e => e[0] === 'schtasks' && e.includes('/Create') && e.includes('/XML') && e.includes(xmlFile)), JSON.stringify(execs));
});

// ── login ────────────────────────────────────────────────────────────────────
function loginBrowser() {
  let polls = 0;
  const page = {
    _url: 'https://nid.naver.com/nidlogin.login',
    _text: '네이버 로그인',
    async goto() { this._url = 'https://nid.naver.com/nidlogin.login?url=blog'; this._text = '네이버 로그인'; },
    url() { return this._url; },
    async evaluate() {
      polls += 1;
      if (polls >= 2) { this._url = 'https://blog.naver.com/shaka_blog'; this._text = '내 블로그'; }
      return this._text;
    },
  };
  return {context: null, page, close: async () => {}};
}

test('LOGIN1 login 성공 — ok 하트비트를 보내고, 이상 신호로 멈춘 pause 를 푼다(사람이 누른 pause 는 그대로)', async (t) => {
  const fetchImpl = routerFetch((u) => {
    if (u.includes('pickle/pair')) return pairOk();
    if (u.includes('pc/jobs')) return {status: 200, json: {ok: true, data: JOBS_OK}};
    if (u.includes('pc/heartbeat')) return {status: 200, json: {ok: true, data: {received: true, alerts: []}}};
    return null;
  });
  const home = await seedPair(t, fetchImpl);
  // ① 캡차로 멈춘 상태를 만든다
  await withIo(['run'], runDeps(home, fetchImpl, {
    sleep: async () => {},
    runBrowserPublish: async () => { throw new AnomalyError('captcha_needed', '로봇 확인 화면', 'https://nid.naver.com/'); },
  }));
  assert.equal(loadState(home).paused, true);
  assert.equal(loadState(home).pausedReason, 'captcha_needed');
  fetchImpl.calls.length = 0;
  // ② login --channel blog 성공 → ok 하트비트 + 멈춤 해제
  const r = await withIo(['login', '--channel', 'blog'], {
    home, fetchImpl, platform: 'darwin', sleep: async () => {}, loginPollMs: 1, loginTimeoutMs: 2000,
    makeBrowser: async () => loginBrowser(), now: () => new Date('2026-12-27T09:00:00+09:00'),
  });
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(r.out.includes('네이버 블로그 로그인 확인 ✓'), r.out);
  const hb = fetchImpl.calls.find(c => c.url.includes('pc/heartbeat'));
  assert.ok(hb, 'ok 하트비트');
  assert.deepEqual(hb.body.channels, [{channelKey: 'blog', state: 'ok'}]);
  const st = loadState(home);
  assert.equal(st.paused, false, '이상 신호 멈춤이 풀린다');
  assert.equal(st.pausedReason, null);
  assert.ok(r.out.includes('멈춤을 풀었어요'), r.out);
  // ③ 사람이 누른 pause(resume) 는 login 이 건드리지 않는다
  await withIo(['pause'], runDeps(home, fetchImpl));
  await withIo(['login', '--channel', 'blog'], {
    home, fetchImpl, platform: 'darwin', sleep: async () => {}, loginPollMs: 1, loginTimeoutMs: 2000,
    makeBrowser: async () => loginBrowser(), now: () => new Date('2026-12-27T09:00:00+09:00'),
  });
  assert.equal(loadState(home).paused, true, '사람이 누른 pause 는 유지');
  assert.equal(loadState(home).pausedReason, 'user');
});

// ── run ─────────────────────────────────────────────────────────────────────
function runDeps(home, fetchImpl, extra = {}) {
  return {
    home, fetchImpl, platform: 'darwin',
    now: () => new Date('2026-12-27T09:00:00+09:00'),
    sleep: async () => {},
    rng: () => 0.5,
    ...extra,
  };
}

test('RUN1 --dry-run — 오늘 할 일만 보여 주고 아무것도 보내지 않는다', async (t) => {
  const fetchImpl = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : u.includes('pc/jobs') ? {status: 200, json: {ok: true, data: JOBS_OK}} : null));
  const home = await seedPair(t, fetchImpl);
  fetchImpl.calls.length = 0;
  const sleeps = [];
  let adapterCalled = false;
  const r = await withIo(['run', '--dry-run'], runDeps(home, fetchImpl, {sleep: async (ms) => sleeps.push(ms), runBrowserPublish: async () => { adapterCalled = true; return {url: 'x'}; }}));
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('[dry-run] 네이버 블로그 · 쏘렌토 무보증 장기렌트 글'), r.out);
  assert.ok(r.out.includes('사진 1장'));
  assert.ok(r.out.includes('글쓰기 주소 https://blog.naver.com/shaka_blog?Redirect=Write'));
  assert.equal(adapterCalled, false);
  assert.equal(sleeps.length, 0, '미리보기는 대기하지 않는다');
  assert.equal(fetchImpl.calls.some(c => c.url.includes('pc/event') || c.url.includes('pc/heartbeat')), false, '아무것도 보고하지 않는다');
  assert.equal(fetchImpl.calls.length, 1);
  assert.ok(fetchImpl.calls[0].url.includes('/api/v1/pc/jobs?contract=pc-v1'));
  assert.ok(fetchImpl.calls[0].url.includes('channels=blog%2Ctistory'));
});

test('RUN2 전체 — 15~60분 랜덤 대기 → 어댑터로 올림 → published · heartbeat 보고 · 둘째 실행은 하루 상한으로 2', async (t) => {
  const fetchImpl = routerFetch((u, m, b) => {
    if (u.includes('pickle/pair')) return pairOk();
    if (u.includes('pc/jobs')) return {status: 200, json: {ok: true, data: JOBS_OK}};
    if (u.includes('pc/event')) return {status: 200, json: {ok: true, data: {recorded: true, status: 'published', verified: true}}};
    if (u.includes('pc/heartbeat')) return {status: 200, json: {ok: true, data: {received: true}}};
    return null;
  });
  const home = await seedPair(t, fetchImpl);
  fetchImpl.calls.length = 0;
  const sleeps = [];
  const seen = [];
  const r = await withIo(['run'], runDeps(home, fetchImpl, {
    sleep: async (ms) => sleeps.push(ms),
    runBrowserPublish: async ({job, adapter}) => { seen.push({channelKey: job.channelKey, adapter: !!adapter.publishNaverBlog}); return {url: 'https://blog.naver.com/shaka_blog/223456789012'}; },
  }));
  assert.equal(r.code, 0, r.err);
  // ① 랜덤 대기 15~60분(정확히 randomWaitMs(0.5))
  assert.equal(sleeps.length, 1);
  assert.equal(sleeps[0], randomWaitMs(() => 0.5));
  assert.ok(sleeps[0] >= 15 * 60 * 1000 && sleeps[0] <= 60 * 60 * 1000);
  // ② 어댑터 호출
  assert.deepEqual(seen, [{channelKey: 'blog', adapter: true}]);
  // ③ published 보고
  const ev = fetchImpl.calls.find(c => c.url.includes('pc/event'));
  assert.ok(ev, 'pc/event 호출');
  assert.deepEqual(ev.body, {type: 'published', channelKey: 'blog', postId: BLOG_JOB.postId, url: 'https://blog.naver.com/shaka_blog/223456789012'});
  // ④ heartbeat(다음 실행 포함)
  const hb = fetchImpl.calls.find(c => c.url.includes('pc/heartbeat'));
  assert.ok(hb);
  assert.equal(hb.body.engine, 'chatgpt');
  assert.deepEqual(hb.body.channels, [{channelKey: 'blog', state: 'ok'}]);
  assert.ok(typeof hb.body.nextRunAt === 'string');
  assert.ok(r.out.includes('올림 ✓ https://blog.naver.com/shaka_blog/223456789012'));
  // 상태 저장
  const st = loadState(home);
  assert.equal(st.lastResult, 'published');
  assert.equal(st.today.counts.blog, 1);
  // 둘째 실행 같은 날 → 로컬 하루 상한(1편)으로 2
  fetchImpl.calls.length = 0;
  const r2 = await withIo(['run'], runDeps(home, fetchImpl, {runBrowserPublish: async () => ({url: 'x'})}));
  assert.equal(r2.code, 2);
  assert.ok(r2.out.includes('오늘 이 곳은 1편까지예요'), r2.out);
  assert.equal(fetchImpl.calls.some(c => c.url.includes('pc/event')), false);
});

test('RUN3 이상 신호(캡차) — 그 자리에서 멈추고 captcha_needed 보고 · 일시정지되어 다음 실행은 건너뛴다', async (t) => {
  const fetchImpl = routerFetch((u) => {
    if (u.includes('pickle/pair')) return pairOk();
    if (u.includes('pc/jobs')) return {status: 200, json: {ok: true, data: JOBS_OK}};
    if (u.includes('pc/event')) return {status: 200, json: {ok: true, data: {recorded: true, state: 'captcha_needed', notified: true}}};
    if (u.includes('pc/heartbeat')) return {status: 200, json: {ok: true, data: {received: true}}};
    return null;
  });
  const home = await seedPair(t, fetchImpl);
  fetchImpl.calls.length = 0;
  let calls = 0;
  const r = await withIo(['run'], runDeps(home, fetchImpl, {
    sleep: async () => {},
    runBrowserPublish: async () => { calls++; throw new AnomalyError('captcha_needed', '로봇 확인 화면', 'https://nid.naver.com/'); },
  }));
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(calls, 1, '다시 시도하지 않는다(1회)');
  const ev = fetchImpl.calls.find(c => c.url.includes('pc/event'));
  assert.equal(ev.body.type, 'captcha_needed');
  assert.equal(ev.body.channelKey, 'blog');
  assert.ok(ev.body.note.includes('로봇 확인'));
  assert.ok(r.out.includes('로봇 확인이 떴어요'), r.out);
  const st = loadState(home);
  assert.equal(st.paused, true);
  assert.equal(st.pausedReason, 'captcha_needed');
  // 다음 실행은 일시정지 중 → 아무것도 안 한다
  fetchImpl.calls.length = 0;
  const r2 = await withIo(['run'], runDeps(home, fetchImpl, {runBrowserPublish: async () => { throw new Error('should not run'); }}));
  assert.equal(r2.code, 0);
  assert.ok(r2.out.includes('일시정지'));
  assert.equal(fetchImpl.calls.length, 0);
  // resume 뒤에는 다시 돈다
  await withIo(['resume'], runDeps(home, fetchImpl));
  assert.equal(loadState(home).paused, false);
});

test('RUN4 심야(23:30) · 창 끝을 지난 경우 · 실패 보고', async (t) => {
  const fetchImpl = routerFetch((u) => {
    if (u.includes('pickle/pair')) return pairOk();
    if (u.includes('pc/jobs')) return {status: 200, json: {ok: true, data: JOBS_OK}};
    if (u.includes('pc/event')) return {status: 200, json: {ok: true, data: {recorded: true}}};
    if (u.includes('pc/heartbeat')) return {status: 200, json: {ok: true, data: {received: true}}};
    return null;
  });
  const home = await seedPair(t, fetchImpl);
  fetchImpl.calls.length = 0;
  // ① 심야 — 요청 0
  const night = await withIo(['run'], runDeps(home, fetchImpl, {now: () => new Date('2026-12-27T23:30:00+09:00'), runBrowserPublish: async () => ({url: 'x'})}));
  assert.equal(night.code, 0);
  assert.ok(night.out.includes('지금은 올리지 않는 시간'));
  assert.equal(fetchImpl.calls.length, 0);
  // ② 창 끝(10:00)을 지난 11:00 → 오늘은 건너뛰기 · 어댑터 0 · heartbeat 는 남는다
  let called = false;
  const late = await withIo(['run'], runDeps(home, fetchImpl, {now: () => new Date('2026-12-27T11:00:00+09:00'), runBrowserPublish: async () => { called = true; return {url: 'x'}; }}));
  assert.equal(late.code, 0, late.err);
  assert.ok(late.out.includes('건너뛰어요'), late.out);
  assert.equal(called, false);
  // ③ 실패 — failed 이벤트 보고 · 1 로 끝난다
  fetchImpl.calls.length = 0;
  const fail = await withIo(['run'], runDeps(home, fetchImpl, {runBrowserPublish: async () => { throw new Error('편집 화면을 찾지 못했어요(요소가 바뀌었을 수 있어요).'); }}));
  assert.equal(fail.code, 1);
  const ev = fetchImpl.calls.find(c => c.url.includes('pc/event'));
  assert.equal(ev.body.type, 'failed');
  assert.ok(ev.body.note.includes('편집 화면'));
  assert.ok(fail.err.includes('올리지 못했어요'));
});

test('RUN5 서버 킬 스위치 · 오늘 올릴 글 없음 → 조용히 0', async (t) => {
  const kill = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : u.includes('pc/jobs') ? {status: 200, json: {ok: true, data: {...JOBS_OK, killSwitch: true, jobs: []}}} : null));
  const home1 = await seedPair(t, kill);
  const r1 = await withIo(['run'], runDeps(home1, kill, {runBrowserPublish: async () => ({url: 'x'})}));
  assert.equal(r1.code, 0);
  assert.ok(r1.out.includes('멈춰 있어요'));
  const empty = routerFetch((u) => (u.includes('pickle/pair') ? pairOk() : u.includes('pc/jobs') ? {status: 200, json: {ok: true, data: {...JOBS_OK, jobs: [], blocked: [{channelKey: 'blog', reason: 'done_today'}]}}} : null));
  const home2 = await seedPair(t, empty);
  const r2 = await withIo(['run'], runDeps(home2, empty, {runBrowserPublish: async () => ({url: 'x'})}));
  assert.equal(r2.code, 0);
  assert.ok(r2.out.includes('오늘 올릴 글은 없어요'));
  assert.ok(r2.out.includes('오늘 이미 올렸어요'));
});

// ── 어댑터 (순수 부분 · 브라우저 없이) ───────────────────────────────────────
test('ADP1 워드프레스 — 서버 위임만(브라우저 0) · 다른 곳은 거절', async () => {
  const sent = [];
  const api = {publish: async (p) => { sent.push(p); return {status: 'published', url: 'https://wp.example.com/1', wpPostId: 7, postId: 'p1'}; }};
  const r = await publishWordpress({api, job: {channelKey: 'wordpress', postId: 'p1'}});
  assert.deepEqual(sent, [{channelKey: 'wordpress', postId: 'p1'}]);
  assert.equal(r.url, 'https://wp.example.com/1');
  assert.equal(r.wpPostId, 7);
  await assert.rejects(() => publishWordpress({api, job: {channelKey: 'blog', postId: 'p1'}}), /워드프레스/);
});

test('ADP2 네이버·티스토리 어댑터 — 주소 정규화 · 본문 조립 · 요소 버전 · 발행 전 심야 거부', async () => {
  assert.equal(SELECTOR_VERSION.naverBlog, 'naver-blog@2026-12');
  assert.equal(SELECTOR_VERSION.tistory, 'tistory@2026-12');
  assert.equal(normalizeNaverPostUrl('https://blog.naver.com/shaka_blog/223456789012'), 'https://blog.naver.com/shaka_blog/223456789012');
  assert.equal(normalizeNaverPostUrl('https://blog.naver.com/PostView.naver?blogId=shaka_blog&logNo=223456789012'), 'https://blog.naver.com/shaka_blog/223456789012');
  assert.equal(normalizeNaverPostUrl('https://blog.naver.com/shaka_blog?logNo=223456789012'), 'https://blog.naver.com/shaka_blog/223456789012');
  assert.equal(normalizeNaverPostUrl('https://blog.naver.com/shaka_blog', 'shaka_blog'), null);
  const body = composeNaverBody({bodyText: '본문 첫 문단', trackingLink: 'https://shaka.kr/?raf=X', hashtags: ['#장기렌트', '#쏘렌토']});
  assert.ok(body.includes('본문 첫 문단'));
  assert.ok(body.includes('https://shaka.kr/?raf=X'));
  assert.ok(body.includes('#장기렌트 #쏘렌토'));
  assert.equal(composeNaverBody({bodyText: '이미 링크 https://shaka.kr/?raf=X 들어감', trackingLink: 'https://shaka.kr/?raf=X'}).split('https://shaka.kr/?raf=X').length - 1, 1, '링크 중복 0');
  assert.equal(normalizeTistoryPostUrl('https://shaka-story.tistory.com/123'), 'https://shaka-story.tistory.com/123');
  assert.equal(normalizeTistoryPostUrl('https://shaka-story.tistory.com/entry/my-post'), 'https://shaka-story.tistory.com/entry/my-post');
  assert.equal(normalizeTistoryPostUrl('https://shaka-story.tistory.com/manage'), null);
  assert.ok(composeTistoryBody({bodyText: '본문', hashtags: ['#장기렌트']}).includes('#장기렌트'));
  // 심야에는 브라우저를 열지도 않는다(발행 함수 첫 줄에서 거부)
  await assert.rejects(() => publishNaverBlog({page: null, job: {channelKey: 'blog'}, now: () => new Date('2026-12-27T23:10:00+09:00')}), (e) => e.code === 'quiet_hours');
  await assert.rejects(() => publishNaverBlog({page: null, job: {channelKey: 'tistory'}, now: () => new Date('2026-12-27T09:00:00+09:00')}), /네이버 블로그 job 이 아니에요/);
});
