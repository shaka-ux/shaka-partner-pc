#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// 샤카 파트너즈 PC 자동 올리기 — 명령줄 도구
//   pair · login · run · status · pause · resume · schedule · uninstall
//
//   · 비밀번호·쿠키를 묻지 않는다. 로그인은 언제나 열린 크롬 창에서 직접 한다.
//   · 5대 안전장치(src/safety.mjs)는 설정·명령줄·환경변수로 못 바꾼다.
//   · 종료 코드: 0 정상 · 1 오류 · 2 안전장치로 중단 · 3 이상 신호(알림 보고됨)
// ─────────────────────────────────────────────────────────────────────────────
import {homedir} from 'node:os';
import {join, dirname, extname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {writeFileSync, mkdirSync, rmSync, existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {
  SAFETY, AnomalyError, SafetyError, ANOMALY_LABEL, assertDailyLimits, assertNotQuietHours, isQuietHours,
  kstParts, randomWaitMs, windowState, assertSafeBrowserLaunch, classifyAnomaly,
} from '../src/safety.mjs';
import {
  loadConfig, saveConfig, deleteConfig, loadState, saveState, maskToken,
  defaultProfileDir, appDir, logDir, tmpDir, statePath, DEFAULT_SERVER,
} from '../src/config.mjs';
import {createApi} from '../src/api.mjs';
import {browserAdapterOf, wordpress} from '../src/adapters/index.mjs';
import {schedulePlan, nextRunAt, windowLabel, parseAt, taskXmlUtf16Bytes} from '../src/schedule.mjs';

export const VERSION = '0.1.0';
export const COMMANDS = ['pair', 'login', 'run', 'status', 'pause', 'resume', 'schedule', 'uninstall'];
const ENGINE_KEYS = ['chatgpt', 'claude', 'manus', 'grok'];
const BROWSER_CHANNELS = ['blog', 'tistory'];
const CHANNEL_LABEL = {blog: '네이버 블로그', tistory: '티스토리', wordpress: '워드프레스'};
const LOGIN_START = {blog: 'https://blog.naver.com/GoBlogWrite.naver', tistory: 'https://www.tistory.com/auth/login'};
const CLI_PATH = fileURLToPath(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const HELP = `샤카 파트너즈 PC 자동 올리기 ${VERSION} — 내 PC 의 크롬으로 매일 오늘의 글을 올려요.

쓰는 법:  shaka-partner-pc <명령> [옵션]

명령 (8개)
  pair --code SHAKA-XXXX --engine <chatgpt|claude|manus|grok>   계정 연결(열쇠를 이 PC 에만 저장)
  login [--channel blog,tistory]                              열린 크롬 창에서 직접 로그인
  run [--dry-run] [--channel blog] [--scheduled]              오늘의 글 올리기(15~60분 랜덤 대기)
  status                                                      연결·예약·마지막 실행 보기
  pause                                                       잠시 멈춤(오늘은 안 올려요)
  resume                                                      다시 시작
  schedule [install|remove|print] [--at 08:30] [--jitter 45]  매일 자동 실행 등록
  uninstall                                                   예약·연결을 지워요

안전장치 (바꿀 수 없음)
  · 매체별 하루 1편(네이버 블로그 1 · 티스토리 1) · 하루 합계 2편
  · 발행 전 15~60분 랜덤 대기 · 23:00~07:59 에는 안 올려요
  · 내 PC 의 크롬 전용 프로필(~/.shaka-pc/chrome-profile)만 · 헤드리스 금지
  · 캡차·보호조치·로그인 풀림이 보이면 그 즉시 멈추고 알려요(다시 시도 안 함)
`;

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  const takes = new Set(['code', 'engine', 'server', 'channel', 'at', 'jitter']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { flags.help = true; continue; }
    if (a === '--dry-run') { flags.dryRun = true; continue; }
    if (a === '--scheduled') { flags.scheduled = true; continue; }
    if (a === '--print') { flags.print = true; continue; }
    if (a === '--yes' || a === '-y') { flags.yes = true; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (takes.has(key)) { flags[key] = argv[++i]; continue; }
      if (key.includes('=')) { const [k, v] = key.split('='); flags[k] = v; continue; }
      flags[key] = true; continue;
    }
    rest.push(a);
  }
  return {flags, rest};
}

function pad2(n) { return String(n).padStart(2, '0'); }
function kstDayOf(now) { return kstParts(now).day; }

function countTodayOf(state, now) {
  const day = kstDayOf(now);
  if (!state || !state.today || state.today.day !== day) return {day, counts: {}};
  return {day, counts: {...(state.today.counts || {})}};
}

async function openSystemBrowser({profileDir, browser = 'chrome'}) {
  assertSafeBrowserLaunch({headless: false, browser});
  let pw;
  try { pw = await import('playwright-core'); }
  catch { throw new Error('브라우저 도구가 없어요. 설치 스크립트(install.sh)를 다시 실행해 주세요.'); }
  mkdirSync(profileDir, {recursive: true, mode: 0o700});
  const context = await pw.chromium.launchPersistentContext(profileDir, {channel: browser, headless: false, viewport: null});
  const page = context.pages()[0] || await context.newPage();
  return {context, page, close: async () => { try { await context.close(); } catch { /* ignore */ } }};
}

async function readPageSignal(page) {
  let text = '';
  try { text = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 4000)); } catch { text = ''; }
  const url = typeof page.url === 'function' ? page.url() : '';
  return {url, text};
}

async function downloadImages(apiFetch, job, home, limit = 4) {
  const out = [];
  const dir = tmpDir(home);
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const list = Array.isArray(job.images) ? job.images.slice(0, limit) : [];
  for (let i = 0; i < list.length; i++) {
    const url = String(list[i] && list[i].url || '');
    if (!/^https:\/\//.test(url)) continue;
    try {
      const res = await apiFetch(url, {method: 'GET'});
      if (!res || !res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 15 * 1024 * 1024) continue;
      const ct = String(res.headers && res.headers.get ? (res.headers.get('content-type') || '') : '');
      const ext = /png/i.test(ct) ? '.png' : /webp/i.test(ct) ? '.webp' : /gif/i.test(ct) ? '.gif' : (extname(new URL(url).pathname) || '.jpg').slice(0, 6).replace(/[^.\w]/g, '') || '.jpg';
      const file = join(dir, `${job.postId}-${i}${/^\.(png|webp|gif|jpg|jpeg)$/i.test(ext) ? ext : '.jpg'}`);
      writeFileSync(file, buf);
      out.push(file);
    } catch { /* 사진 한 장 실패는 글을 막지 않는다 */ }
  }
  return out;
}

function buildDeps(deps = {}) {
  const home = deps.home || homedir();
  const out = deps.stdout || ((s) => process.stdout.write(String(s) + '\n'));
  const err = deps.stderr || ((s) => process.stderr.write(String(s) + '\n'));
  return {
    home,
    out,
    err,
    platform: deps.platform || process.platform,
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    now: deps.now || (() => new Date()),
    sleep: deps.sleep || sleep,
    rng: deps.rng || Math.random,
    exec: deps.exec || ((cmd, args) => execFileSync(cmd, args, {stdio: 'pipe'})),
    makeBrowser: deps.makeBrowser || openSystemBrowser,
    runBrowserPublish: deps.runBrowserPublish || null,
    loginTimeoutMs: deps.loginTimeoutMs || 10 * 60 * 1000,
    loginPollMs: deps.loginPollMs || 3000,
    uid: deps.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0),
  };
}

// ── 명령들 ────────────────────────────────────────────────────────────────────
async function cmdPair(flags, d) {
  const code = String(flags.code || '').trim().toUpperCase();
  if (!/^SHAKA-[0-9A-Z]{4}$/.test(code)) { d.err('코드가 없거나 모양이 달라요. 예: --code SHAKA-7K2M'); return 1; }
  const engine = String(flags.engine || 'chatgpt').toLowerCase();
  if (!ENGINE_KEYS.includes(engine)) { d.err('엔진은 chatgpt · claude · manus · grok 중 하나예요.'); return 1; }
  const prev = loadConfig(d.home);
  const server = flags.server || (prev && prev.server) || DEFAULT_SERVER;
  const api = createApi({server, fetchImpl: d.fetchImpl});
  let r;
  try { r = await api.pair(code, {name: 'PC 자동화', platform: 'mcp', version: 'pc:' + engine}); }
  catch (e) { d.err('연결하지 못했어요: ' + (e && e.message ? e.message : String(e))); return 1; }
  saveConfig({
    server, token: r.token, engine,
    partner: r.partner ? {code: r.partner.code ?? null, name: r.partner.name ?? null} : null,
    pairedAt: new Date().toISOString(),
    schedule: (prev && prev.schedule) || {at: '08:30', jitterMin: 45},
    browser: (prev && prev.browser) || {channel: 'chrome'},
    runnerVersion: VERSION,
  }, d.home);
  d.out(`샤카 계정 연결 완료 · 내 PC 자동화(${engine})`);
  d.out('다음: shaka-partner-pc login --channel blog');
  d.out('그다음: shaka-partner-pc schedule install --at 08:30');
  return 0;
}

async function cmdLogin(flags, d) {
  const cfg = loadConfig(d.home);
  if (!cfg || !cfg.token) { d.err('먼저 pair 로 계정을 연결해 주세요.'); return 1; }
  const wanted = String(flags.channel || 'blog,tistory').split(',').map((s) => s.trim()).filter((c) => BROWSER_CHANNELS.includes(c));
  if (!wanted.length) { d.err('채널은 blog · tistory 중에서 고르세요.'); return 1; }
  const api = createApi({server: cfg.server, token: cfg.token, fetchImpl: d.fetchImpl});

  // 글쓰기 주소를 서버에서 받아 둔다(실패하면 기본 주소로).
  let jobs = null;
  try { jobs = await api.jobs(wanted); } catch { jobs = null; }
  const writeUrlOf = (ch) => {
    const j = jobs && Array.isArray(jobs.jobs) ? jobs.jobs.find((x) => x.channelKey === ch) : null;
    return (j && j.writeUrl) || LOGIN_START[ch];
  };

  const b = await d.makeBrowser({profileDir: defaultProfileDir(d.home), browser: (cfg.browser && cfg.browser.channel) || 'chrome'});
  try {
    const ok = [];
    for (const ch of wanted) {
      const url = writeUrlOf(ch);
      d.out(`크롬 창에서 ${CHANNEL_LABEL[ch]} 로그인을 마쳐 주세요…`);
      try { await b.page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000}); } catch { /* ignore */ }
      const deadline = Date.now() + d.loginTimeoutMs;
      let logged = false;
      while (Date.now() < deadline) {
        await d.sleep(d.loginPollMs);
        let sig;
        try { sig = await readPageSignal(b.page); } catch { continue; }
        const anomaly = classifyAnomaly(sig);
        // 로그인 화면이면 계속 기다린다 — 로그인 화면이 아니고 로그인 풀림 문구도 없으면 로그인된 것.
        if (anomaly === 'login_expired' || anomaly === 'captcha_needed') continue;
        if (anomaly === 'protected') { d.err(`${CHANNEL_LABEL[ch]} — ${ANOMALY_LABEL.protected}`); return 3; }
        const href = String(sig.url || '');
        const stillLogin = /nidlogin|accounts\.kakao\.com|tistory\.com\/auth\/login|\/login\b/i.test(href);
        if (!stillLogin) { logged = true; break; }
      }
      if (!logged) { d.err(`${CHANNEL_LABEL[ch]} 로그인이 아직 안 됐어요. 크롬 창에서 로그인을 마쳐 주세요.`); return 1; }
      ok.push(ch);
      d.out(`${CHANNEL_LABEL[ch]} 로그인 확인 ✓`);
    }
    try {
      await api.heartbeat({runnerVersion: VERSION, engine: cfg.engine, os: d.platform, channels: ok.map((channelKey) => ({channelKey, state: 'ok'}))});
    } catch { /* 알림 보고 실패는 로그인 확인을 막지 않는다 */ }
    // 로그인 확인 ✓ → 이상 신호(캡차·로그인 풀림·보호조치)로 멈춰 있던 회로를 닫는다.
    //   서버 알림은 ok 하트비트로 풀리는데 이 PC 의 state.paused 가 남으면 다음 실행이 영영 건너뛰므로 함께 푼다.
    //   (사람이 직접 `pause` 한 것 = pausedReason 'user' 는 건드리지 않는다.)
    const st = loadState(d.home);
    if (st.paused && st.pausedReason && st.pausedReason !== 'user') {
      saveState({...st, paused: false, pausedAt: null, pausedReason: null}, d.home);
      d.out('멈춤을 풀었어요 — 다음 예약부터 다시 알아서 올려요.');
    }
    return 0;
  } finally {
    await b.close();
  }
}

async function cmdRun(flags, d) {
  const cfg = loadConfig(d.home);
  if (!cfg || !cfg.token) { d.err('먼저 pair 로 계정을 연결해 주세요.'); return 1; }
  const state = loadState(d.home);
  if (state.paused) { d.out('일시정지 중이에요. 다시 시작하려면: shaka-partner-pc resume'); return 0; }
  const dryRun = !!flags.dryRun;
  const now0 = d.now();
  if (!dryRun && isQuietHours(now0)) {
    d.out('지금은 올리지 않는 시간이에요 (23:00~07:59). 다음 예약에 다시 할게요.');
    return 0;
  }
  const channels = String(flags.channel || BROWSER_CHANNELS.join(',')).split(',').map((s) => s.trim()).filter((c) => BROWSER_CHANNELS.includes(c));
  const api = createApi({server: cfg.server, token: cfg.token, fetchImpl: d.fetchImpl});

  let data;
  try { data = await api.jobs(channels); }
  catch (e) { d.err('오늘 할 일을 받지 못했어요: ' + (e && e.message ? e.message : String(e))); return 1; }
  if (data.killSwitch) { d.out('지금은 PC 자동 올리기가 멈춰 있어요.'); return 0; }

  const todo = Array.isArray(data.jobs) ? data.jobs : [];
  for (const b of (data.blocked || [])) {
    d.out(`- ${CHANNEL_LABEL[b.channelKey] || b.channelKey}: ${blockReasonLabel(b.reason)}`);
  }
  if (!todo.length) { d.out('오늘 올릴 글은 없어요.'); return 0; }

  const today = countTodayOf(state, now0);
  const okChannels = [];
  for (const job of todo) {
    const label = CHANNEL_LABEL[job.channelKey] || job.channelKey;
    try {
      // ① 하루 상한(로컬에서도 다시 본다 — 내릴 수만 있다)
      const countToday = Number(today.counts[job.channelKey] || 0);
      const totalToday = Object.values(today.counts).reduce((n, v) => n + Number(v || 0), 0);
      assertDailyLimits({channel: job.channelKey, countToday, totalToday, requestedLimit: undefined});
      // ② 권장 시간대 창
      const ws = windowState(job.window, d.now());
      if (ws.state === 'skip') { d.out(`- ${label}: 오늘은 시간이 지나서 건너뛰어요 (${job.window && job.window.label ? job.window.label : ''}).`); continue; }
      if (dryRun) {
        d.out(`[dry-run] ${label} · ${job.title}`);
        d.out(`  사진 ${Array.isArray(job.images) ? job.images.length : 0}장 · 해시태그 ${Array.isArray(job.hashtags) ? job.hashtags.length : 0}개 · 시간대 ${job.window && job.window.label ? job.window.label : '-'}`);
        d.out(`  글쓰기 주소 ${job.writeUrl}`);
        continue;
      }
      if (ws.state === 'wait' && ws.waitMs > 0) { d.out(`- ${label}: ${job.window.clock} 에 맞춰 기다릴게요…`); await d.sleep(ws.waitMs); }
      // ③ 발행 전 15~60분 랜덤 대기
      const waitMs = randomWaitMs(d.rng);
      d.out(`- ${label}: 발행 전 ${Math.round(waitMs / 60000)}분 쉬었다가 올릴게요…`);
      await d.sleep(waitMs);
      assertNotQuietHours(d.now());
      // ④ 올린다
      let res;
      if (job.channelKey === 'wordpress') {
        res = await wordpress.publishWordpress({api, job});
      } else {
        const adapter = browserAdapterOf(job.channelKey);
        if (!adapter) throw new Error('이 곳은 올릴 수 없어요: ' + job.channelKey);
        if (d.runBrowserPublish) {
          res = await d.runBrowserPublish({job, adapter, cfg});
        } else {
          const imageFiles = await downloadImages(d.fetchImpl, job, d.home);
          const b = await d.makeBrowser({profileDir: defaultProfileDir(d.home), browser: (cfg.browser && cfg.browser.channel) || 'chrome'});
          try {
            const fn = job.channelKey === 'blog' ? adapter.publishNaverBlog : adapter.publishTistory;
            res = await fn({page: b.page, job, imageFiles, log: (m) => d.out('  · ' + m), wait: d.sleep, rng: d.rng, now: () => d.now()});
          } finally { await b.close(); }
        }
      }
      if (!res || !res.url) throw new Error('올린 글 주소를 찾지 못했어요.');
      // ⑤ 서버에 보고(주소 확인은 서버가 한다)
      const reported = await api.event({type: 'published', channelKey: job.channelKey, postId: job.postId, url: res.url});
      today.counts[job.channelKey] = Number(today.counts[job.channelKey] || 0) + 1;
      okChannels.push(job.channelKey);
      d.out(`- ${label}: 올림 ✓ ${res.url}${reported && reported.status === 'submitted' ? ' (주소 확인 대기)' : ''}`);
    } catch (e) {
      if (e instanceof AnomalyError) {
        try { await api.event({type: e.type, channelKey: job.channelKey, note: e.note}); } catch { /* ignore */ }
        state.paused = true; state.pausedAt = new Date().toISOString(); state.pausedReason = e.type;
        saveState({...state, today}, d.home);
        d.out(`- ${label}: ${ANOMALY_LABEL[e.type] || e.type} — 여기서 멈췄어요. PC 화면에서 확인해 주세요.`);
        return 3;
      }
      if (e instanceof SafetyError) { d.out(`- ${label}: ${e.message}`); return 2; }
      const note = String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200);
      try { await api.event({type: 'failed', channelKey: job.channelKey, note}); } catch { /* ignore */ }
      d.err(`- ${label}: 올리지 못했어요 — ${note}`);
      return 1;
    }
  }
  // 미리 보기(--dry-run)는 아무것도 보고하지 않고 끝낸다.
  if (dryRun) return 0;
  // 하트비트 — 마지막 확인 · 다음 실행
  try {
    await api.heartbeat({
      runnerVersion: VERSION, engine: cfg.engine, os: d.platform,
      nextRunAt: nextRunAt({at: cfg.schedule.at, jitterMin: cfg.schedule.jitterMin, now: d.now()}),
      channels: okChannels.map((channelKey) => ({channelKey, state: 'ok'})),
    });
  } catch { /* ignore */ }
  saveState({...state, today, lastRunAt: new Date().toISOString(), lastResult: okChannels.length ? 'published' : 'none'}, d.home);
  return 0;
}

function blockReasonLabel(reason) {
  switch (reason) {
    case 'done_today': return '오늘 이미 올렸어요';
    case 'quota': return '오늘 하루 2편을 다 썼어요';
    case 'captcha_needed': return '로봇 확인이 떴어요';
    case 'login_expired': return '로그인이 풀렸어요';
    case 'protected': return '보호조치로 잠시 멈춤';
    case 'paused': return '일시정지 중';
    case 'kill_switch': return '지금은 멈춤';
    default: return reason;
  }
}

function cmdStatus(flags, d) {
  const cfg = loadConfig(d.home);
  const state = loadState(d.home);
  if (!cfg || !cfg.token) {
    d.out('아직 연결 전이에요 — shaka-partner-pc pair --code SHAKA-XXXX --engine chatgpt');
    return 0;
  }
  d.out(`서버: ${cfg.server}`);
  d.out(`엔진: ${cfg.engine}`);
  d.out(`파트너: ${cfg.partner && cfg.partner.code ? cfg.partner.code : '-'}${cfg.partner && cfg.partner.name ? ' (' + cfg.partner.name + ')' : ''}`);
  d.out(`열쇠: ${maskToken(cfg.token)}`);
  d.out(`상태: ${state.paused ? '일시정지 중' + (state.pausedReason ? ' (' + state.pausedReason + ')' : '') : '켜짐'}`);
  d.out(`마지막 실행: ${state.lastRunAt || '없음'}${state.lastResult ? ' · ' + state.lastResult : ''}`);
  d.out(`예약: 매일 ${windowLabel(cfg.schedule.at, cfg.schedule.jitterMin)}`);
  d.out(`크롬 프로필: ${defaultProfileDir(d.home)}`);
  return 0;
}

function cmdPause(flags, d) {
  const state = loadState(d.home);
  saveState({...state, paused: true, pausedAt: new Date().toISOString(), pausedReason: 'user'}, d.home);
  d.out('잠시 멈췄어요. 다시 시작하려면: shaka-partner-pc resume');
  return 0;
}

function cmdResume(flags, d) {
  const state = loadState(d.home);
  saveState({...state, paused: false, pausedAt: null, pausedReason: null}, d.home);
  d.out('다시 시작했어요.');
  return 0;
}

async function cmdSchedule(flags, rest, d) {
  const sub = rest[1] || 'install';
  const cfg = loadConfig(d.home);
  const at = flags.at || (cfg && cfg.schedule && cfg.schedule.at) || '08:30';
  const jitter = flags.jitter !== undefined ? flags.jitter : ((cfg && cfg.schedule && cfg.schedule.jitterMin) ?? 45);
  const plan = schedulePlan({
    platform: d.platform, home: d.home, nodePath: process.execPath, cliPath: CLI_PATH, at, jitterMin: jitter, uid: d.uid,
  });
  if (sub === 'print' || flags.print) { d.out(plan.content); return 0; }
  if (sub === 'remove') {
    for (const [cmd, args] of plan.remove) { try { d.exec(cmd, args); } catch { /* 이미 없다 */ } }
    try { rmSync(plan.filePath, {force: true}); } catch { /* ignore */ }
    d.out('자동 실행 예약을 지웠어요.');
    return 0;
  }
  if (sub !== 'install') { d.err('schedule 은 install · remove · print 중 하나예요.'); return 1; }
  const parsed = parseAt(at);
  const jitterMin = Number(jitter);
  mkdirSync(dirname(plan.filePath), {recursive: true, mode: 0o700});
  mkdirSync(logDir(d.home), {recursive: true, mode: 0o700});
  // Windows 작업 스케줄러는 UTF-16LE(BOM) XML 만 읽는다 — 선언(encoding="UTF-16")과 실제 바이트를 맞춘다.
  if (plan.kind === 'schtasks') writeFileSync(plan.filePath, taskXmlUtf16Bytes(plan.content));
  else writeFileSync(plan.filePath, plan.content, 'utf8');
  let ran = 0;
  for (const [cmd, args] of plan.install) {
    try { d.exec(cmd, args); ran++; } catch { /* bootout 실패는 정상(처음 등록) */ }
  }
  if (plan.kind === 'cron') {
    d.out('아래 한 줄을 crontab -e 에 붙여넣어 주세요:');
    d.out(plan.content.trim());
  } else if (plan.kind === 'schtasks' && ran === 0) {
    d.err('예약을 등록하지 못했어요. 명령 프롬프트에서 한 번 실행해 보세요: schtasks /Create /TN ShakaPC /XML "' + plan.filePath + '" /F');
    return 1;
  }
  if (cfg && cfg.token) {
    const next = {...cfg, schedule: {at: `${pad2(parsed.hour)}:${pad2(parsed.minute)}`, jitterMin: jitterMin}};
    saveConfig(next, d.home);
    try {
      const api = createApi({server: cfg.server, token: cfg.token, fetchImpl: d.fetchImpl});
      await api.heartbeat({runnerVersion: VERSION, engine: cfg.engine, os: d.platform, nextRunAt: nextRunAt({at: next.schedule.at, jitterMin, now: d.now()}), channels: []});
    } catch { /* 하트비트 실패는 예약을 되돌리지 않는다 */ }
  }
  d.out(`매일 ${windowLabel(at, jitter)} 사이에 자동 실행을 등록했어요`);
  return 0;
}

async function cmdUninstall(flags, d) {
  // 이 PC 의 열쇠를 샤카에서도 폐기한다(README 「uninstall 로 언제든 폐기」 — 서버에 못 닿아도 로컬은 지운다).
  const cfg = loadConfig(d.home);
  if (cfg && cfg.token) {
    try {
      const api = createApi({server: cfg.server, token: cfg.token, fetchImpl: d.fetchImpl});
      await api.disconnect();
      d.out('샤카 계정 연결도 폐기했어요.');
    } catch { /* 서버 연결 실패는 로컬 정리를 막지 않는다 */ }
  }
  try {
    const plan = schedulePlan({platform: d.platform, home: d.home, nodePath: process.execPath, cliPath: CLI_PATH, uid: d.uid});
    for (const [cmd, args] of plan.remove) { try { d.exec(cmd, args); } catch { /* ignore */ } }
    try { rmSync(plan.filePath, {force: true}); } catch { /* ignore */ }
  } catch { /* ignore */ }
  deleteConfig(d.home);
  try { rmSync(statePath(d.home), {force: true}); } catch { /* ignore */ }
  d.out('PC 자동화 연결과 예약을 지웠어요. (크롬 프로필 폴더는 남겨 두었어요.)');
  return 0;
}

export async function main(argv = [], rawDeps = {}) {
  const d = buildDeps(rawDeps);
  const {flags, rest} = parseArgs(argv);
  const cmd = rest[0];
  if (!cmd || flags.help || cmd === 'help') { d.out(HELP); return 0; }
  try {
    switch (cmd) {
      case 'pair': return await cmdPair(flags, d);
      case 'login': return await cmdLogin(flags, d);
      case 'run': return await cmdRun(flags, d);
      case 'status': return cmdStatus(flags, d);
      case 'pause': return cmdPause(flags, d);
      case 'resume': return cmdResume(flags, d);
      case 'schedule': return await cmdSchedule(flags, rest, d);
      case 'uninstall': return await cmdUninstall(flags, d);
      default: d.err(`모르는 명령이에요: ${cmd} — shaka-partner-pc --help`); return 1;
    }
  } catch (e) {
    d.err('실행하지 못했어요: ' + ((e && e.message) || String(e)));
    return 1;
  }
}

const isDirect = (() => {
  try { return process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url; }
  catch { return false; }
})();
if (isDirect) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exitCode = 1; });
}
