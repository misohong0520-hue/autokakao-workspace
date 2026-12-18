import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

export const CODEX_MODEL = "gpt-6.2-sol";
export const CODEX_REASONING = "ultra";

// 모델 서비스 호출 경계다. DB 환경변수를 뺀 별도 프로세스에 원고/사진과 JSON 스키마만 전달한다.
// 생성 결과를 파일로 받아 파싱하며, 원고 내용과 근거의 추가 검증은 호출 측에서 수행한다.
export async function askCodex(prompt: string, schema: object, image?: string): Promise<unknown> {
  const directory = await mkdtemp(join(tmpdir(), "ttj-codex-"));
  try {
    const {stdout} = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "(Get-Command codex.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source"], {windowsHide: true});
    const schemaPath = join(directory, "schema.json");
    const output = join(directory, "result.json");
    await writeFile(schemaPath, JSON.stringify(schema));
    const allowed = /^(?:SYSTEMROOT|WINDIR|PATH|PATHEXT|USERPROFILE|HOME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP|COMSPEC|CODEX_HOME|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\))$/i;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
    const args = ["exec", "--model", CODEX_MODEL, "--ephemeral", "--ignore-user-config", "--ignore-rules",
      "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "-c", 'approval_policy="never"',
      "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0", "-c", `model_reasoning_effort="${CODEX_REASONING}"`,
      "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "hooks",
      "--disable", "plugins", "--disable", "computer_use", "--disable", "multi_agent", "--disable", "multi_agent_v2",
      "--output-schema", schemaPath, "--output-last-message", output];
    if (image) args.push("--image", resolve(image));
    args.push("-");
    await new Promise<void>((done, fail) => {
      const child = spawn(stdout.trim(), args, {
        cwd: directory, env, windowsHide: true, stdio: ["pipe", "ignore", "ignore"], timeout: 600000,
      });
      child.once("error", () => fail(new Error("Codex CLI 실행 실패")));
      child.once("close", code => code === 0 ? done() : fail(new Error(`Codex CLI 응답 실패 (${code}). 로그인·사용 한도를 확인하세요.`)));
      child.stdin.on("error", () => {});
      child.stdin.end(prompt, "utf8");
    });
    return JSON.parse(await readFile(output, "utf8"));
  } finally { await rm(directory, {recursive: true, force: true}); }
}
