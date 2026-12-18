import { z } from "zod";
import {
  approvedCardFormat,
  installApprovedCardFormat,
} from "../../backend/src/brandconnect/card-renderer";
import {
  database,
  locked,
  safeError,
} from "../../backend/src/brandconnect/store";

// approve는 채팅에서 디자인과 정기 게시를 명시적으로 승인받은 경우에만 실행한다.
try {
  const command = process.argv[2] ?? "status";
  const result =
    command === "approve"
      ? await locked(() =>
          installApprovedCardFormat(
            z.uuid().parse(process.argv[3]),
            process.argv[4] ? z.uuid().parse(process.argv[4]) : undefined,
          ),
        )
      : command === "status"
        ? (await approvedCardFormat()).record
        : (() => {
            throw new Error("명령: status | approve 게시UUID [스냅샷UUID]");
          })();
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stdout.write(JSON.stringify({ error: safeError(error) }) + "\n");
  process.exitCode = 1;
} finally {
  await (await database()).$disconnect();
}
