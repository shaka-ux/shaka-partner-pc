// OS 예약 — macOS launchd plist · Windows 작업 스케줄러 XML · Linux crontab 한 줄.
//   · 매일 at(기본 08:30) + 랜덤 지연(jitter, 기본 45분) → '08:30~09:15 사이'에 한 번 돈다.
//   · PC 가 꺼져 있거나 로그아웃 상태면 그날은 건너뛴다(OS 정책: 다음에 켜졌을 때 한 번).
//   · 로그온한 내 계정에서만 돈다 — 내 크롬 프로필을 쓰기 때문.
import {join} from 'node:path';

export const TASK_NAME = 'ShakaPC';
export const LAUNCHD_LABEL = 'kr.shaka.pc';

const pad2 = (n) => String(n).padStart(2, '0');

/** 'HH:MM' → {hour, minute}. */
export function parseAt(at = '08:30') {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(at ?? '').trim());
  if (!m) throw new Error('시간은 24시간 HH:MM 으로 적어 주세요(예 08:30).');
  return {hour: Number(m[1]), minute: Number(m[2])};
}

export function validateJitter(jitterMin = 45) {
  const n = Math.floor(Number(jitterMin));
  if (!Number.isFinite(n) || n < 0 || n > 180) throw new Error('랜덤 지연(분)은 0~180 사이여야 해요.');
  return n;
}

export function xmlEscape(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Windows 작업 스케줄러 XML — RandomDelay PT45M · 로그온 상태에서만(InteractiveToken) · 20분 제한. */
export function windowsTaskXml({nodePath, cliPath, at = '08:30', jitterMin = 45, startDate} = {}) {
  if (!nodePath || !cliPath) throw new Error('nodePath · cliPath 가 필요해요.');
  const {hour, minute} = parseAt(at);
  const jitter = validateJitter(jitterMin);
  const date = startDate || new Date().toISOString().slice(0, 10);
  const start = `${date}T${pad2(hour)}:${pad2(minute)}:00`;
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo><Description>Shaka Partner PC auto post</Description></RegistrationInfo>',
    '  <Triggers>',
    '    <CalendarTrigger>',
    // ★ 요소 순서는 스키마(taskschedulerschema)의 sequence 그대로 — Enabled → StartBoundary → RandomDelay → ScheduleByDay.
    //   순서가 어긋나면 schtasks /Create /XML 이 "The task XML is malformed" 로 거절한다.
    '      <Enabled>true</Enabled>',
    `      <StartBoundary>${xmlEscape(start)}</StartBoundary>`,
    `      <RandomDelay>PT${jitter}M</RandomDelay>`,
    '      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>',
    '    </CalendarTrigger>',
    '  </Triggers>',
    '  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>',
    '  <Settings>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <ExecutionTimeLimit>PT20M</ExecutionTimeLimit>',
    '  </Settings>',
    '  <Actions><Exec>',
    `    <Command>${xmlEscape(nodePath)}</Command>`,
    `    <Arguments>${xmlEscape('"' + cliPath + '" run --scheduled')}</Arguments>`,
    '  </Exec></Actions>',
    '</Task>',
    '',
  ].join('\n');
}

/** macOS launchd plist — 매일 at, 시작 전 0~jitter 분 랜덤 sleep. */
export function macLaunchPlist({nodePath, cliPath, at = '08:30', jitterMin = 45, logDir} = {}) {
  if (!nodePath || !cliPath) throw new Error('nodePath · cliPath 가 필요해요.');
  const {hour, minute} = parseAt(at);
  const jitter = validateJitter(jitterMin);
  const maxSleep = Math.max(0, jitter * 60);
  const logs = logDir || join(cliPath, '..', '..', 'logs');
  const sh = `sleep $(( RANDOM % ${maxSleep + 1} )); exec "${nodePath}" "${cliPath}" run --scheduled`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key><string>${LAUNCHD_LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array><string>/bin/sh</string><string>-c</string>',
    `    <string>${xmlEscape(sh)}</string></array>`,
    '  <key>StartCalendarInterval</key>',
    `  <dict><key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>${minute}</integer></dict>`,
    '  <key>RunAtLoad</key><false/>',
    `  <key>StandardOutPath</key><string>${xmlEscape(join(logs, 'launchd.out.log'))}</string>`,
    `  <key>StandardErrorPath</key><string>${xmlEscape(join(logs, 'launchd.err.log'))}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Linux — crontab 에 붙여넣을 한 줄(자동 등록은 하지 않는다).
 *   · crontab 은 `%` 를 줄바꿈으로 바꾼다 → `\%` 로 이스케이프(cron 이 먼저 풀어 셸에 `%` 를 넘긴다).
 *   · `RANDOM` 은 bash 전용이라 /bin/sh(dash) 에서는 빈 값이다 → `bash -c` 로 감싼다.
 */
export function linuxCronLine({nodePath, cliPath, at = '08:30', jitterMin = 45} = {}) {
  if (!nodePath || !cliPath) throw new Error('nodePath · cliPath 가 필요해요.');
  const {hour, minute} = parseAt(at);
  const jitter = validateJitter(jitterMin);
  const inner = `sleep $((RANDOM % ${jitter * 60 + 1})); exec "${nodePath}" "${cliPath}" run --scheduled`;
  return `${minute} ${hour} * * * bash -c '${inner.replace(/%/g, '\\%')}'`;
}

/**
 * Windows 작업 스케줄러(`schtasks /Create /XML`)는 UTF-16LE(BOM) XML 만 읽는다 — UTF-8 파일은
 * "The task XML is malformed" 로 거절된다. 선언(encoding="UTF-16")과 실제 바이트를 맞춘다.
 */
export function taskXmlUtf16Bytes(xml) {
  return Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(String(xml ?? ''), 'utf16le')]);
}

/**
 * 이 컴퓨터의 예약 파일·명령 계획.
 * @returns {{kind:'schtasks'|'launchd'|'cron', filePath:string, content:string, install:string[][], remove:string[][]}}
 */
export function schedulePlan({platform = process.platform, home, nodePath, cliPath, at = '08:30', jitterMin = 45, uid = 0} = {}) {
  if (!home) throw new Error('home 이 필요해요.');
  if (platform === 'win32') {
    const filePath = join(home, '.shaka-pc', 'shaka-pc-task.xml');
    return {
      kind: 'schtasks',
      filePath,
      content: windowsTaskXml({nodePath, cliPath, at, jitterMin}),
      install: [['schtasks', ['/Create', '/TN', TASK_NAME, '/XML', filePath, '/F']]],
      remove: [['schtasks', ['/Delete', '/TN', TASK_NAME, '/F']]],
    };
  }
  if (platform === 'darwin') {
    const filePath = join(home, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
    return {
      kind: 'launchd',
      filePath,
      content: macLaunchPlist({nodePath, cliPath, at, jitterMin, logDir: join(home, '.shaka-pc', 'logs')}),
      install: [
        ['launchctl', ['bootout', `gui/${uid}`, filePath]],
        ['launchctl', ['bootstrap', `gui/${uid}`, filePath]],
      ],
      remove: [['launchctl', ['bootout', `gui/${uid}`, filePath]]],
    };
  }
  const filePath = join(home, '.shaka-pc', 'shaka-pc.cron');
  return {
    kind: 'cron',
    filePath,
    content: linuxCronLine({nodePath, cliPath, at, jitterMin}) + '\n',
    install: [],
    remove: [],
  };
}

/** 다음 실행 시각(대략) — at + 랜덤 지연 상한까지. 화면 '다음 실행' 안내용. */
export function nextRunAt({at = '08:30', jitterMin = 45, now = new Date()} = {}) {
  const {hour, minute} = parseAt(at);
  const n = new Date(now);
  const kstNow = new Date(n.getTime() + 9 * 3600 * 1000);
  const y = kstNow.getUTCFullYear(), mo = kstNow.getUTCMonth(), d = kstNow.getUTCDate();
  let target = Date.UTC(y, mo, d, hour - 9, minute, 0);
  if (target <= now.getTime()) target = Date.UTC(y, mo, d + 1, hour - 9, minute, 0);
  return new Date(target).toISOString();
}

/** '08:30~09:15 사이' 라벨. */
export function windowLabel(at = '08:30', jitterMin = 45) {
  const {hour, minute} = parseAt(at);
  const jitter = validateJitter(jitterMin);
  const startMin = hour * 60 + minute;
  const endMin = startMin + jitter;
  return `${pad2(hour)}:${pad2(minute)}~${pad2(Math.floor(endMin / 60) % 24)}:${pad2(endMin % 60)}`;
}
