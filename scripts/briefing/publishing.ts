import { randomUUID } from "node:crypto";
import {
  receiptSchema,
  type ProtocolReceipt,
  type ProtocolRequest,
} from "../../backend/src/kakao/protocol";
import {
  decodeProtocolImage,
  imageDescription,
} from "../../backend/src/kakao/protocol-media";

export interface PublicationRoute {
  accountId: string;
  destinationChatId: string;
}
export interface PublicationCard {
  id: number;
  state: string;
  png: Uint8Array;
  receipt: unknown;
}
export interface PublicationUpdate {
  state: "sent" | "submitted" | "uncertain";
  receipt: Record<string, unknown>;
}
export interface PublicationServices {
  assertLock(): void;
  send(request: ProtocolRequest): Promise<ProtocolReceipt>;
  readReceipt(user: string, requestId: string): Promise<ProtocolReceipt | null>;
  claim(id: number, receipt: ProtocolReceipt): Promise<boolean>;
  save(id: number, update: PublicationUpdate): Promise<void>;
}

function content(route: PublicationRoute, card: PublicationCard) {
  const image = `data:image/png;base64,${Buffer.from(card.png).toString("base64")}`;
  const media = imageDescription(decodeProtocolImage(image));
  return {
    image,
    media,
    user: route.accountId,
    chatId: route.destinationChatId,
    text: "",
  };
}
function boundReceipt(
  route: PublicationRoute,
  media: ProtocolReceipt["media"],
  requestId: string,
  value: unknown,
) {
  const parsed = receiptSchema.safeParse(value);
  if (!parsed.success) return null;
  const r = parsed.data;
  if (
    r.accountId !== route.accountId ||
    r.chatId !== route.destinationChatId ||
    r.requestId !== requestId ||
    !r.media ||
    !media ||
    r.media.sha256 !== media.sha256 ||
    r.media.bytes !== media.bytes ||
    r.media.width !== media.width ||
    r.media.height !== media.height ||
    r.media.mime !== media.mime
  )
    return null;
  if (
    ["sent", "submitted"].includes(r.status) &&
    (!r.logId || r.statusCode !== 0)
  )
    return null;
  if (
    r.status === "sent" &&
    (r.verifiedBy !== "server-log" || !r.mediaVerifiedBy)
  )
    return null;
  return r;
}
function updateFromReceipt(receipt: ProtocolReceipt): PublicationUpdate {
  return {
    state:
      receipt.status === "sent" || receipt.status === "submitted"
        ? receipt.status
        : "uncertain",
    receipt: { ...receipt },
  };
}

export async function previewPublication(
  route: PublicationRoute,
  card: PublicationCard,
  send: PublicationServices["send"],
) {
  const request = content(route, card);
  const receipt = receiptSchema.parse(
    await send({
      user: request.user,
      chatId: request.chatId,
      text: "",
      image: request.image,
      dryRun: true,
    }),
  );
  if (
    receipt.status !== "dry-run" ||
    receipt.accountId !== route.accountId ||
    receipt.chatId !== route.destinationChatId ||
    receipt.messagesSent !== 0 ||
    receipt.requiresWindow !== false ||
    receipt.media?.sha256 !== request.media.sha256
  )
    throw new Error("창 없는 브리핑 미발송 검증 결과가 일치하지 않습니다.");
  return receipt;
}

/** 인증·이미지 미발송 확인 후 DB에 요청 UUID를 먼저 저장한다.
 * worker의 로컬 outbox와 이 DB 기록을 연결해 응답이 유실돼도 같은 카드를 새 요청으로 보내지 않는다. */
export async function publishCard(
  route: PublicationRoute,
  card: PublicationCard,
  services: PublicationServices,
): Promise<"continue" | "stop"> {
  if (["sent", "submitted"].includes(card.state)) return "continue";
  if (card.state !== "pending") return "stop";
  services.assertLock();
  // Authentication and room validation fail before claiming the card or uploading.
  await previewPublication(route, card, services.send);
  services.assertLock();
  const request = content(route, card);
  const attempt: ProtocolReceipt = {
    transport: "protocol",
    accountId: route.accountId,
    chatId: route.destinationChatId,
    requestId: randomUUID(),
    status: "prepared",
    media: request.media,
    updatedAt: new Date().toISOString(),
  };
  if (!(await services.claim(card.id, attempt))) return "stop";
  let receipt: ProtocolReceipt | null = null;
  try {
    services.assertLock();
    receipt = boundReceipt(
      route,
      request.media,
      attempt.requestId!,
      await services.send({
        user: request.user,
        chatId: request.chatId,
        text: "",
        image: request.image,
        dryRun: false,
        requestId: attempt.requestId,
      }),
    );
  } catch {
    // A worker may have saved an acknowledgement even when its caller lost the reply.
    try {
      receipt = boundReceipt(
        route,
        request.media,
        attempt.requestId!,
        await services.readReceipt(route.accountId, attempt.requestId!),
      );
    } catch {
      /* Preserve the request ID and hold this card; never upload again here. */
    }
  }
  const update = receipt
    ? updateFromReceipt(receipt)
    : {
        state: "uncertain" as const,
        receipt: {
          ...attempt,
          status: "uncertain",
          error:
            "전송 결과를 확정하지 못했습니다. 저장된 요청 결과를 확인하세요.",
        },
      };
  // If this save fails, the durable 'sending' claim still contains the request ID.
  await services.save(card.id, update);
  return update.state === "sent" || update.state === "submitted"
    ? "continue"
    : "stop";
}

// 중단 복구는 저장된 요청 ID 조회만 수행한다. 기록이 없다는 이유로 미발송이라고 간주해 재전송하지 않는다.
export async function reconcilePublication(
  route: PublicationRoute,
  card: PublicationCard,
  readReceipt: PublicationServices["readReceipt"],
): Promise<PublicationUpdate | null> {
  if (!["sending", "uncertain"].includes(card.state)) return null;
  let stored: ProtocolReceipt | null = null;
  const attempt = receiptSchema.safeParse(card.receipt);
  if (attempt.success && attempt.data.requestId) {
    const media = content(route, card).media;
    if (boundReceipt(route, media, attempt.data.requestId, attempt.data)) {
      try {
        stored = boundReceipt(
          route,
          media,
          attempt.data.requestId,
          await readReceipt(route.accountId, attempt.data.requestId),
        );
      } catch {
        /* A missing/corrupt outbox is not permission to resend. */
      }
    }
  }
  if (stored && ["sent", "submitted"].includes(stored.status))
    return updateFromReceipt(stored);
  if (card.state === "uncertain") return null;
  return {
    state: "uncertain",
    receipt: stored
      ? { ...stored }
      : {
          ...(attempt.success
            ? attempt.data
            : { previousReceipt: card.receipt }),
          error:
            "이전 실행이 게시 확인 전에 종료되었습니다. 자동 재전송하지 않습니다.",
        },
  };
}
