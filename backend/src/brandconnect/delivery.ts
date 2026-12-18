import {
  protocolRequestFingerprint,
  receiptSchema,
  type ProtocolReceipt,
  type ProtocolRequest,
} from "../kakao/protocol";
import { decodeProtocolImage, imageDescription } from "../kakao/protocol-media";

export interface DeliveryPart {
  id: string;
  state: string;
  requestId: string;
  fingerprint: string;
  payload: unknown;
}
export interface DeliveryServices {
  assertReady(): Promise<void>;
  send(request: ProtocolRequest): Promise<ProtocolReceipt>;
  read(user: string, id: string): Promise<ProtocolReceipt | null>;
  claim(id: string): Promise<boolean>;
  save(
    id: string,
    state: string,
    receipt: ProtocolReceipt | null,
  ): Promise<void>;
}
function requestFor(part: DeliveryPart): ProtocolRequest {
  const request = part.payload as ProtocolRequest;
  if (
    !request ||
    typeof request.user !== "string" ||
    typeof request.chatId !== "string" ||
    typeof request.text !== "string" ||
    Boolean(request.text) === Boolean(request.image) ||
    request.requestId !== part.requestId ||
    request.dryRun !== false ||
    request.me ||
    protocolRequestFingerprint(request) !== part.fingerprint
  )
    throw new Error("저장된 발송 내용과 요청 ID가 일치하지 않습니다.");
  return request;
}
export function boundReceipt(
  request: ProtocolRequest,
  value: unknown,
): ProtocolReceipt | null {
  const parsed = receiptSchema.safeParse(value);
  if (!parsed.success) return null;
  const r = parsed.data;
  if (
    r.accountId !== request.user ||
    r.chatId !== request.chatId ||
    r.requestId !== request.requestId
  )
    return null;
  if (
    ["sent", "submitted"].includes(r.status) &&
    (!r.logId || r.statusCode !== 0)
  )
    return null;
  if (r.status === "sent" && r.verifiedBy !== "server-log") return null;
  if (request.image) {
    const expected = imageDescription(decodeProtocolImage(request.image));
    if (
      !r.media ||
      r.media.sha256 !== expected.sha256 ||
      r.media.bytes !== expected.bytes ||
      r.media.width !== expected.width ||
      r.media.height !== expected.height ||
      r.media.mime !== expected.mime
    )
      return null;
    if (r.status === "sent" && !r.mediaVerifiedBy) return null;
  } else if (r.media) return null;
  return r;
}
/** UUID를 저장한 부분만 전송한다. sending 이후에는 결과 조회만 하고 새 요청을 만들지 않는다. */
export async function deliverPart(
  part: DeliveryPart,
  services: DeliveryServices,
) {
  const request = requestFor(part);
  if (part.state === "sent") return "sent";
  let receipt: ProtocolReceipt | null = null;
  if (part.state === "prepared") {
    await services.assertReady();
    const preview = await services.send({
      ...request,
      dryRun: true,
      requestId: undefined,
    });
    if (
      preview.status !== "dry-run" ||
      preview.messagesSent !== 0 ||
      preview.accountId !== request.user ||
      preview.chatId !== request.chatId
    )
      throw new Error("발송 전 계정·방 확인에 실패했습니다.");
    if (
      request.image &&
      preview.media?.sha256 !==
        imageDescription(decodeProtocolImage(request.image)).sha256
    )
      throw new Error("발송 전 이미지 확인에 실패했습니다.");
    await services.assertReady();
    if (!(await services.claim(part.id))) return "uncertain";
    try {
      await services.assertReady();
      receipt = boundReceipt(request, await services.send(request));
    } catch {
      /* 응답 유실도 성공 가능성이 있다. 같은 UUID 결과만 조회한다. */
    }
  }
  if (!receipt) {
    try {
      receipt = boundReceipt(
        request,
        await services.read(request.user, part.requestId),
      );
    } catch {}
  }
  const state =
    receipt?.status === "sent"
      ? "sent"
      : receipt?.status === "submitted"
        ? "submitted"
        : "uncertain";
  await services.save(part.id, state, receipt);
  return state;
}

export async function productImage(raw: string) {
  let url = new URL(raw);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (
      url.protocol !== "https:" ||
      !(
        url.hostname.endsWith(".pstatic.net") ||
        url.hostname.endsWith(".naver.net")
      )
    )
      throw new Error("허용되지 않은 상품 이미지 주소입니다.");
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
      headers: { Accept: "image/png,image/jpeg" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      url = new URL(response.headers.get("location") ?? "", url);
      continue;
    }
    if (
      !response.ok ||
      !response.body ||
      Number(response.headers.get("content-length") ?? 0) > 16 * 1024 * 1024
    )
      throw new Error("상품 이미지를 확인하지 못했습니다.");
    const chunks: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 16 * 1024 * 1024)
        throw new Error("상품 이미지가 16MB를 초과합니다.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const mime = bytes[0] === 0x89 ? "image/png" : "image/jpeg";
    const data = `data:${mime};base64,${bytes.toString("base64")}`;
    decodeProtocolImage(data);
    return data;
  }
  throw new Error("상품 이미지의 주소 이동이 너무 많습니다.");
}
