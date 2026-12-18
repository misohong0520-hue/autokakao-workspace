/** Express·브리핑의 창 없는 전송 연결층. 요청마다 별도 worker로 인증·네트워크를 격리한다.
 * 호출자에게는 검증된 결과 메타데이터만 반환하고, 인증 토큰은 worker 내부에 둔다. */
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { z } from "zod";
import { account } from "./store";
import { protocolPaths } from "./protocol-paths";
import { decodeProtocolImage } from "./protocol-media";

export const accountIdSchema = z.string().regex(/^[a-f0-9]{1,128}$/i);
export const chatIdSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine(
    (value) =>
      /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n,
  );
export interface ProtocolRequest {
  user: string;
  chatId?: string;
  me?: boolean;
  text: string;
  image?: string;
  dryRun?: boolean;
  requestId?: string;
}
const mediaSchema = z.object({
  mime: z.enum(["image/png", "image/jpeg"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const mediaVerificationSchema = z.enum(["download-sha256", "attachment-sha1"]);
export const receiptSchema = z.object({
  transport: z.literal("protocol"),
  status: z.enum([
    "dry-run",
    "prepared",
    "sent",
    "submitted",
    "uncertain",
    "rejected",
  ]),
  accountId: accountIdSchema,
  chatId: chatIdSchema,
  requestId: z.uuid().optional(),
  title: z.string().optional(),
  characters: z.number().int().nonnegative().optional(),
  requiresWindow: z.literal(false).optional(),
  messagesSent: z.literal(0).optional(),
  checkedAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
  logId: chatIdSchema.nullable().optional(),
  sentAt: z.number().int().nonnegative().nullable().optional(),
  statusCode: z.number().int().nullable().optional(),
  verifiedBy: z.literal("server-log").nullable().optional(),
  replayed: z.boolean().optional(),
  media: mediaSchema.optional(),
  mediaVerifiedBy: mediaVerificationSchema.nullable().optional(),
});
export type ProtocolReceipt = z.infer<typeof receiptSchema>;
const recordSchema = z
  .object({
    version: z.literal(1),
    requestId: z.uuid(),
    accountHash: accountIdSchema,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    chatId: chatIdSchema,
    state: z.enum([
      "prepared",
      "sending",
      "sent",
      "submitted",
      "uncertain",
      "rejected",
    ]),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    logId: chatIdSchema.optional(),
    sentAt: z.number().int().nonnegative().optional(),
    statusCode: z.number().int().optional(),
    media: mediaSchema.optional(),
    mediaVerifiedBy: mediaVerificationSchema.optional(),
  })
  .refine(
    (record) =>
      !["sent", "submitted"].includes(record.state) ||
      (Boolean(record.logId) && record.statusCode === 0),
  )
  .refine(
    (record) =>
      record.state !== "sent" ||
      !record.media ||
      Boolean(record.mediaVerifiedBy),
  );
const errorMessages: Record<string, string> = {
  windows_required: "창 없는 전송은 Windows 백엔드에서 실행하세요.",
  login_required: "저장된 서버 인증이 없습니다. 계정 연결을 진행하세요.",
  invalid_saved_session:
    "저장된 인증을 읽을 수 없습니다. 계정을 다시 연결하세요.",
  invalid_access_token: "서버 인증이 만료됐습니다. 계정을 다시 연결하세요.",
  refresh_rejected: "서버가 인증 갱신을 거절했습니다. 계정을 다시 연결하세요.",
  refresh_timeout: "인증 갱신 응답이 지연됐습니다. 전송은 실행하지 않았습니다.",
  refresh_request_failed: "인증 갱신 서버에 연결하지 못했습니다.",
  saved_account_mismatch: "선택한 계정과 저장된 인증이 일치하지 않습니다.",
  local_account_mismatch: "서버 계정과 로컬 카카오톡 계정이 일치하지 않습니다.",
  identity_mismatch: "서버 계정 확인에 실패했습니다.",
  protocol_busy:
    "다른 서버 조회 또는 전송이 진행 중입니다. 잠시 후 다시 확인하세요.",
  target_not_found:
    "선택한 계정에서 대상 방 ID를 찾을 수 없습니다. 방을 다시 선택하세요.",
  target_mismatch: "서버가 반환한 대상 방이 선택한 방과 다릅니다.",
  target_unavailable:
    "서버에서 대상 방을 조회할 수 없습니다. 메시지를 보내지 않았습니다.",
  target_left: "서버에서 나간 방으로 확인됐습니다. 메시지를 보내지 않았습니다.",
  invalid_send_request: "전송할 계정·방 ID·본문·요청 ID를 확인하세요.",
  invalid_image: "올바른 PNG 또는 JPEG 이미지를 선택하세요.",
  image_too_large: "이미지는 16MB 이하여야 합니다.",
  request_id_conflict: "같은 요청 ID에 다른 전송 내용이 지정됐습니다.",
  invalid_delivery_record:
    "저장된 전송 결과가 손상됐습니다. 재전송 전에 기록을 확인하세요.",
  operation_cancelled: "요청이 중단됐습니다. 같은 요청 ID의 결과를 확인하세요.",
};
export function protocolError(code: string) {
  return new Error(
    errorMessages[code] ??
      "서버 전송 요청을 완료하지 못했습니다. 전송 기록을 확인하세요.",
  );
}
export function protocolRequestFingerprint(body: ProtocolRequest) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        body.user,
        body.chatId ?? null,
        body.me === true,
        body.image
          ? ["image", decodeProtocolImage(body.image).sha256]
          : body.text.replace(/\r\n/g, "\n"),
        body.dryRun !== false,
      ]),
    )
    .digest("hex");
}
export async function protocolSessionStatus(user?: string) {
  const a = await account(user);
  if (user && a.hash !== user) throw protocolError("saved_account_mismatch");
  const cache = await stat(protocolPaths(a.hash).vault).catch(() => null);
  return {
    accountId: a.hash,
    platform: process.platform,
    encryptedSessionSaved: Boolean(cache),
    savedAt: cache?.mtime.toISOString() ?? null,
    validity: "not-checked" as const,
  };
}
// 계정별 영구 결과만 읽는 함수다. HTTP 응답 유실·프로세스 재시작 후에도 발송 없이 확인할 수 있다.
export async function readProtocolReceipt(
  user: string,
  requestId: string,
): Promise<ProtocolReceipt | null> {
  accountIdSchema.parse(user);
  z.uuid().parse(requestId);
  const file = join(protocolPaths(user).outbox, `${requestId}.json`);
  try {
    if ((await stat(file)).size > 32768)
      throw protocolError("invalid_delivery_record");
    const parsed = recordSchema.safeParse(
      JSON.parse(await readFile(file, "utf8")),
    );
    if (
      !parsed.success ||
      parsed.data.accountHash !== user ||
      parsed.data.requestId !== requestId
    )
      throw protocolError("invalid_delivery_record");
    const r = parsed.data;
    return {
      transport: "protocol",
      accountId: user,
      requestId,
      chatId: r.chatId,
      status: r.state === "sending" ? "uncertain" : r.state,
      logId: r.logId ?? null,
      sentAt: r.sentAt ?? null,
      statusCode: r.statusCode ?? null,
      verifiedBy: r.state === "sent" ? "server-log" : null,
      replayed: true,
      updatedAt: r.updatedAt,
      ...(r.media
        ? { media: r.media, mediaVerifiedBy: r.mediaVerifiedBy ?? null }
        : {}),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw protocolError("invalid_delivery_record");
  }
}
// 본문과 이미지는 stdin으로 전달하고 토큰은 자식이 DPAPI 저장소에서 읽는다.
// 응답 없는 종료는 자동 재전송 사유가 아니다. 같은 요청 ID의 저장 결과를 먼저 확인해야 한다.
function worker(
  script: string,
  args: string[],
  input: unknown,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        fileURLToPath(new URL(script, import.meta.url)),
        ...args,
      ],
      {
        cwd: fileURLToPath(new URL("../../../", import.meta.url)),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const timer = setTimeout(() => child.kill(), timeoutMs);
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part) => {
      output += part;
      if (output.length > 65536) child.kill();
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.once("error", () =>
      reject(protocolError("protocol_operation_failed")),
    );
    child.once("close", () => {
      clearTimeout(timer);
      output.trim()
        ? resolve(output.trim())
        : reject(protocolError("operation_cancelled"));
    });
    child.stdin.end(JSON.stringify(input));
  });
}
/** dryRun도 같은 worker를 사용하되 전송 패킷은 차단한다. 실제 발송에는 UUID 요청 ID가 필요하다. */
export async function sendProtocol(
  body: ProtocolRequest,
): Promise<ProtocolReceipt> {
  const text = await worker(
    "../../../scripts/protocol/send-worker.mjs",
    [],
    body,
    body.image ? 170000 : 90000,
  );
  let output: unknown;
  try {
    output = JSON.parse(text);
  } catch {
    throw protocolError("protocol_operation_failed");
  }
  const parsed = z
    .discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), result: receiptSchema }),
      z.object({ ok: z.literal(false), code: z.string() }),
    ])
    .safeParse(output);
  if (!parsed.success) throw protocolError("protocol_operation_failed");
  if (!parsed.data.ok) throw protocolError(parsed.data.code);
  return parsed.data.result;
}
export async function connectProtocol(user: string) {
  accountIdSchema.parse(user);
  const a = await account(user);
  if (a.hash !== user) throw protocolError("saved_account_mismatch");
  const text = await worker(
    "../../../scripts/protocol/main.mjs",
    ["check-session", "--interactive", "--user", user],
    {},
    6 * 60000,
  );
  const stages = text.split(/\r?\n/).flatMap((line) => {
    try {
      return [JSON.parse(line) as { stage?: string }];
    } catch {
      return [];
    }
  });
  if (!stages.some((stage) => stage.stage === "session-connected"))
    throw new Error(
      "계정 연결을 완료하지 못했습니다. 로그인 창의 안내를 확인하세요.",
    );
  return { connected: true, accountId: user, encryptedSessionSaved: true };
}
