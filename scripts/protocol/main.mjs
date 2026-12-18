// Read-only LOCO inventory. No message send, read-watermark, join or leave packets.
import { spawn } from "node:child_process";
import { readFile, mkdir, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Long } from "bson";
import { account, store, query } from "../../backend/src/kakao/store.ts";
import { LocoSession } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/protocol/session.js";
import { LocoConnection } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/protocol/connection.js";
import {
  attemptLogin,
  requestPasscode,
  registerDevice,
} from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/auth/kakao-login.js";
import { refreshKakaoOAuthToken } from "../../backend/vendor/agent-messenger/src/platforms/kakaotalk/auth/oauth-refresh.js";
import {
  classifyMetadata,
  collectServerRooms,
  createInventory,
  summarizeInventory,
  decimal,
  guardReadOnly,
  inspectionError,
} from "./inspection.mjs";
import { atomic, cleanCredentials, acquireProtocolLock } from "./runtime.mjs";

const [mode = "status", ...args] = process.argv.slice(2);
if (
  !["status", "preflight", "check-session", "inspect"].includes(mode) ||
  args.some(
    (arg, i) =>
      !["--interactive", "--restart", "--user"].includes(arg) &&
      args[i - 1] !== "--user",
  )
)
  throw Error(
    "Usage: status | preflight | check-session | inspect [--interactive] [--restart] [--user hash]",
  );
const userIndex = args.indexOf("--user");
if (userIndex >= 0 && !/^[a-f0-9]+$/i.test(args[userIndex + 1] ?? ""))
  throw Error("Invalid --user");
// 읽기 전용 CLI의 상태 로그다. 비밀번호·토큰·대화 본문 대신 단계와 집계만 출력한다.
const log = (stage, fields = {}) =>
  console.log(
    JSON.stringify({ stage, at: new Date().toISOString(), ...fields }),
  );
const report = {
  version: 1,
  startedAt: new Date().toISOString(),
  mode,
  messagesSent: 0,
  manualLogin: false,
  phoneApproval: false,
  cachedSession: false,
  tokenRefreshed: false,
};
let credentials,
  session,
  notice,
  lock,
  output,
  roomMap,
  localIds,
  inventoryFile,
  reportFile;
let cancelled = false,
  saveTail = Promise.resolve();
let forcedExit;
const helperProcesses = new Set();
const restoreGuard = guardReadOnly(
  LocoConnection,
  mode === "preflight" || mode === "status",
);

function helper(name, helperArgs, payload, visible = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-STA",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        fileURLToPath(new URL(name, import.meta.url)),
        ...helperArgs,
      ],
      { windowsHide: !visible, stdio: ["pipe", "pipe", "pipe"] },
    );
    helperProcesses.add(child);
    if (helperArgs.includes("notice")) notice = child;
    const timer = setTimeout(() => child.kill(), 5 * 60000);
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part) => {
      stdout += part;
    });
    // Helpers carry credentials through pipes; never forward their streams to logs.
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.once("error", () => reject(inspectionError("helper_start_failed")));
    child.once("close", (code) => {
      clearTimeout(timer);
      helperProcesses.delete(child);
      code === 0
        ? resolve(stdout.replace(/^\uFEFF/, "").trim())
        : reject(inspectionError("helper_failed"));
    });
    child.stdin.end(payload);
  });
}
const crypt = (action, value) =>
  helper("./session-dpapi.ps1", ["-Mode", action], value);
const acquireLock = (scope) => acquireProtocolLock(scope, { onLost: cancel });
async function saveSession(vaultFile, accountHash, value) {
  const opaque = await crypt(
    "Protect",
    JSON.stringify({
      version: 1,
      accountHash,
      credentials: cleanCredentials(value),
    }),
  );
  await atomic(vaultFile, opaque);
}
async function manualLogin(stateDir, accountHash, prior) {
  if (!args.includes("--interactive")) throw inspectionError("login_required");
  report.manualLogin = true;
  const deviceFile = join(stateDir, `device-${accountHash}.json`);
  let deviceUuid = prior?.device_uuid;
  if (!deviceUuid) {
    try {
      deviceUuid = JSON.parse(await readFile(deviceFile, "utf8")).deviceUuid;
    } catch {}
    if (!/^[a-f0-9]{64}$/i.test(deviceUuid ?? "")) {
      deviceUuid = createHash("sha256")
        .update(`dkljleskljfeisflssljeif ${randomUUID()}-${Date.now()}`)
        .digest("hex");
      await atomic(deviceFile, JSON.stringify({ version: 1, deviceUuid }));
    }
  }
  const input = JSON.parse(
    await helper(
      "./login-dialog.ps1",
      ["-Mode", "credentials"],
      JSON.stringify({
        notice:
          "카카오톡 서버에 연결하기 위한 로그인입니다.\r\n비밀번호는 저장하지 않습니다. 로그인 토큰은 이 Windows 계정으로 암호화해 저장합니다.",
        scope:
          "현재 단계는 계정 연결입니다. 메시지는 웹에서 별도로 요청할 때 전송합니다.",
      }),
      true,
    ),
  );
  if (input.cancelled) throw inspectionError("login_cancelled");
  try {
    let auth = await attemptLogin(
      input.email,
      input.password,
      deviceUuid,
      "tablet",
      false,
    );
    if (!auth.authenticated && auth.next_action === "provide_passcode") {
      const challenge = await requestPasscode(
        input.email,
        input.password,
        deviceUuid,
      );
      if (challenge.error || !challenge.passcode)
        throw inspectionError("phone_approval_unavailable");
      report.phoneApproval = true;
      void helper(
        "./login-dialog.ps1",
        ["-Mode", "notice"],
        JSON.stringify({
          message: `휴대폰의 새 기기 인증 화면에 아래 번호를 입력하세요.\n\n${challenge.passcode}\n\n3분 동안 기다립니다. 번호를 채팅으로 보내지 마세요.`,
        }),
        true,
      ).catch(() => {});
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline && !cancelled) {
        const registration = await registerDevice(
          input.email,
          input.password,
          "",
          deviceUuid,
        );
        if (registration.error === "registration_timeout") continue;
        if (registration.error)
          throw inspectionError("device_registration_failed");
        auth = await attemptLogin(
          input.email,
          input.password,
          deviceUuid,
          "tablet",
          false,
        );
        break;
      }
    }
    if (!auth.authenticated) throw inspectionError("authentication_incomplete");
    return cleanCredentials(auth.credentials);
  } finally {
    input.email = "";
    input.password = "";
    notice?.kill();
  }
}
async function connect(value, selfId) {
  session = new LocoSession();
  const login = await session.login(
    value.access_token,
    value.user_id,
    value.device_uuid,
    undefined,
    "tablet",
  );
  if (decimal(login.userId) !== value.user_id)
    throw inspectionError("identity_mismatch");
  const packet = await session.getChannelInfo(Long.fromString(selfId));
  if (
    packet.statusCode !== 0 ||
    (packet.body.status ?? 0) !== 0 ||
    decimal(packet.body.chatInfo?.chatId) !== selfId ||
    packet.body.chatInfo?.type !== "MemoChat"
  )
    throw inspectionError("local_account_mismatch");
  return login;
}
async function checkpoint() {
  if (!output) return;
  summarizeInventory(output, roomMap, localIds);
  const serialized = JSON.stringify(output);
  saveTail = saveTail.then(() => atomic(inventoryFile, serialized));
  await saveTail;
}
// 서버 목록 전체 페이지와 로컬 ID를 비교한 뒤 누락 ID만 CHATINFO로 추가 확인한다.
// 체크포인트를 남겨 중단 후에도 이미 조사한 방을 처음부터 반복하지 않게 한다.
async function inspect(local, login) {
  // Finish and validate every list page before replacing a previous snapshot.
  const listing = await collectServerRooms(session, login);
  let previous;
  if (!args.includes("--restart"))
    try {
      previous = JSON.parse(await readFile(inventoryFile, "utf8"));
    } catch {}
  ({ output, rooms: roomMap } = createInventory(local, listing, previous));
  localIds = new Set(local.rooms.map((room) => room.chatId));
  await checkpoint();
  log("inventory-compared", {
    local: output.localCount,
    server: output.serverCount,
    localOnly: output.localOnlyCount,
    pages: listing.pages,
    resumed: output.resumed,
  });
  const pending = output.rooms.filter(
    (room) => !room.listed && room.metadataStatus === "unchecked",
  );
  let index = 0,
    checked = 0,
    failure;
  async function worker() {
    while (index < pending.length && !failure && !cancelled) {
      const item = pending[index++];
      try {
        const packet = await session.getChannelInfo(
          Long.fromString(item.chatId),
        );
        roomMap.set(
          item.chatId,
          classifyMetadata(item.chatId, item.type, packet),
        );
        checked++;
        if (checked % 50 === 0) await checkpoint();
        if (checked % 100 === 0)
          log("metadata-progress", { checked, total: pending.length });
      } catch (error) {
        failure = error;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  try {
    await Promise.all([worker(), worker()]);
  } finally {
    output.completedAt = new Date().toISOString();
    await checkpoint();
  }
  log("inspection-result", {
    complete: output.probeComplete,
    totals: output.probeCounts,
    byType: output.byType,
  });
  if (failure) throw failure;
  if (cancelled) throw inspectionError("inspection_cancelled");
}
function closeResources() {
  session?.close();
  for (const child of helperProcesses) child.kill();
}
function cancel() {
  if (cancelled) return;
  cancelled = true;
  closeResources();
  // Booking sockets and an in-flight auth fetch may predate session.connection.
  // Bound shutdown even when those transports do not respond to close().
  forcedExit = setTimeout(() => {
    report.stopped = true;
    report.errorCode = "inspection_cancelled";
    report.completedAt = new Date().toISOString();
    const pending = [checkpoint()];
    if (reportFile)
      pending.push(atomic(reportFile, JSON.stringify(report, null, 2)));
    void Promise.allSettled(pending).finally(() => process.exit(2));
    setTimeout(() => process.exit(2), 1000).unref();
  }, 5000);
  forcedExit.unref();
}
process.once("SIGINT", cancel);
process.once("SIGTERM", cancel);
const timeout = setTimeout(cancel, 20 * 60000);
try {
  if (process.platform !== "win32") throw inspectionError("windows_required");
  const a = await account(userIndex >= 0 ? args[userIndex + 1] : undefined);
  if (!/^[a-f0-9]+$/i.test(a.hash))
    throw inspectionError("invalid_account_hash");
  const stateDir = join(
    process.env.TTJ_KAKAO_STATE_DIR ??
      join(process.env.USERPROFILE, ".ttj-kakao"),
    "protocol",
  );
  const vaultFile = join(stateDir, `session-${a.hash}.dpapi`);
  inventoryFile = join(stateDir, `inventory-${a.hash}.json`);
  if (mode === "status") {
    const cache = await stat(vaultFile).catch(() => null);
    log("session-status", {
      encryptedSessionSaved: Boolean(cache),
      savedAt: cache?.mtime.toISOString() ?? null,
      validity: "not-checked",
      messagesSent: 0,
    });
  } else if (mode === "preflight") {
    const fake = JSON.stringify({ marker: "synthetic-roundtrip-only" });
    if ((await crypt("Unprotect", await crypt("Protect", fake))) !== fake)
      throw inspectionError("dpapi_roundtrip_failed");
    let blocked = false;
    try {
      await new LocoConnection().sendPacket("WRITE", {});
    } catch (error) {
      blocked = error.code === "packet_not_permitted";
    }
    if (!blocked) throw inspectionError("write_guard_failed");
    const lockScope = "preflight-" + randomUUID();
    const firstLock = await acquireLock(lockScope);
    try {
      let excluded = false;
      try {
        await (await acquireLock(lockScope)).release();
      } catch (error) {
        excluded = error.code === "protocol_busy";
      }
      if (!excluded) throw inspectionError("mutex_exclusion_failed");
    } finally {
      await firstLock.release();
    }
    await (await acquireLock(lockScope)).release();
    log("preflight-passed", {
      dpapiRoundtrip: true,
      writeBlocked: true,
      mutexExclusion: true,
      mutexReleased: true,
      networkUsed: false,
    });
  } else {
    await mkdir(stateDir, { recursive: true });
    lock = await acquireLock(join(stateDir, `session-${a.hash}`));
    reportFile = join(
      stateDir,
      `${mode}-${Date.now()}-${randomUUID().slice(0, 8)}.json`,
    );
    try {
      const saved = JSON.parse(
        await crypt("Unprotect", await readFile(vaultFile, "utf8")),
      );
      if (saved.version !== 1 || saved.accountHash !== a.hash)
        throw inspectionError("saved_account_mismatch");
      credentials = cleanCredentials(saved.credentials);
      report.cachedSession = true;
    } catch (error) {
      if (error.code === "saved_account_mismatch") throw error;
    }
    const db = await store(a, "chat_data/chatListInfo.edb");
    const local = {
      accountHash: a.hash,
      rooms: query(
        db,
        "SELECT chatId,type,activeMembersCount,lastUpdatedAt FROM chatRoomList ORDER BY chatId",
      ),
    };
    const selfId = local.rooms.find((room) => room.type === "MemoChat")?.chatId;
    if (!selfId) throw inspectionError("self_room_not_found");
    if (!credentials || args.includes("--interactive")) {
      credentials = await manualLogin(stateDir, a.hash, credentials);
      report.cachedSession = false;
    }
    let login;
    try {
      login = await connect(credentials, selfId);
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
      // Preserve rotated tokens even if the following network connection fails.
      await saveSession(vaultFile, a.hash, credentials);
      report.tokenRefreshed = true;
      login = await connect(credentials, selfId);
    }
    await saveSession(vaultFile, a.hash, credentials);
    log("session-connected", {
      cachedSession: report.cachedSession,
      manualLogin: report.manualLogin,
      phoneApproval: report.phoneApproval,
      tokenRefreshed: report.tokenRefreshed,
      encryptedSessionSaved: true,
    });
    if (mode === "inspect") await inspect(local, login);
  }
} catch (error) {
  report.stopped = true;
  // Never log raw authentication or protocol error bodies.
  const code = /^[a-z_]+$/.test(error.code ?? "")
    ? error.code
    : "operation_failed";
  report.errorCode = code;
  log("stopped", {
    code,
    ...(code === "login_required" ? { action: "npm run kakao:login" } : {}),
  });
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  closeResources();
  restoreGuard();
  if (credentials) {
    credentials.access_token = "";
    credentials.refresh_token = "";
  }
  try {
    if (reportFile) {
      report.completedAt = new Date().toISOString();
      await atomic(reportFile, JSON.stringify(report, null, 2));
    }
  } finally {
    if (lock) await lock.release();
    clearTimeout(forcedExit);
  }
}
