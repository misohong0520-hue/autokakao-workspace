// One isolated request per process; credentials and message text arrive via pipes.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Long } from "bson";
import { account, store, query } from "../../backend/src/kakao/store.ts";
import { LocoSession } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/protocol/session.js";
import { LocoConnection } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/protocol/connection.js";
import { refreshKakaoOAuthToken } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/auth/oauth-refresh.js";
import { decimal, inspectionError } from "./inspection.mjs";
import {
  atomic,
  protocolPaths,
  readCredentials,
  saveCredentials,
  acquireProtocolLock,
} from "./runtime.mjs";
import {
  normalizeDelivery,
  resolveTarget,
  guardDeliveryPackets,
  performDelivery,
  packetStatus,
  parseDeliveryRecord,
} from "./delivery.mjs";
import { uploadPhoto } from "./image-upload.mjs";

// 별도 프로세스 안에서 로컬 계정·목적지 → 계정 잠금 → 저장 인증 → 서버 계정 대조 순서로 준비한다.
// 토큰 갱신과 실제 발송을 같은 잠금으로 보호하고 종료 시 연결·잠금을 정리한다.
let credentials, session, lock, boundary;
const abort = new AbortController();
const timer = setTimeout(() => {
  abort.abort();
  session?.close();
  setTimeout(() => process.exit(2), 1000).unref();
}, 150000);
try {
  if (process.platform !== "win32") throw inspectionError("windows_required");
  let input = "";
  let inputBytes = 0;
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
    inputBytes += Buffer.byteLength(chunk);
    if (inputBytes > 24 * 1024 * 1024)
      throw inspectionError("invalid_send_request");
  }
  const request = normalizeDelivery(JSON.parse(input));
  input = "";
  const a = await account(request.user);
  if (a.hash !== request.user) throw inspectionError("saved_account_mismatch");
  const db = await store(a, "chat_data/chatListInfo.edb");
  const local = query(db, "SELECT chatId,chatRoomTitle,type FROM chatRoomList");
  const target = resolveTarget(local, request),
    self = resolveTarget(local, { me: true });
  lock = await acquireProtocolLock(protocolPaths(a.hash).scope, {
    onLost: () => abort.abort(),
  });
  const file = request.requestId
    ? join(protocolPaths(a.hash).outbox, `${request.requestId}.json`)
    : null;
  const journal = {
    async load() {
      try {
        return JSON.parse(await readFile(file, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw inspectionError("invalid_delivery_record");
      }
    },
    async save(record) {
      await atomic(file, JSON.stringify(record));
    },
  };
  // A previous acknowledgement/uncertain attempt can be recovered while logged out.
  // 이미 시작한 요청은 인증/네트워크에 다시 연결하지 않고 outbox의 결과를 반환할 수 있다.
  if (!request.dryRun) {
    const existing = await journal.load();
    if (existing && parseDeliveryRecord(existing).state !== "prepared") {
      const result = await performDelivery({ request, target, journal });
      console.log(JSON.stringify({ ok: true, result }));
      process.exitCode = 0;
    } else await deliver();
  } else await deliver();
  async function deliver() {
    boundary = guardDeliveryPackets(LocoConnection, {
      target,
      selfId: self.chatId,
      text: request.text,
      image: request.photo,
      allowWrite: !request.dryRun,
      signal: abort.signal,
    });
    credentials = await readCredentials(a.hash);
    const connect = async () => {
      session = new LocoSession();
      const login = await session.login(
        credentials.access_token,
        credentials.user_id,
        credentials.device_uuid,
        undefined,
        "tablet",
      );
      if (decimal(login.userId) !== credentials.user_id)
        throw inspectionError("identity_mismatch");
      const packet = await session.getChannelInfo(Long.fromString(self.chatId));
      if (
        packetStatus(packet) !== 0 ||
        decimal(packet.body.chatInfo?.chatId) !== self.chatId ||
        packet.body.chatInfo?.type !== "MemoChat"
      )
        throw inspectionError("local_account_mismatch");
    };
    try {
      await connect();
    } catch (error) {
      session?.close();
      if (error.code !== "invalid_access_token" || !credentials.refresh_token)
        throw error;
      const renewed = await refreshKakaoOAuthToken({
        accessToken: credentials.access_token,
        refreshToken: credentials.refresh_token,
        deviceUuid: credentials.device_uuid,
      });
      credentials.access_token = renewed.accessToken;
      credentials.refresh_token = renewed.refreshToken;
      await saveCredentials(a.hash, credentials);
      await connect();
    }
    const result = await performDelivery({
      request,
      target,
      session,
      userId: credentials.user_id,
      journal,
      boundary,
      sendImage: uploadPhoto,
    });
    console.log(JSON.stringify({ ok: true, result }));
  }
} catch (error) {
  const known = new Set([
    "windows_required",
    "invalid_send_request",
    "target_not_found",
    "target_mismatch",
    "target_left",
    "target_unavailable",
    "login_required",
    "invalid_saved_session",
    "saved_account_mismatch",
    "local_account_mismatch",
    "identity_mismatch",
    "invalid_access_token",
    "refresh_rejected",
    "refresh_timeout",
    "refresh_request_failed",
    "protocol_busy",
    "operation_cancelled",
    "request_id_conflict",
    "invalid_delivery_record",
    "invalid_image",
    "image_too_large",
  ]);
  console.log(
    JSON.stringify({
      ok: false,
      code: known.has(error?.code) ? error.code : "protocol_operation_failed",
    }),
  );
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  session?.close();
  boundary?.restore();
  if (credentials) {
    credentials.access_token = "";
    credentials.refresh_token = "";
  }
  if (lock) await lock.release();
}
