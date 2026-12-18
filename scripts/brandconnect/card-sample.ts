import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { CHANNEL_ID, kstDay } from "../../backend/src/brandconnect/domain";
import { assertCardApproval } from "../../backend/src/brandconnect/card-approval";
import { publicationCard } from "../../backend/src/brandconnect/card";
import {
  cardCaption,
  renderApprovedCard,
} from "../../backend/src/brandconnect/card-renderer";
import { verifySnapshot } from "../../backend/src/brandconnect/verification";
import {
  deliverPart,
  type DeliveryPart,
} from "../../backend/src/brandconnect/delivery";
import {
  database,
  locked,
  safeError,
} from "../../backend/src/brandconnect/store";
import {
  sendProtocol,
  readProtocolReceipt,
  protocolRequestFingerprint,
  type ProtocolReceipt,
  type ProtocolRequest,
} from "../../backend/src/kakao/protocol";
import {
  decodeProtocolImage,
  imageDescription,
} from "../../backend/src/kakao/protocol-media";

const command = process.argv[2] ?? "render";
const id = z.uuid().parse(process.argv[3]);
// 디자인 변경 시 이미 검증한 스냅샷을 지정하면 새 수집과 경쟁하지 않고 그대로 미리 본다.
const renderSnapshot =
  command === "render" && process.argv[4]
    ? z.uuid().parse(process.argv[4])
    : undefined;
const designRevision = 5;
const directory = resolve(
  ".ttj-kakao",
  "brandconnect-card-samples",
  `shadcn-v${designRevision}-${id}`,
);
const metadataFile = join(directory, "preview.json"),
  deliveryFile = join(directory, "delivery.json"),
  approvalFile = join(directory, "approval.json");
const exists = async (file: string) => !!(await stat(file).catch(() => null));
const persist = async (file: string, value: unknown) => {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n");
  await rename(temporary, file);
};

async function render(assertLock: () => void) {
  if (await exists(deliveryFile))
    throw new Error("이미 발송 준비한 샘플은 내용과 UUID를 보존합니다.");
  const db = await database();
  const publication = await db.bcPublication.findUniqueOrThrow({
    where: { id },
    include: { batch: true },
  });
  if (
    publication.batch.channelId !== CHANNEL_ID ||
    !["sent", "confirmed"].includes(publication.state)
  )
    throw new Error("이미 게시한 핫딜 상품 하나를 선택하세요.");
  const checked = renderSnapshot
    ? {
        snapshot: await db.bcPriceSnapshot.findUniqueOrThrow({
          where: { id: renderSnapshot },
        }),
      }
    : await verifySnapshot(publication.snapshotId);
  if (!checked.snapshot.verified)
    throw new Error("현재 구매 조건을 다시 확인하지 못했습니다.");
  assertLock();
  const data = await publicationCard(id, checked.snapshot.id);
  await mkdir(directory, { recursive: true });
  const url = new URL(`http://127.0.0.1:3000/hotdeals/card/${id}`);
  url.searchParams.set("snapshot", checked.snapshot.id);
  url.searchParams.set("capture", "1");
  const { htmlFile, pngFile, media } = await renderApprovedCard(
    data,
    directory,
  );
  const preview = {
    version: 2,
    designRevision,
    approvalState: "pending",
    publicationId: id,
    snapshotId: data.snapshotId,
    checkedAt: data.checkedAt,
    title: data.title,
    price: data.price,
    shipping: data.shipping,
    referenceCost: data.referenceCost,
    canonicalKey: checked.snapshot.canonicalKey,
    offerKey: checked.snapshot.offerKey,
    selectionReasons: data.selectionReasons,
    link: data.link,
    caption: cardCaption(data.link),
    htmlFile,
    pngFile,
    media,
    localPreview: url.href.replace("&capture=1", ""),
  };
  await persist(metadataFile, preview);
  return preview;
}

async function approve() {
  const preview = JSON.parse(await readFile(metadataFile, "utf8"));
  const bytes = await readFile(preview.pngFile);
  const media = imageDescription(
    decodeProtocolImage(`data:image/png;base64,${bytes.toString("base64")}`),
  );
  if (media.sha256 !== preview.media.sha256)
    throw new Error("미리보기 이미지가 변경됐습니다.");
  // 이 명령은 채팅에서 해당 미리보기를 명시적으로 승인받은 뒤에만 실행한다.
  const approval = (await exists(approvalFile))
    ? JSON.parse(await readFile(approvalFile, "utf8"))
    : {
        version: 2,
        publicationId: id,
        sha256: media.sha256,
        caption: preview.caption,
        approvedAt: new Date().toISOString(),
      };
  assertCardApproval(preview, approval);
  await persist(approvalFile, approval);
  await persist(metadataFile, { ...preview, approvalState: "approved" });
  return { ...approval, messagesSent: 0 };
}

async function send(assertLock: () => void) {
  const preview = JSON.parse(await readFile(metadataFile, "utf8"));
  const approval = await readFile(approvalFile, "utf8")
    .then(JSON.parse)
    .catch(() => null);
  assertCardApproval(preview, approval);
  const db = await database(),
    channel = await db.bcChannel.findUniqueOrThrow({
      where: { id: CHANNEL_ID },
    });
  if (!channel.accountId || !channel.chatId || !channel.verifiedAt)
    throw new Error("검증한 핫딜 대상 방이 필요합니다.");
  type Part = DeliveryPart & { kind: string; receipt?: ProtocolReceipt | null };
  let manifest: { version: number; publicationId: string; parts: Part[] };
  const existing = await exists(deliveryFile);
  if (existing) manifest = JSON.parse(await readFile(deliveryFile, "utf8"));
  let validatedAt = preview.checkedAt;
  // 미전송 부분을 재개할 때도 가격을 새로 확인하되 저장한 UUID는 바꾸지 않는다.
  if (!existing || manifest!.parts.some((p) => p.state === "prepared")) {
    if (kstDay(new Date()) !== kstDay(new Date(preview.checkedAt)))
      throw new Error("다른 날짜의 미리보기는 새 확인과 승인이 필요합니다.");
    const current = await verifySnapshot(preview.snapshotId);
    const reference =
      current.offer.salePrice === null || current.offer.shipping === null
        ? null
        : current.offer.salePrice + current.offer.shipping;
    if (
      !current.offer.verified ||
      current.offer.publicCost !== preview.price ||
      current.offer.shipping !== preview.shipping ||
      reference !== preview.referenceCost ||
      current.snapshot.canonicalKey !== preview.canonicalKey ||
      current.snapshot.offerKey !== preview.offerKey
    )
      throw new Error("가격·구매 조건이 바뀌어 새 미리보기 승인이 필요합니다.");
    validatedAt = current.snapshot.observedAt.toISOString();
  }
  if (!existing) {
    const image = `data:image/png;base64,${(await readFile(preview.pngFile)).toString("base64")}`;
    if (
      imageDescription(decodeProtocolImage(image)).sha256 !==
      preview.media.sha256
    )
      throw new Error("검토한 카드 이미지가 변경됐습니다.");
    const requests: { kind: string; request: ProtocolRequest }[] = [
      {
        kind: "image",
        request: {
          user: channel.accountId,
          chatId: channel.chatId,
          image,
          text: "",
          dryRun: false,
          requestId: randomUUID(),
        },
      },
      {
        kind: "text",
        request: {
          user: channel.accountId,
          chatId: channel.chatId,
          text: preview.caption,
          dryRun: false,
          requestId: randomUUID(),
        },
      },
    ];
    manifest = {
      version: 2,
      publicationId: id,
      parts: requests.map(({ kind, request }) => ({
        kind,
        id: randomUUID(),
        state: "prepared",
        requestId: request.requestId!,
        fingerprint: protocolRequestFingerprint(request),
        payload: request,
      })),
    };
    await persist(deliveryFile, manifest);
  }
  manifest = manifest!;
  if (
    manifest.version !== 2 ||
    manifest.publicationId !== id ||
    preview.publicationId !== id
  )
    throw new Error("샘플과 원래 게시 기록이 일치하지 않습니다.");
  for (const part of manifest.parts) {
    const state = await deliverPart(part, {
      assertReady: async () => {
        assertLock();
        const request = part.payload as ProtocolRequest;
        if (
          request.user !== channel.accountId ||
          request.chatId !== channel.chatId
        )
          throw new Error("저장된 샘플과 대상 방이 일치하지 않습니다.");
        const current = await db.bcChannel.findUniqueOrThrow({
          where: { id: CHANNEL_ID },
        });
        if (
          current.chatId !== channel.chatId ||
          current.accountId !== channel.accountId
        )
          throw new Error("대상 방이 변경됐습니다.");
        if (Date.now() - Date.parse(validatedAt) > 5 * 60000)
          throw new Error("샘플 가격 확인 후 5분이 지나 보류했습니다.");
      },
      send: sendProtocol,
      read: readProtocolReceipt,
      claim: async () => {
        if (part.state !== "prepared") return false;
        part.state = "sending";
        await persist(deliveryFile, manifest);
        return true;
      },
      save: async (_id, state, receipt) => {
        part.state = state;
        part.receipt = receipt;
        await persist(deliveryFile, manifest);
      },
    });
    if (state !== "sent")
      throw new Error(
        "샘플 발송 결과 확인이 필요합니다. 새 UUID로 재발송하지 않습니다.",
      );
  }
  const report = {
    designRevision,
    checkedAt: new Date().toISOString(),
    destination: channel.title,
    publicationId: id,
    title: preview.title,
    price: preview.price,
    link: preview.link,
    htmlFile: preview.htmlFile,
    pngFile: preview.pngFile,
    media: preview.media,
    localPreview: preview.localPreview,
    parts: manifest.parts.map(({ kind, state, requestId, receipt }) => ({
      kind,
      state,
      requestId,
      receipt,
    })),
    changesToScheduledFormat: false,
    additionalNormalPublicationRecords: 0,
  };
  await writeFile(
    `docs/brandconnect-shadcn-v${designRevision}-${id}.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  return report;
}

try {
  const result = await locked<unknown>(
    (assertLock) =>
      command === "render"
        ? render(assertLock)
        : command === "approve"
          ? approve()
          : command === "send"
            ? send(assertLock)
            : Promise.reject(
                new Error("명령: render | approve | send, 게시 UUID"),
              ),
    renderSnapshot ? 5 : 3,
  );
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stdout.write(JSON.stringify({ error: safeError(error) }) + "\n");
  process.exitCode = 1;
} finally {
  await (await database()).$disconnect();
}
