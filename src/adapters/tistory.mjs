// 티스토리 어댑터 — 네이버 블로그와 같은 구조(전용 크롬 프로필 · 제목·본문·사진 → [완료] → [발행] → 글 주소).
//   ⚠ 정직: 요소 위치(selectors.mjs)와 동작은 2026-12 기준으로 적어 둔 값이다.
//      실제 로그인 계정으로 발행까지 해 본 실기 검증은 아직 없다(대표 PC 실기 필요).
import {
  SAFETY, AnomalyError, assertNoAnomaly, assertNotQuietHours, classifyAnomaly, randomBetween,
} from '../safety.mjs';
import {TISTORY, SELECTOR_VERSION, pickVisible} from '../selectors.mjs';

export const CHANNEL = 'tistory';
export const ADAPTER_VERSION = SELECTOR_VERSION.tistory;

/** 발행된 글 주소 — {블로그}.tistory.com/{글번호} 또는 /entry/{슬러그}. */
export function normalizeTistoryPostUrl(raw) {
  const s = String(raw ?? '');
  const m = /https?:\/\/[a-z0-9-]+\.tistory\.com\/(?:entry\/[^/?#\s]+|\d+)/i.exec(s);
  return m ? m[0] : null;
}

export function composeTistoryBody(job) {
  const parts = [];
  const body = String(job?.bodyText ?? '').trim();
  if (body) parts.push(body);
  const link = String(job?.trackingLink ?? '').trim();
  if (link && !body.includes(link)) parts.push(link);
  const tags = Array.isArray(job?.hashtags) ? job.hashtags.map((t) => String(t).trim()).filter(Boolean) : [];
  if (tags.length) parts.push(tags.join(' '));
  return parts.join('\n\n');
}

export function detectTistoryAnomaly({url, text}) {
  return classifyAnomaly({url, text});
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkPage(page) {
  let text = '';
  try { text = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 4000)); } catch { text = ''; }
  const url = typeof page.url === 'function' ? page.url() : '';
  assertNoAnomaly({url, text});
  return {url, text};
}

/**
 * 티스토리에 오늘의 글을 올린다.
 * @param {object} o
 * @param {import('playwright-core').Page} o.page
 * @param {object} o.job  서버 pc/jobs 의 job
 * @param {string[]} [o.imageFiles]
 * @returns {Promise<{url:string, postId:string}>}
 */
export async function publishTistory({page, job, imageFiles = [], log = () => {}, wait = sleep, rng = Math.random, now = () => new Date()}) {
  assertNotQuietHours(now());
  if (!job || job.channelKey !== CHANNEL) throw new Error('티스토리 job 이 아니에요.');
  const step = () => wait(randomBetween(SAFETY.BETWEEN_ACTION_MIN_MS, SAFETY.BETWEEN_ACTION_MAX_MS, rng));

  await page.goto(job.writeUrl, {waitUntil: 'domcontentloaded', timeout: 60000});
  await wait(1500);
  await checkPage(page);

  // 편집기(제목 칸)가 뜰 때까지 — 최대 30초
  let title = null;
  for (let i = 0; i < 30 && !title; i++) {
    title = await pickVisible(page, TISTORY.title, 800);
    if (!title) { await checkPage(page); await wait(1000); }
  }
  if (!title) throw new Error('편집 화면을 찾지 못했어요(요소가 바뀌었을 수 있어요).');

  await title.click();
  await step();
  await page.keyboard.insertText(String(job.title ?? ''));
  await step();
  await checkPage(page);

  // 본문 — 편집 영역은 iframe 안에 있을 수 있다.
  let body = null;
  let bodyScope = page;
  for (const frameSel of TISTORY.bodyFrame) {
    try {
      const el = page.locator(frameSel).first();
      if (await el.count() > 0) {
        const frame = await el.contentFrame();
        if (frame) {
          const cand = await pickVisible(frame, TISTORY.body, 800);
          if (cand) { body = cand; bodyScope = frame; break; }
        }
      }
    } catch { /* 다음 후보 */ }
  }
  if (!body) body = await pickVisible(page, TISTORY.body, 1200);
  if (!body) throw new Error('본문 칸을 찾지 못했어요.');
  await body.click();
  await step();
  const paragraphs = composeTistoryBody(job).split(/\n{2,}/).map((p) => p.replace(/\r/g, '').trim()).filter(Boolean);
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

  const files = (imageFiles || []).slice(0, 4);
  for (const f of files) {
    try {
      const input = await pickVisible(bodyScope, TISTORY.imageInput, 800);
      if (!input) { log('사진 입력 칸을 찾지 못했어요 — 사진 없이 계속해요.'); break; }
      await input.setInputFiles(f);
    } catch { log('사진 한 장을 넣지 못했어요 — 나머지로 계속해요.'); }
    await wait(randomBetween(1200, 2500, rng));
    await checkPage(page);
  }

  // [완료] → 공개(발행) 확인
  const done = await pickVisible(page, TISTORY.publishButton, 1500);
  if (!done) throw new Error('완료 버튼을 찾지 못했어요.');
  await done.click();
  await wait(1200);
  const confirm = await pickVisible(page, TISTORY.publishConfirm, 1500);
  if (confirm) await confirm.click();
  await wait(2500);
  await checkPage(page);

  let url = null;
  for (let i = 0; i < 20 && !url; i++) {
    const sig = await checkPage(page);
    url = normalizeTistoryPostUrl(sig.url);
    if (!url) {
      try {
        const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map((a) => a.href).slice(0, 200));
        for (const h of hrefs) { url = normalizeTistoryPostUrl(h); if (url) break; }
      } catch { /* ignore */ }
    }
    if (!url) await wait(1000);
  }
  if (!url) throw new Error('발행된 글 주소를 찾지 못했어요.');
  return {url, postId: String(job.postId)};
}

export {AnomalyError};
