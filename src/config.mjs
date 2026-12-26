// 설정·상태 파일 — ~/.shaka-pc/ 아래. 권한 0600(나만 읽기).
//   저장하지 않는 것: 비밀번호 · 쿠키 · 세션 값. 로그인 쿠키는 크롬 프로필 폴더에만 있다(우리 코드는 읽지 않는다).
import {homedir} from 'node:os';
import {join} from 'node:path';
import {readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync, rmSync} from 'node:fs';
import {SAFETY, resolveProfileDir} from './safety.mjs';

export const DEFAULT_SERVER = 'https://partner.shaka.kr';
export const CONTRACT = 'pc-v1';
export const APP_DIR = '.shaka-pc';

export const appDir = (home = homedir()) => join(home, APP_DIR);
export const configPath = (home = homedir()) => join(appDir(home), 'config.json');
export const statePath = (home = homedir()) => join(appDir(home), 'state.json');
export const logDir = (home = homedir()) => join(appDir(home), 'logs');
export const tmpDir = (home = homedir()) => join(appDir(home), 'tmp');
export const profileDir = (home = homedir()) => resolveProfileDir(home).replace(/^~/, home);

function readJson(file) {
  try {
    if (!existsSync(file)) return null;
    const raw = readFileSync(file, 'utf8');
    const x = JSON.parse(raw);
    return x && typeof x === 'object' ? x : null;
  } catch { return null; }
}

function writeJson(file, obj) {
  mkdirSync(join(file, '..'), {recursive: true, mode: 0o700});
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', {mode: 0o600});
  try { chmodSync(file, 0o600); } catch { /* Windows 는 ACL */ }
  return file;
}

export function loadConfig(home = homedir()) {
  const c = readJson(configPath(home));
  if (!c) return null;
  return {
    contract: CONTRACT,
    server: c.server || DEFAULT_SERVER,
    token: c.token || '',
    engine: c.engine || 'chatgpt',
    partner: c.partner || null,
    pairedAt: c.pairedAt || null,
    schedule: c.schedule || {at: '08:30', jitterMin: 45},
    browser: c.browser || {channel: 'chrome'},
    runnerVersion: c.runnerVersion || '0.1.0',
  };
}

export function saveConfig(cfg, home = homedir()) {
  const next = {
    contract: CONTRACT,
    server: cfg.server || DEFAULT_SERVER,
    token: cfg.token || '',
    engine: cfg.engine || 'chatgpt',
    partner: cfg.partner || null,
    pairedAt: cfg.pairedAt || null,
    schedule: cfg.schedule || {at: '08:30', jitterMin: 45},
    browser: cfg.browser || {channel: 'chrome'},
    runnerVersion: cfg.runnerVersion || '0.1.0',
  };
  writeJson(configPath(home), next);
  return next;
}

export function deleteConfig(home = homedir()) {
  try { rmSync(configPath(home), {force: true}); } catch { /* ignore */ }
}

const DEFAULT_STATE = {paused: false, pausedAt: null, pausedReason: null, lastRunAt: null, lastResult: null, today: {day: null, counts: {}}, breaker: null};

export function loadState(home = homedir()) {
  const s = readJson(statePath(home));
  return {...DEFAULT_STATE, ...(s || {}), today: {...DEFAULT_STATE.today, ...((s && s.today) || {})}};
}

export function saveState(state, home = homedir()) {
  writeJson(statePath(home), state);
  return state;
}

export function maskToken(token) {
  const t = String(token || '');
  if (!t) return '(없음)';
  if (t.length <= 12) return t.slice(0, 3) + '…';
  return t.slice(0, 6) + '…' + t.slice(-4);
}

export {SAFETY};
export const defaultProfileDir = (home = homedir()) => profileDir(home);
