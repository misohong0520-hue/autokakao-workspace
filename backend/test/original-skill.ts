import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

// 원본 PowerShell과 결과를 비교할 때만 사용하는 개발용 검사다.
// 운영 코드에서 이 모듈을 import하지 않아도 모든 Node 엔진 기능이 동작한다.
const originals = {
  "SKILL.md":
    "439d91970fe4088ad329dd73191efce6719cb2ba082266c50d7d336eb1cc15d7",
  "tool/ttj-kakao-core.ps1":
    "b23b0165a8315c11bd31b4e13da3709249c816777a84ef17b8ddc4a545e9850c",
  "tool/ttj-kakao.cmd":
    "a4cb22bc42fea413cfe1d8fd3870d917607a1ab4c3f982f852dd9f5642b32885",
};

export async function verifyOriginalSkill() {
  for (const [file, expected] of Object.entries(originals)) {
    const bytes = await readFile(
      new URL(file, new URL("../../", import.meta.url)),
    );
    if (createHash("sha256").update(bytes).digest("hex") !== expected)
      throw new Error(`원본 스킬과 일치하지 않습니다: ${file}`);
  }
}
