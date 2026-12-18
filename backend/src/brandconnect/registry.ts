import { run } from "../kakao/engine";
import { sendProtocol } from "../kakao/protocol";
import { CHANNEL_ID, CHANNEL_TITLE } from "./domain";
import { database, locked, setup } from "./store";

/** 방 이름으로 한 번만 찾고 이후 발송은 검증한 계정·방 ID에 고정한다. */
export async function registerChannel() {
  await setup();
  return locked(async (assertLock) => {
    const db = await database();
    const state = (await run("ping", [])) as {
      loggedIn: boolean;
      activeAccount: string;
    };
    if (!state.loggedIn || !state.activeAccount)
      throw new Error("카카오톡 실행과 로그인이 필요합니다.");
    const result = (await run("rooms", ["--user", state.activeAccount])) as {
      source: string;
      rooms: { title: string; chatId: string }[];
    };
    if (result.source !== "decrypted-store" || !Array.isArray(result.rooms))
      throw new Error("로컬 방 목록을 읽지 못했습니다.");
    const normalizeName = (s: string) => s.normalize("NFC").replace(/\s/g, "");
    const matches = result.rooms.filter(
      (r) => normalizeName(r.title) === normalizeName(CHANNEL_TITLE),
    );
    if (matches.length !== 1)
      throw new Error(
        `대상 방을 하나로 확인하지 못했습니다. 일치하는 방 ${matches.length}개`,
      );
    const room = matches[0];
    const channel = await db.bcChannel.findUniqueOrThrow({
      where: { id: CHANNEL_ID },
    });
    if (channel.chatId && channel.chatId !== room.chatId)
      throw new Error(
        "기존 등록과 대상 방 ID가 다릅니다. 게시를 중단했습니다.",
      );
    assertLock();
    const receipt = await sendProtocol({
      user: state.activeAccount,
      chatId: room.chatId,
      text: "핫딜 연결 미발송 확인",
      dryRun: true,
    });
    if (
      receipt.status !== "dry-run" ||
      receipt.messagesSent !== 0 ||
      receipt.chatId !== room.chatId ||
      receipt.accountId !== state.activeAccount
    )
      throw new Error("대상 방 미발송 확인 결과가 일치하지 않습니다.");
    return db.bcChannel.update({
      where: { id: CHANNEL_ID },
      data: {
        accountId: state.activeAccount,
        chatId: room.chatId,
        title: room.title,
        verifiedAt: new Date(),
      },
    });
  });
}
