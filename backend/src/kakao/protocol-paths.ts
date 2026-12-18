import { join } from "node:path";

export function protocolPaths(accountHash: string) {
  if (!/^[a-f0-9]{1,128}$/i.test(accountHash))
    throw new Error("계정 식별자가 올바르지 않습니다.");
  const directory = join(
    process.env.TTJ_KAKAO_STATE_DIR ??
      join(process.env.USERPROFILE ?? "", ".ttj-kakao"),
    "protocol",
  );
  return {
    directory,
    vault: join(directory, `session-${accountHash}.dpapi`),
    scope: join(directory, `session-${accountHash}`),
    outbox: join(directory, "outbox", accountHash),
  };
}
