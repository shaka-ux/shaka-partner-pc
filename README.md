# 샤카 파트너즈 PC 자동 올리기 (`shaka-partner-pc`)

PC에서 한 번 설치하면, 매일 아침 내 PC의 크롬으로 **오늘의 글**을 꺼내 제목·본문·사진·링크를 채우고 **[발행] 버튼까지 눌러** 샤카에 올린 주소를 보고하는 작은 프로그램입니다.

- 글·사진은 샤카가 미리 준비합니다(`GET /api/v1/pc/jobs`) — 같은 차종·같은 각도 글이 겹치지 않게 배정된 오늘의 글 1편.
- 워드프레스는 브라우저를 열지 않고 서버가 대신 올립니다.
- **비밀번호는 샤카로 절대 전송하지 않습니다.** 로그인은 언제나 내 PC에 열린 크롬 창에서 직접 합니다.

---

## 내 PC AI (4대장) 중 하나에 이 한 줄을 붙여넣으세요

> PC 화면(https://partner.shaka.kr/pc)에서 **[설치 명령 1줄 복사]** 를 누르면 내 코드(`SHAKA-XXXX`)와 내 PC AI 에 맞는 정확한 한 줄이 복사됩니다. 코드는 10분·1회용입니다.

- **ChatGPT 데스크톱** — 앱 열기 → Codex 대화에서 붙여넣기 → [허용] 누르기
- **Claude 데스크톱** — 앱 열기 → **Code** 탭에 붙여넣기 → [승인] 누르기
- **Manus Studio** — `Work locally` 켜기 → 채팅에 붙여넣기 → [승인] 누르기
- **Grok Bot** — 앱 열기 → 개인 대화에 붙여넣기 → [허용] 누르기

붙여넣는 한 줄은 이런 모양입니다(맥·리눅스):

```
샤카 파트너즈 PC 자동 올리기를 설치해 줘. 내 컴퓨터 터미널에서 이 명령 1줄을 그대로 실행하고, 결과만 알려 줘: curl -fsSL https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.sh | bash -s -- --code SHAKA-7K2M --engine chatgpt
```

윈도우(PowerShell):

```
샤카 파트너즈 PC 자동 올리기를 설치해 줘. 내 컴퓨터 PowerShell에서 이 명령 1줄을 그대로 실행하고, 결과만 알려 줘: irm https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.ps1 -OutFile "$env:TEMP\shaka-pc.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\shaka-pc.ps1" -Code SHAKA-7K2M -Engine chatgpt
```

AI 가 명령을 못 돌리면 터미널(맥·리눅스) 또는 PowerShell(윈도우)에 직접 붙여넣어도 됩니다.

---

## 직접 설치하기

**macOS · Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.sh | bash -s -- --code SHAKA-XXXX --engine chatgpt
```

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/shaka-ux/shaka-partner-pc/main/install.ps1 -OutFile "$env:TEMP\shaka-pc.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\shaka-pc.ps1" -Code SHAKA-XXXX -Engine chatgpt
```

설치 스크립트가 하는 일:
1. Node 20 이상이 없으면 홈 폴더(`~/.shaka-pc/node` 또는 `%LOCALAPPDATA%\ShakaPartnerPC\node`)에 LTS 를 내려받습니다 — 관리자 권한 없음 · PATH 안 건드림.
2. 이 저장소를 `~/.shaka-pc/app` 에 받습니다.
3. `pair --code SHAKA-XXXX --engine <chatgpt|claude|manus|grok>` 로 계정을 연결합니다 — 받은 열쇠(`pk_…`)는 `~/.shaka-pc/config.json` 에 **0600**(나만 읽기)으로 저장.

그다음 세 줄:

```bash
shaka-partner-pc login --channel blog          # 열린 크롬 창에서 직접 로그인 (2단계 인증 포함)
shaka-partner-pc run --dry-run                 # 오늘 할 일 미리 보기 (올리지 않음)
shaka-partner-pc schedule install --at 08:30   # 매일 08:30~09:15 사이 자동 실행 등록
```

> `shaka-partner-pc` 명령은 설치 스크립트가 만든 실행 파일입니다. 없으면 `~/.shaka-pc/bin/shaka-partner-pc` 를 그대로 쓰세요.

---

## 명령 8개

| 명령 | 하는 일 |
|---|---|
| `pair --code SHAKA-XXXX --engine <chatgpt\|claude\|manus\|grok>` | 계정 연결 — 이 PC 전용 열쇠를 0600 으로 저장 |
| `login [--channel blog,tistory]` | 전용 프로필의 크롬 창을 열어 **직접** 로그인 → 확인되면 상태를 보고 |
| `run [--dry-run] [--channel blog] [--scheduled]` | 오늘의 글 받기 → 안전장치 → 15~60분 대기 → 쓰기 → 발행 → 주소 보고 |
| `status` | 연결·예약·마지막 실행 보기 (열쇠는 가려서 표시) |
| `pause` | 잠시 멈춤 — 예약이 와도 아무것도 올리지 않음 |
| `resume` | 다시 시작 |
| `schedule [install\|remove\|print] [--at 08:30] [--jitter 45]` | macOS launchd · Windows 작업 스케줄러 · Linux crontab |
| `uninstall` | 예약과 연결을 지움 |

종료 코드: `0` 정상 · `1` 오류 · `2` 안전장치로 중단 · `3` 이상 신호(샤카에 알림 보고됨).

---

## 5대 안전장치 (하드코딩 — 설정·명령줄·환경변수로 못 바꿈)

1. **매체별 하루 1편 상한** — 네이버 블로그 1 · 티스토리 1 (하루 합계 2) · 서버도 같은 숫자로 거절합니다.
2. **발행 전 15~60분 랜덤 대기** — 동작 사이에도 0.4~1.2초 랜덤 지연.
3. **23:00~07:59 (한국 시간)에는 올리지 않습니다** — 서버가 내려준 권장 시간대 창을 벗어나면 오늘은 건너뜁니다.
4. **전용 로컬 크롬 프로필만** — `~/.shaka-pc/chrome-profile` · 내 PC 에 설치된 Chrome/Edge 를 **화면 있는 창**으로만 씁니다(헤드리스 금지 · 기본 크롬 프로필은 건드리지 않음).
5. **이상 신호 1회 → 즉시 중단** — 로봇 확인(캡차)·보호조치·로그인 풀림이 보이면 그 자리에서 멈추고 다시 시도하지 않으며, 샤카에 알려 폰으로 알림이 옵니다.

추가 방어: 원격 정지(서버가 `killSwitch` 를 내려주면 즉시 종료) · 보내기 전 비밀번호·쿠키 패턴 검사(발견 시 전송 거부).

---

## 보안 원칙

- **비밀번호·쿠키·세션 값은 샤카 서버로 보내지 않습니다.** 이 프로그램은 비밀번호를 묻지도, 읽지도 않습니다.
- 로그인 쿠키는 크롬이 전용 프로필 폴더에만 보관합니다 — 우리 코드는 쿠키를 읽지 않습니다.
- 서버에 보내는 것은 정해진 필드뿐입니다(상태·버전·공개 아이디·공개 프로필 주소·발행한 글 주소). 비밀번호·쿠키 같은 필드가 섞이면 서버가 거절합니다.
- 열쇠(`pk_…`)는 `~/.shaka-pc/config.json` 에 0600 으로 저장됩니다. PC 화면의 **[연결 해제]** 또는 `shaka-partner-pc uninstall` 로 언제든 폐기할 수 있습니다.
- 실패 스크린샷은 PC 로컬에만 남습니다(서버 업로드 없음).

---

## 정직하게 알려 드립니다

- 네이버 등 일부 곳은 프로그램으로 올리는 것을 금지합니다. 그래서 **하루 1편 · 천천히 · 본인 PC 에서만** 올리고, 캡차가 뜨면 바로 멈춥니다. 그래도 **계정 제한 위험을 0으로 만들 수는 없습니다.**
- 화면 요소 위치(`src/selectors.mjs`)는 2026-12 기준으로 적어 둔 값입니다. **실제 로그인 계정으로 발행까지 해 본 실기 검증은 아직 없습니다.** 매체 에디터가 바뀌면 프로그램이 `failed` 로 멈추고, 그때 새 버전이 필요합니다.
- 예약은 로그온한 내 계정에서만 돕니다. PC 가 꺼져 있으면 그날은 건너뜁니다.

---

## 개발자용

```
bin/shaka-pc.mjs        명령줄 8개 (pair · login · run · status · pause · resume · schedule · uninstall)
src/safety.mjs          5대 안전장치 상수·검사 · 이상 신호 판정 (순수)
src/config.mjs          ~/.shaka-pc/config.json(0600) · state.json
src/api.mjs             샤카 서버 클라이언트 (재시도 0 · 비밀 패턴 전송 거부)
src/selectors.mjs       화면 요소 위치 (naver-blog@2026-12 · tistory@2026-12)
src/adapters/           wordpress(서버 위임) · naver-blog · tistory
src/schedule.mjs        launchd plist · 작업 스케줄러 XML · crontab 줄
test/                   node --test test/
```

서버 계약(`pc-v1` · `Authorization: Bearer pk_`):

| 엔드포인트 | 용도 |
|---|---|
| `POST /api/v1/pickle/pair` | `{code, agent:{name:'PC 자동화', platform:'mcp', version:'pc:<engine>'}}` → `pk_` |
| `GET /api/v1/pc/jobs?contract=pc-v1&channels=blog,tistory` | 오늘의 글·사진·추적 링크·글쓰기 주소·권장 시간대 + 안전 상수 |
| `POST /api/v1/pc/heartbeat` | 엔진·OS·버전·다음 실행·곳별 상태 (`ok` · `login_expired` · `captcha_needed` · `protected` · `paused`) |
| `POST /api/v1/pc/event` | `published` · `failed` · `captcha_needed` · `login_expired` · `protected` · `run_started` · `run_finished` |
| `POST /api/v1/pc/publish` | 워드프레스 서버 위임 발행 |
| `POST /api/v1/pc/disconnect` | 이 PC 의 열쇠 폐기 |

테스트:

```bash
node --test test/            # 안전장치 상수·판정 · CLI(pair/config 0600 · dry-run · 이상 신호 · 예약 파일)
bash -n install.sh
```

`playwright-core` 는 선택 의존성입니다(내 PC 의 Chrome/Edge 를 그대로 씁니다 — 브라우저 다운로드 없음).

MIT License © 2026 THE MIDNIGHT INC
