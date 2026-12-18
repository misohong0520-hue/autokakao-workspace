import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// A child process selects an isolated cache before the engine module loads.
// The user's original keys.tsv and hotregions.txt are never removed or edited.
if (process.argv.includes("--child")) {
  const { run } = await import("../src/kakao/engine");
  const before = (await run("ping")) as { cachedKeys: number };
  assert.equal(before.cachedKeys, 0);
  const result = (await run("read", ["[AI] 정보 공유방", "--n", "1"])) as {
    count: number;
    messages: unknown[];
  };
  const after = (await run("ping")) as { cachedKeys: number };
  assert.equal(result.count, 1);
  assert.equal(result.messages.length, 1);
  assert.ok(after.cachedKeys >= 2, "room list and chat keys must be recovered");
  console.log(
    JSON.stringify({
      engine: "node-native",
      initialKeys: 0,
      recoveredKeys: after.cachedKeys,
      messages: result.count,
    }),
  );
} else {
  const temporary = await mkdtemp(join(tmpdir(), "ttj-node-cold-test-"));
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", fileURLToPath(import.meta.url), "--child"],
      {
        windowsHide: true,
        env: { ...process.env, TTJ_KAKAO_STATE_DIR: temporary },
        maxBuffer: 1024 * 1024,
      },
    );
    process.stdout.write(stdout);
    console.log("PASS cold key recovery / SQLCipher read without PowerShell");
  } finally {
    if (dirname(resolve(temporary)) !== resolve(tmpdir()))
      throw new Error("Unexpected test cache directory");
    await rm(temporary, { recursive: true, force: true });
  }
}
