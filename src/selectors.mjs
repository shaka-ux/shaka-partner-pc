// 화면 요소 위치(셀렉터)를 한 곳에 모은다 — 에디터 모양이 바뀌면 여기만 고치고 새 버전을 낸다.
//   ※ 실제 로그인 계정으로 확인한 값이 최신이고, 아래 값은 2026-12 기준으로 적어 둔 것이다.
//      매체 에디터가 바뀌면 'failed' 로 멈추고 새 버전을 안내한다(억지로 우회하지 않는다).

export const SELECTOR_VERSION = Object.freeze({
  naverBlog: 'naver-blog@2026-12',
  tistory: 'tistory@2026-12',
});

export const NAVER_BLOG = Object.freeze({
  version: SELECTOR_VERSION.naverBlog,
  editorReady: ['.se-title-text', '.se-component', 'div[contenteditable="true"]'],
  title: ['.se-title-text .se-text-paragraph', '.se-title-text', '.se-documentTitle .se-text-paragraph'],
  body: ['.se-component.se-text .se-text-paragraph', '.se-main-container .se-text-paragraph'],
  imageInput: ['input[type="file"]'],
  publishButton: ['button:has-text("발행")', 'button.se-publish-button', 'button[class*="publish"]'],
  publishConfirm: ['button:has-text("발행")', '.se-popup-button-confirm', 'button:has-text("확인")'],
  /** 발행 뒤 글 주소 모양 — blog.naver.com/{아이디}/{숫자} 또는 PostView.naver?logNo=숫자 */
  postUrl: /blog\.naver\.com\/([A-Za-z0-9._-]+)\/(\d{5,})|logNo=(\d{5,})/,
});

export const TISTORY = Object.freeze({
  version: SELECTOR_VERSION.tistory,
  editorReady: ['#post-title-inp', '.ProseMirror', 'iframe#editor_toolbar', '#editor'],
  title: ['#post-title-inp', 'input[name="title"]'],
  bodyFrame: ['iframe#editor_toolbar', 'iframe.tox-edit-area__iframe', 'iframe'],
  body: ['.ProseMirror', 'body[contenteditable="true"]', 'div[contenteditable="true"]'],
  imageInput: ['input[type="file"]'],
  publishButton: ['button.btn_publish', 'button:has-text("완료")'],
  publishConfirm: ['button:has-text("발행")', 'button.btn_publish', 'label:has-text("공개") + * button'],
  postUrl: /([a-z0-9-]+)\.tistory\.com\/(?:entry\/[^/?#]+|\d{1,})/i,
});

/** 첫 번째로 실제로 보이는 것 — Playwright Locator 를 넘겨받아 고른다(테스트에서는 함수만 확인). */
export async function pickVisible(scope, selectors, timeoutMs = 5000) {
  for (const sel of selectors) {
    try {
      const loc = scope.locator(sel).first();
      if (await loc.count() > 0 && await loc.isVisible()) return loc;
    } catch { /* 다음 후보 */ }
  }
  return null;
}
