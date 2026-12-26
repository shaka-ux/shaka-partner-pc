// 샤카 서버와 이야기하는 작은 클라이언트 — 재시도 0 · 비밀값 전송 거부.
//   · 이 파일은 비밀번호·쿠키를 보내지 않는다. 보낼 수 있는 값은 정해진 필드뿐(호출부가 만든 것).
//   · 보내기 직전에 문자열에 비밀번호·쿠키 패턴이 보이면 거부한다.

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

/** 비밀번호·쿠키·세션 값처럼 보이는 문자열 — 절대 밖으로 나가면 안 된다. */
export const SECRET_PATTERN = /(NID_AUT|NID_SES|NID_JKL|JSESSIONID|sessionid\s*=|"password"\s*:|"cookie"\s*:|password\s*=)/i;

export function assertNoSecrets(payload) {
  let s = '';
  try { s = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {}); } catch { s = ''; }
  if (SECRET_PATTERN.test(s)) throw new Error('PRIVACY_BLOCKED: 비밀번호·쿠키처럼 보이는 값은 보낼 수 없어요.');
  return true;
}

export function createApi({server, token, fetchImpl, timeoutMs = 20000} = {}) {
  const base = String(server || 'https://partner.shaka.kr').replace(/\/+$/, '');
  const doFetch = fetchImpl || globalThis.fetch;
  async function call(method, path, body) {
    if (body !== undefined) assertNoSecrets(body);
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = 'Bearer ' + token;
    let res;
    try {
      res = await doFetch(base + '/api/v1/' + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
      });
    } catch (e) {
      throw new ApiError('NETWORK', '연결하지 못했어요: ' + (e && e.message ? e.message : String(e)), 0);
    }
    let j = null;
    try { j = await res.json(); } catch { j = null; }
    if (!res.ok || !j || j.ok === false) {
      const code = (j && j.error && j.error.code) || ('HTTP_' + res.status);
      const message = (j && j.error && j.error.message) || res.statusText || code;
      throw new ApiError(code, message, res.status);
    }
    return j.data;
  }
  return {
    pair: (code, agent) => call('POST', 'pickle/pair', {code, agent}),
    jobs: (channels) => call('GET', 'pc/jobs?contract=pc-v1' + (channels && channels.length ? '&channels=' + encodeURIComponent(channels.join(',')) : '')),
    heartbeat: (payload) => call('POST', 'pc/heartbeat', payload),
    event: (payload) => call('POST', 'pc/event', payload),
    publish: (payload) => call('POST', 'pc/publish', payload),
    disconnect: () => call('POST', 'pc/disconnect', {}),
  };
}
