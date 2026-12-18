// Windows 메모리·창·입력 처리를 JSON 요청으로 C# 브리지에 위임하는 경계다.
import { spawn, execFile } from "node:child_process";
import { readFile, mkdir, access, rename, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export interface NativeWindow {
  title: string;
  class: string;
  hwnd: number;
  pid: number;
}
export interface NativeState {
  running: boolean;
  loggedIn: boolean;
  pids: number[];
  windows: NativeWindow[];
  version: string | null;
  sessionId: number;
}
const directory = fileURLToPath(new URL("../../native/", import.meta.url));
let executable: Promise<string> | undefined;
// C# 소스 해시가 같으면 실행 파일을 재사용한다. 컴파일은 Windows 내장 .NET Framework csc로 수행한다.
async function build() {
  if (process.platform !== "win32")
    throw new Error("카카오톡 엔진은 Windows 전용입니다.");
  const names = [
    "Scanner.cs",
    "WindowsInterop.cs",
    "BackgroundInput.cs",
    "Bridge.cs",
  ];
  const hash = createHash("sha256");
  for (const name of names) hash.update(await readFile(join(directory, name)));
  const bin = join(directory, "bin");
  await mkdir(bin, { recursive: true });
  const target = join(bin, `kakao-${hash.digest("hex").slice(0, 20)}.exe`);
  try {
    await access(target);
    return target;
  } catch {}
  const framework = join(
    process.env.WINDIR!,
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
  );
  const refs = [
    "System.Web.Extensions.dll",
    "System.Windows.Forms.dll",
    "System.Drawing.dll",
    ...[
      "UIAutomationClient.dll",
      "UIAutomationTypes.dll",
      "WindowsBase.dll",
    ].map((x) => join("WPF", x)),
  ];
  const temporary = join(bin, `${randomUUID()}.exe`);
  try {
    await promisify(execFile)(
      join(framework, "csc.exe"),
      [
        "/nologo",
        "/target:exe",
        "/platform:x64",
        `/out:${temporary}`,
        ...refs.map((r) => `/reference:${join(framework, r)}`),
        ...names.map((n) => join(directory, n)),
      ],
      { windowsHide: true },
    );
    try {
      await rename(temporary, target);
    } catch (e) {
      try {
        await access(target);
      } catch {
        throw e;
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
  return target;
}
// 한 프로세스에서 build Promise를 공유하고, 명령행 대신 stdin/stdout으로 JSON을 교환한다.
export async function native<T>(request: Record<string, unknown>): Promise<T> {
  executable ??= build().catch((e) => {
    executable = undefined;
    throw e;
  });
  const exe = await executable;
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "",
      error = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (s) => (output += s));
    child.stderr.on("data", (s) => (error += s));
    child.on("error", reject);
    child.stdin.on("error", () => {});
    child.on("close", (code) => {
      try {
        const result = JSON.parse(output.replace(/^\uFEFF/, ""));
        if (code !== 0 || !result.ok)
          throw new Error(result.error || error || "Windows 연동 실패");
        resolve(result.data);
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}
