import type { BriefingRoute, BriefingJob } from "../../generated/prisma/client";
import { db } from "./store";
import {
  sourceTitle,
  destinationTitle,
  identity,
  rooms,
  readDay,
  dayDate,
} from "./skill";
import {
  sendProtocol,
  readProtocolReceipt,
} from "../../backend/src/kakao/protocol";
import {
  publishCard,
  previewPublication,
  reconcilePublication,
  type PublicationServices,
  type PublicationUpdate,
} from "./publishing";
import { summarize, render, DESIGN_VERSION } from "./cards";
import { CODEX_MODEL, CODEX_REASONING } from "./codex";
import { photoTexts, type PhotoText } from "./photos";

export const routeKey = "ai-insight-briefing";

// 같은 경로 ID의 계정·원본 방·목적지 ID를 자동 덮어쓰지 않는다. 제목이 같아도 정확한 ID를 대조한다.
export async function register() {
  const accountId = await identity();
  const available = await rooms(accountId);
  const select = (title: string) => {
    const found = available.filter((r) => r.title === title);
    if (found.length !== 1)
      throw new Error(`${title}의 정확한 방이 한 개여야 합니다.`);
    return found[0].chatId;
  };
  const data = {
    accountId,
    sourceChatId: select(sourceTitle),
    destinationChatId: select(destinationTitle),
  };
  const existing = await db.briefingRoute.findUnique({
    where: { id: routeKey },
  });
  if (
    existing &&
    Object.entries(data).some(
      ([k, v]) => existing[k as keyof typeof data] !== v,
    )
  )
    throw new Error(
      "등록한 계정 또는 방 ID가 변경됐습니다. 재등록 승인이 필요합니다.",
    );
  return db.briefingRoute.upsert({
    where: { id: routeKey },
    create: { id: routeKey, ...data },
    update: {},
  });
}

export async function validate(route: BriefingRoute) {
  if ((await identity()) !== route.accountId)
    throw new Error("등록된 카카오톡 계정이 아닙니다.");
  const available = await rooms(route.accountId);
  for (const [title, id] of [
    [sourceTitle, route.sourceChatId],
    [destinationTitle, route.destinationChatId],
  ]) {
    const candidates = available.filter((r) => r.title === title);
    if (candidates.length !== 1 || candidates[0].chatId !== id)
      throw new Error("등록한 방 이름 또는 ID가 달라졌습니다.");
  }
}

// 날짜와 경로의 복합 고유 키로 같은 날의 감지 이벤트를 작업 하나로 합친다.
export async function enqueue(routeId: string, day: string, publish: boolean) {
  const date = dayDate(day);
  if (date.getTime() - 9 * 3600000 > Date.now())
    throw new Error("미래의 대화는 읽을 수 없습니다.");
  return db.briefingJob.upsert({
    where: { routeId_day: { routeId, day: date } },
    create: { routeId, day: date, publish },
    update: publish ? { publish: true } : {},
  });
}

/** 전날 대화 → 첨부 OCR → 근거를 붙인 요약 → PNG 렌더링 → DB 저장 순서다.
 * 모델/디자인 버전이 같은 완료 결과는 재사용하며 이미 게시한 카드의 자동 재생성을 막는다. */
export async function generate(
  route: BriefingRoute,
  job: BriefingJob,
  assertLock: () => void,
) {
  const oldSummary = job.summary as {
    imagePipelineVersion?: number;
    designVersion?: number;
    model?: string;
    reasoning?: string;
    photos?: PhotoText[];
  } | null;
  if (
    job.state === "empty" ||
    (job.state === "ready" &&
      oldSummary?.designVersion === DESIGN_VERSION &&
      oldSummary.model === CODEX_MODEL &&
      oldSummary.reasoning === CODEX_REASONING)
  )
    return job.state;
  if (
    job.state === "ready" &&
    (await db.briefingCard.count({
      where: { jobId: job.id, state: { not: "pending" } },
    }))
  ) {
    throw new Error(
      "기존에 전송한 카드가 있어 사진 포함 재생성은 별도 승인이 필요합니다.",
    );
  }
  await validate(route);
  const day = job.day.toISOString().slice(0, 10);
  // DB 날짜는 UTC 자정 표기다. +15시간은 그 날짜 다음 날의 한국 시각 자정으로, 하루 종료 여부를 뜻한다.
  const fullDay = Date.now() >= job.day.getTime() + 15 * 3600000;
  const messages = await readDay(
    route.accountId,
    { title: sourceTitle, chatId: route.sourceChatId },
    day,
  );
  assertLock();
  await db.briefingJob.update({
    where: { id: job.id },
    data: {
      state: fullDay ? "queued" : "preview",
      messages: JSON.parse(JSON.stringify(messages)),
      error: null,
    },
  });
  const sourceImages = new Map<string, string>();
  const photos = await photoTexts(
    route.accountId,
    { title: sourceTitle, chatId: route.sourceChatId },
    day,
    messages,
    oldSummary?.photos ?? [],
    async (partial) => {
      assertLock();
      await db.briefingJob.update({
        where: { id: job.id },
        data: {
          summary: {
            date: day,
            imagePipelineVersion: 1,
            phase: "photo_ocr",
            photos: JSON.parse(JSON.stringify(partial)),
          },
        },
      });
    },
    (message, photo, dataUrl) =>
      sourceImages.set(`${message}:${photo}`, dataUrl),
  );
  const hasContent = messages.some(
    (m) => m.type !== 0 && m.text.trim() && m.text !== "(deleted)",
  );
  const cards = hasContent ? await summarize(messages, photos) : [];
  const missingPhotos = photos.filter(
    (p) => p.status === "unavailable" || p.status === "unreadable",
  ).length;
  const pngs = await render(
    day,
    sourceTitle,
    cards,
    missingPhotos,
    sourceImages,
  );
  assertLock();
  const state = fullDay ? (cards.length ? "ready" : "empty") : "preview";
  await db.briefingJob.update({
    where: { id: job.id },
    data: {
      state,
      error: null,
      retryAt: null,
      summary: {
        date: day,
        timezone: "Asia/Seoul",
        messageCount: messages.length,
        photoMessageCount: messages.filter((m) => m.type === 2 || m.type === 27)
          .length,
        imagePipelineVersion: 1,
        designVersion: DESIGN_VERSION,
        model: CODEX_MODEL,
        reasoning: CODEX_REASONING,
        photoCount: photos.length,
        photoContentsRead: photos.some((p) => p.status === "read"),
        photosRead: photos.filter((p) => p.status === "read").length,
        photosUnavailable: missingPhotos,
        photos: JSON.parse(JSON.stringify(photos)),
        cards: JSON.parse(JSON.stringify(cards)),
      },
      cards: {
        deleteMany: {},
        create: cards.map((c, i) => ({
          position: i + 1,
          title: c.title,
          body: c.body,
          png: Uint8Array.from(pngs[i]),
        })),
      },
    },
  });
  console.log(
    `${day} · Node.js read ${messages.length}건 · DB 카드 ${cards.length}장 · ${state}`,
  );
  return state;
}

export async function dryRunCards(
  route: BriefingRoute,
  jobId: number,
  assertLock: () => void,
) {
  await validate(route);
  const cards = await db.briefingCard.findMany({
    where: { jobId },
    orderBy: { position: "asc" },
  });
  if (!cards.length) throw new Error("검증할 카드가 없습니다.");
  for (const card of cards) {
    assertLock();
    const result = await previewPublication(route, card, sendProtocol);
    console.log(
      `카드 ${card.position} 창 없는 미발송 검증`,
      JSON.stringify({
        status: result.status,
        messagesSent: result.messagesSent,
        requiresWindow: result.requiresWindow,
        media: result.media,
      }),
    );
  }
}

async function savePublication(id: number, update: PublicationUpdate) {
  const changed = await db.briefingCard.updateMany({
    where: { id, state: { in: ["sending", "uncertain"] } },
    data: {
      state: update.state,
      receipt: JSON.parse(JSON.stringify(update.receipt)),
    },
  });
  if (changed.count !== 1)
    throw new Error("게시 상태가 변경되어 전송 결과 저장을 중단했습니다.");
}

export async function recoverPublications(
  route: BriefingRoute,
  assertLock: () => void,
) {
  const interrupted = await db.briefingCard.findMany({
    where: {
      job: { routeId: route.id },
      state: { in: ["sending", "uncertain"] },
    },
  });
  for (const card of interrupted) {
    assertLock();
    const update = await reconcilePublication(route, card, readProtocolReceipt);
    if (!update) continue;
    assertLock();
    await savePublication(card.id, update);
    console.log(`카드 ${card.id} · 저장된 전송 기록 확인 · ${update.state}`);
  }
}

// 게시 허용된 ready 작업만 날짜·카드 순서로 처리한다. 완료 카드는 건너뛰고 불확실한 카드에서 멈춘다.
export async function publish(route: BriefingRoute, assertLock: () => void) {
  const pending = await db.briefingJob.findMany({
    where: {
      routeId: route.id,
      publish: true,
      state: "ready",
      cards: { some: { state: { notIn: ["sent", "submitted"] } } },
    },
    orderBy: { day: "asc" },
    select: { id: true },
  });
  if (!pending.length) return;
  await validate(route);
  const services: PublicationServices = {
    assertLock,
    send: sendProtocol,
    readReceipt: readProtocolReceipt,
    save: savePublication,
    async claim(id, receipt) {
      const result = await db.briefingCard.updateMany({
        where: { id, state: "pending" },
        data: {
          state: "sending",
          receipt: JSON.parse(JSON.stringify(receipt)),
        },
      });
      return result.count === 1;
    },
  };
  for (const job of pending) {
    const cards = await db.briefingCard.findMany({
      where: { jobId: job.id },
      orderBy: { position: "asc" },
    });
    for (const card of cards) {
      assertLock();
      if ((await publishCard(route, card, services)) === "stop") {
        console.log(
          `카드 ${card.id} · 게시 보류 · npm run briefing:status로 확인하세요.`,
        );
        return;
      }
    }
  }
}

export function safeError(e: unknown) {
  return (e instanceof Error ? e.message : "실행 오류")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[DB 연결정보]")
    .slice(0, 300);
}
