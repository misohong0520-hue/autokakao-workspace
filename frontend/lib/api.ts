// 공통 HTTP 클라이언트와 응답 타입. 오래 걸리는 명령은 접수한 작업 ID로 완료 결과를 폴링한다.
import axios from "axios";
export const mentor = process.env.NEXT_PUBLIC_WORKSPACE === "mentor";
export const API_URL = mentor
  ? "/mission-api/workspace"
  : process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";
export const api = axios.create({ baseURL: API_URL });
let workspaceDevice: string | null = null;
export function setWorkspaceDevice(device: string | null) { workspaceDevice = device; }
api.interceptors.request.use((config) => {
  if (mentor) config.headers.set("X-Workspace-Device", workspaceDevice ?? "sample");
  return config;
});
export interface Job {
  id: string;
  command: string;
  state: "queued" | "running" | "done" | "failed";
  createdAt: string;
  finishedAt?: string;
  result?: unknown;
  error?: string;
}
export interface Room {
  accountId: string;
  chatId: string;
  title: string;
  members: string;
  unread: string;
  keyCached: boolean;
  lastMessage: string | null;
  lastUpdated: string | null;
  serverStatus?: ServerRoomStatus;
}
export type ServerRoomStatus =
  "listed" | "metadata-available" | "left" | "unavailable" | "unchecked";
export interface ServerInventory {
  state: "missing" | "invalid" | "ready";
  observedAt: string | null;
  completedAt: string | null;
  listComplete: boolean;
  probeComplete: boolean;
  localCount: number;
  snapshotLocalCount: number | null;
  serverCount: number | null;
  listedLocalCount: number;
  localOnlyCount: number | null;
  serverOnlyCount: number | null;
  counts: Record<ServerRoomStatus, number>;
}
export interface Status {
  engine: string;
  source?: string;
  appInstalled: boolean;
  running: boolean;
  loggedIn: boolean;
  activeAccount: string | null;
  accountCount: number;
  cachedKeys: number;
  storeReadable: boolean;
  version: string | null;
}
/** 접수 성공은 실행 완료가 아니다. done/failed가 될 때까지 기다려 최종 결과를 반환한다. */
export async function execute<T>(body: Record<string, unknown>): Promise<T> {
  const { data: created } = await api.post<Job>("/api/jobs", body);
  return waitForJob<T>(created.id);
}
export async function waitForJob<T>(id: string): Promise<T> {
  for (;;) {
    await new Promise((r) => setTimeout(r, 350));
    const { data: job } = await api.get<Job>(`/api/jobs/${id}`);
    if (job.state === "failed") throw new Error(job.error ?? "실행 실패");
    if (job.state === "done") return job.result as T;
  }
}
export interface ProtocolSession {
  workspaceReady?: boolean;
  accountId: string;
  platform: string;
  encryptedSessionSaved: boolean;
  savedAt: string | null;
  validity: "not-checked";
}
export interface ProtocolReceipt {
  transport: "protocol";
  status:
    "dry-run" | "prepared" | "sent" | "submitted" | "uncertain" | "rejected";
  accountId: string;
  chatId: string;
  requestId?: string;
  title?: string;
  characters?: number;
  requiresWindow?: false;
  messagesSent?: 0;
  logId?: string | null;
  sentAt?: number | null;
  statusCode?: number | null;
  verifiedBy?: "server-log" | null;
  replayed?: boolean;
  updatedAt?: string;
  checkedAt?: string;
  media?: {
    mime: "image/png" | "image/jpeg";
    width: number;
    height: number;
    bytes: number;
    sha256: string;
  };
  mediaVerifiedBy?: "download-sha256" | "attachment-sha1" | null;
}
export async function connectProtocolAccount(user: string) {
  const { data } = await api.post<Job>("/api/protocol/login", { user });
  return waitForJob<{ connected: boolean; accountId: string }>(data.id);
}
// 결과 조회 전용이다. 기존 요청의 발송 API를 다시 호출하지 않는다.
export async function protocolReceipt(user: string, requestId: string) {
  const { data } = await api.get<ProtocolReceipt>(
    `/api/protocol/receipts/${requestId}`,
    { params: { user } },
  );
  return data;
}
export function errorText(error: unknown) {
  if (axios.isAxiosError(error))
    return String(error.response?.data?.error ?? error.message);
  return error instanceof Error ? error.message : String(error);
}
