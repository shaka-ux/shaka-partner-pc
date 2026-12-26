// 네이버 블로그 어댑터 — 내 PC 의 크롬(전용 프로필)으로 오늘의 글을 쓰고 [발행] 버튼까지 누른다.
//   흐름: 글쓰기 주소 열기 → 이상 신호 확인 → 제목 → 본문(문단) + 추적 링크 + 해시태그
//         → 사진 ≤4 → [발행] → [발행] 확인 → 글 주소 캡처 → pc/event published 보고(호출부)
//   이상 신호(캡차·보호조치·로그인 풀림)가 보이면 그 즉시 던지고 멈춘다 — 재시도 0.
//
//   ⚠ 정직: 아래 요소 위치(selectors.mjs)와 동작은 2026-12 기준으로 적어 둔 값이다.
//      실제 로그인 계정으로 발행까지 해 본 실기 검증은 아직 없다(대표 PC 실기 필요).
import {
  SAFETY, AnomalyError, assertNoAnomaly, assertNotQuietHours, classifyAnomaly, randomBetween,
} from '../safety.mjs';
import {NAVER_BLOG, SELECTOR_VERSION, pickVisible} from '../selectors.mjs';

export const CHANNEL = 'blog';
export const ADAPTER_VERSION = SELECTOR_VERSION.naverBlog;

/** 발행된 글 주소를 정규화한다 — blog.naver.com/{아이디}/{글번호}. 모르면 null. */
export function normalizeNaverPostUrl(raw, blogId) {
  const s = String(raw ?? '');
  try {
    const u = new URL(s);
    const m = /^\/([A-Za-z0-9._-]+)\/(\d{5,})\/?$/.exec(u.pathname);
    if (m) return `https://blog.naver.com/${m[1]}/${m[2]}`;
    const logNo = u.searchParams.get('logNo');
    const pathId = (/^\/([A-Za-z0-9._-]+)\/?$/.exec(u.pathname) || [])[1];
    const id = u.searchParams.get('blogId') || blogId || pathId;
    if (logNo && /^\d{5,}$/.test(logNo) && id) return `https://blog.naver.com/${id}/${logNo}`;
  } catch { /* URL 이 아니다 */ }
  const m2 = NAVER_BLOG.postUrl.exec(s);
  if (m2 && m2[1] && m2[2]) return `https://blog.naver.com/${m2[1]}/${m2[2]}`;
  if (m2 && m2[3] && blogId) return `https://blog.naver.com/${blogId}/${m2[3]}`;
  return null;
}

/** 본문 하나로 합친다 — 본문 + 추적 링크 + 해시태그(문단 사이 빈 줄). */
export function composeNaverBody(job) {
  const parts = [];
  const body = String(job?.bodyText ?? '').trim();
  if (body) parts.push(body);
  const link = String(job?.trackingLink ?? '').trim();
  if (link && !body.includes(link)) parts.push(link);
  const tags = Array.isArray(job?.hashtags) ? job.hashtags.map((t) => String(t).trim()).filter(Boolean) : [];
  if (tags.length) parts.push(tags.join(' '));
  return parts.join('\n\n');
}

export function detectNaverAnomaly({url, text}) {
  return classifyAnomaly({url, text});
}

export async function rawPageSignal(page) {
  let text = '';
  try { text = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 4000)); } catch { text = ''; }
  const url = typeof page.url === 'function' ? page.url() : '';
  return {url, text};
}

async function checkPage(page) {
  const sig = await rawPageSignal(page);
  assertNoAnomaly(sig);
  return sig;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 네이버 블로그에 오늘의 글을 올린다.
 * @param {object} o
 * @param {import('playwright-core').Page} o.page
 * @param {object} o.job   서버 pc/jobs 의 job (postId · title · bodyText · hashtags · trackingLink · images · writeUrl · blogId · window)
 * @param {string[]} [o.imageFiles] 이미 내려받은 사진 파일 경로(≤4)
 * @returns {Promise<{url:string, postId:string}>}
 */
export async function publishNaverBlog({page, job, imageFiles = [], log = () => {}, wait = sleep, rng = Math.random, now = () => new Date()}) {
  assertNotQuietHours(now());
  if (!job || job.channelKey !== CHANNEL) throw new Error('네이버 블로그 job 이 아니에요.');
  const step = () => wait(randomBetween(SAFETY.BETWEEN_ACTION_MIN_MS, SAFETY.BETWEEN_ACTION_MAX_MS, rng));

  await page.goto(job.writeUrl, {waitUntil: 'domcontentloaded', timeout: 60000});
  await wait(1500);
  await checkPage(page);

  // 편집기가 뜰 때까지 기다린다(최대 30초) — 안 뜨면 요소가 바뀐 것 → 실패로 멈춘다.
  let ready = false;
  for (let i = 0; i < 30; i++) {
    const hit = await pickVisible(page, NAVER_BLOG.editorReady, 800);
    if (hit) { ready = true; break; }
    await checkPage(page);
    await wait(1000);
  }
  if (!ready) throw new Error('편집 화면을 찾지 못했어요(요소가 바뀌었을 수 있어요).');

  // 제목
  const title = await pickVisible(page, NAVER_BLOG.title);
  if (!title) throw new Error('제목 칸을 찾지 못했어요.');
  await title.click();
  await step();
  await page.keyboard.insertText(String(job.title ?? ''));
  await step();
  await checkPage(page);

  // 본문 — 문단 단위로 넣는다(빈 줄 = Enter 두 번)
  const body = await pickVisible(page, NAVER_BLOG.body);
  if (!body) throw new Error('본문 칸을 찾지 못했어요.');
  await body.click();
  await step();
  const composed = composeNaverBody(job);
  const paragraphs = composed.split(/\n{2,}/).map((p) => p.replace(/\r/g, '').trim()).filter(Boolean);
  for (let i = 0; i < paragraphs.length; i++) {
    const lines = paragraphs[i].split('\n');
    for (let k = 0; k < lines.length; k++) {
      if (lines[k]) await page.keyboard.insertText(lines[k]);
      if (k < lines.length - 1) await page.keyboard.press('Shift+Enter');
    }
    if (i < paragraphs.length - 1) { await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); }
    await step();
  }
  await checkPage(page);

  // 사진 ≤4 — 미리 내려받은 파일을 파일 입력에 넣는다(서버는 참조만 저장 · 사진은 PC 로컬에서 올라간다)
  const files = (imageFiles || []).slice(0, 4);
  for (const f of files) {
    const input = await pickVisible(page, NAVER_BLOG.imageInput, 800);
    if (!input) { log('사진 입력 칸을 찾지 못했어요 — 사진 없이 계속해요.'); break; }
    try { await input.setInputFiles(f); } catch { log('사진 한 장을 넣지 못했어요 — 나머지로 계속해요.'); }
    await wait(randomBetween(1200, 2500, rng));
    await checkPage(page);
  }

  // 발행 — 버튼을 누르고, 확인 창이 있으면 한 번 더 누른다(이 단계가 유일한 자동 클릭).
  const pub = await pickVisible(page, NAVER_BLOG.publishButton, 1500);
  if (!pub) throw new Error('발행 버튼을 찾지 못했어요.');
  await pub.click();
  await wait(1200);
  const confirm = await pickVisible(page, NAVER_BLOG.publishConfirm, 1500);
  if (confirm) { await confirm.click(); }
  await wait(2500);
  await checkPage(page);

  // 올라간 글 주소를 찾는다(최대 20초) — 주소 표 띠·PostView·주소창을 차례로 본다.
  let url = null;
  for (let i = 0; i < 20 && !url; i++) {
    const sig = await checkPage(page);
    url = normalizeNaverPostUrl(sig.url, job.blogId);
    if (!url) {
      try {
        const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map((a) => a.href).slice(0, 200));
        for (const h of hrefs) { url = normalizeNaverPostUrl(h, job.blogId); if (url) break; }
      } catch { /* ignore */ }
    }
    if (!url) await wait(1000);
  }
  if (!url) throw new Error('발행된 글 주소를 찾지 못했어요.');
  return {url, postId: String(job.postId)};
}

export {AnomalyError};
