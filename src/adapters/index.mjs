// 채널 → 어댑터. 브라우저 채널(blog · tistory)과 서버 위임 채널(wordpress)을 가른다.
import * as naverBlog from './naver-blog.mjs';
import * as tistory from './tistory.mjs';
import * as wordpress from './wordpress.mjs';

export {naverBlog, tistory, wordpress};

/** 내 PC 의 크롬으로 올리는 곳 — 서버 PC_BROWSER_CHANNELS 와 같은 값. */
export const BROWSER_CHANNELS = Object.freeze(['blog', 'tistory']);
/** 서버가 대신 올리는 곳 — 런너는 브라우저를 열지 않는다. */
export const SERVER_CHANNELS = Object.freeze(['wordpress']);

export function browserAdapterOf(channelKey) {
  if (channelKey === 'blog') return naverBlog;
  if (channelKey === 'tistory') return tistory;
  return null;
}

export function adapterOf(channelKey) {
  if (channelKey === 'wordpress') return wordpress;
  return browserAdapterOf(channelKey);
}
