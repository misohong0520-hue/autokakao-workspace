import { create } from "zustand";
import type { Room } from "@/lib/api";
export type View =
  | "rooms"
  | "read"
  | "grep"
  | "undo"
  | "send"
  | "sql"
  | "names"
  | "windows"
  | "keys"
  | "briefings"
  | "hotdeals"
  | "jobs";
// Zustand에는 화면 선택과 선택된 방을, React Query에는 서버 응답 캐시를 둔다.
// Room의 accountId/chatId를 함께 유지해 같은 제목의 다른 방으로 잘못 요청하지 않게 한다.
export const useWorkspace = create<{
  view: View;
  room: Room | null;
  setView: (view: View) => void;
  select: (room: Room) => void;
}>((set) => ({
  view: "rooms",
  room: null,
  setView: (view) => set({ view }),
  select: (room) => set({ room, view: "read" }),
}));
