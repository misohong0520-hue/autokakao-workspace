import { deliverPart } from "./delivery";
import { readProtocolReceipt, type ProtocolReceipt } from "../kakao/protocol";
import { database, json, locked } from "./store";
import { CHANNEL_ID } from "./domain";

/** 결과 재조회는 전송 API를 호출할 수 없는 서비스로 실행한다. */
export async function reconcile(id: string) {
  return locked(async () => {
    const db = await database();
    const publication = await db.bcPublication.findUniqueOrThrow({
      where: { id },
      include: { parts: true, batch: true },
    });
    if (publication.batch.channelId !== CHANNEL_ID)
      throw new Error("다른 채널의 게시 기록입니다.");
    if (["confirmed", "cancelled"].includes(publication.state))
      return publication;
    let allSent = true;
    for (const part of publication.parts) {
      const state = await deliverPart(
        { ...part, state: part.state === "sent" ? "sent" : "uncertain" },
        {
          assertReady: async () => {
            throw new Error("결과 조회에서는 발송할 수 없습니다.");
          },
          send: async () => {
            throw new Error("결과 조회에서는 발송할 수 없습니다.");
          },
          claim: async () => false,
          read: readProtocolReceipt,
          save: async (partId, next, receipt: ProtocolReceipt | null) => {
            await db.bcDeliveryPart.update({
              where: { id: partId },
              data: {
                state: next,
                receipt: receipt ? json(receipt) : undefined,
              },
            });
            if (receipt && ["sent", "submitted"].includes(receipt.status)) {
              const epoch = receipt.sentAt;
              const at = epoch
                ? new Date(epoch < 1e12 ? epoch * 1000 : epoch)
                : new Date();
              await db.bcPublication.updateMany({
                where: { id, exposedAt: null },
                data: { exposedAt: at },
              });
            }
          },
        },
      );
      if (state !== "sent") allSent = false;
    }
    const state = allSent ? "sent" : "uncertain";
    await db.bcProductClaim.updateMany({
      where: { publicationId: id },
      data: { state: allSent ? "exposed" : "uncertain" },
    });
    return db.bcPublication.update({ where: { id }, data: { state } });
  });
}
/** 관리자가 실제 방을 직접 확인한 결과를 서버 검증과 구분하여 보관한다. */
export async function resolve(id: string, outcome: "sent" | "not-sent") {
  return locked(async () => {
    const db = await database();
    const publication = await db.bcPublication.findUniqueOrThrow({
      where: { id },
      include: { parts: true, batch: true },
    });
    if (publication.batch.channelId !== CHANNEL_ID)
      throw new Error("다른 채널의 게시 기록입니다.");
    if (["sent", "confirmed", "cancelled"].includes(publication.state))
      throw new Error("이미 확정된 게시 기록입니다.");
    if (Date.now() - publication.createdAt.getTime() < 5 * 60000)
      throw new Error(
        "진행 중인 전송일 수 있습니다. 5분 뒤 방과 결과를 확인하세요.",
      );
    if (
      outcome === "not-sent" &&
      (publication.exposedAt ||
        publication.parts.some((p) => ["sent", "submitted"].includes(p.state)))
    )
      throw new Error(
        "일부 전송의 서버 접수가 확인돼 미발송으로 처리할 수 없습니다.",
      );
    return db.$transaction(async (tx) => {
      for (const part of publication.parts) {
        await tx.bcDeliveryPart.update({
          where: { id: part.id },
          data: {
            state: outcome === "sent" ? "confirmed" : "cancelled",
            receipt: json({
              ...((part.receipt ?? {}) as Record<string, unknown>),
              operatorResolution: {
                outcome,
                at: new Date().toISOString(),
                previousState: part.state,
              },
            }),
          },
        });
      }
      await tx.bcProductClaim.updateMany({
        where: { publicationId: id },
        data: { state: outcome === "sent" ? "exposed" : "released" },
      });
      return tx.bcPublication.update({
        where: { id },
        data: {
          state: outcome === "sent" ? "confirmed" : "cancelled",
          exposedAt:
            outcome === "sent" ? (publication.exposedAt ?? new Date()) : null,
        },
      });
    });
  });
}
