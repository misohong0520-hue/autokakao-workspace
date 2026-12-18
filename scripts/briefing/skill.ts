import { run } from "../../backend/src/kakao/engine";

export const sourceTitle = "[AI] 정보 공유방";
export const destinationTitle = "AI INSIGHT";
// 기존 호출부의 함수 이름을 유지하는 TypeScript 어댑터다. 운영 중 원본 스킬 파일을 읽거나 실행하지 않는다.
// 원본과의 일치 검사는 backend/test/original-skill.ts의 선택적 비교 테스트에서만 수행한다.
export async function skill<T>(...args: string[]): Promise<T> {
  if (args[0] === "read" && new Date().getTimezoneOffset() !== -540)
    throw new Error(
      "브리핑의 날짜 해석을 위해 Windows 시간대를 한국 시간으로 설정해야 합니다.",
    );
  // SKILL.md command contract, ported to Node.js and the Windows native bridge.
  // No PowerShell fallback, key-scan breakpoint, or key-recovery timeout.
  return (await run(args[0], args.slice(1))) as T;
}

export interface Message {
  time: string;
  author: string;
  text: string;
  type: number;
}
export interface Room {
  chatId: string;
  title: string;
}
export interface WindowInfo {
  title: string;
  hwnd: number;
  isMain: boolean;
}

export function yesterday(now = Date.now()) {
  return new Date(now + 9 * 3600000 - 86400000).toISOString().slice(0, 10);
}

export function dayDate(day: string) {
  const date = new Date(day + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day
  )
    throw new Error("날짜는 YYYY-MM-DD 형식이어야 합니다.");
  return date;
}

export async function rooms(accountId: string) {
  const result = await skill<{ source: string; rooms: Room[] }>(
    "rooms",
    "--user",
    accountId,
  );
  if (result.source !== "decrypted-store" || !Array.isArray(result.rooms))
    throw new Error("Node 엔진의 방 목록을 읽지 못했습니다.");
  return result.rooms;
}

export async function identity() {
  const state = await skill<{ loggedIn: boolean; activeAccount: string }>(
    "ping",
  );
  if (!state.loggedIn || !state.activeAccount)
    throw new Error("카카오톡 실행과 로그인이 필요합니다.");
  return state.activeAccount;
}

// 최근 기록부터 범위를 늘려 한국 날짜 하루의 모든 대화를 모은다. 첫 조회 건수만으로 요약하지 않는다.
export async function readDay(accountId: string, room: Room, day: string) {
  dayDate(day);
  let n = 100;
  for (;;) {
    const result = await skill<{
      chatId: string;
      room: string;
      count: number;
      messages: Message[] | Message | null;
    }>("read", room.title, "--n", String(n), "--user", accountId);
    if (String(result.chatId) !== room.chatId || result.room !== room.title)
      throw new Error("읽은 방의 ID가 등록한 방과 다릅니다.");
    const messages =
      result.messages == null
        ? []
        : Array.isArray(result.messages)
          ? result.messages
          : [result.messages];
    if (
      !messages.every(
        (m) => typeof m.time === "string" && typeof m.text === "string",
      )
    )
      throw new Error("메시지 형식이 올바르지 않습니다.");
    const start = day + " 00:00:00";
    if (result.count < n || messages.some((m) => m.time < start)) {
      return messages
        .filter((m) => m.time.slice(0, 10) === day)
        .sort((a, b) => a.time.localeCompare(b.time));
    }
    if (n > 1000000)
      throw new Error("읽기 범위가 커서 날짜 시작 경계를 확인하지 못했습니다.");
    n *= 2;
  }
}

export async function windows() {
  const result = await skill<{ running: boolean; windows: WindowInfo[] }>(
    "windows",
  );
  if (!Array.isArray(result.windows))
    throw new Error("Node 엔진의 열린 창 목록 응답이 올바르지 않습니다.");
  return result.windows.filter((w) => !w.isMain);
}
