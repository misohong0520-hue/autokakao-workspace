// On Windows, tar.exe (bsdtar) creates the ZIP from a fixed source allowlist.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {mkdirSync, readFileSync, writeFileSync, mkdtempSync, lstatSync} from "node:fs";

const root=fileURLToPath(new URL("../",import.meta.url));
const dest=join(root,"mission",".test");
mkdirSync(dest,{recursive:true});
const work=mkdtempSync(join(dest,"pc-release-"));
const archive=join(work,"autokakao-windows.zip");
const files=[
  "Start-Autokakao.cmd","WINDOWS.md","scripts/pc-agent.mjs","shared/pc-path.mjs",
  "backend/package.json","backend/src/jobs.ts","backend/src/kakao/native.ts",
  "backend/src/kakao/windows-workspace.mjs","backend/native/WindowsInterop.cs",
  "backend/native/BackgroundInput.cs","backend/native/Bridge.cs"
];
for (const file of files) {
  const path=join(root,file);
  if(!lstatSync(path).isFile())throw Error("예상한 소스 파일을 찾지 못했습니다. "+file);
  const target=join(work,"src",file);
  mkdirSync(dirname(target),{recursive:true});
  const content=readFileSync(path,"utf8");
  writeFileSync(target,file.endsWith(".cmd")?content.replace(/\r?\n/g,"\r\n"):content);
}
const tar=process.platform==="win32"?"tar.exe":"bsdtar";
execFileSync(tar,["-a","-cf",archive,"-C",join(work,"src"),...files]);
const actual=execFileSync(tar,["-tf",archive],{encoding:"utf8"}).trim().split(/\r?\n/);
if(actual.length!==files.length || files.some(file=>!actual.includes(file))) throw Error("ZIP 구성 오류");
const hash=createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(archive+".sha256", hash+"  autokakao-windows.zip\n");
console.log(archive);
console.log(hash);
if(process.platform==="win32"){
  const clean=join(work,"새 PC 검증");
  mkdirSync(clean);
  execFileSync(tar,["-xf",archive,"-C",clean]);
  execFileSync(process.execPath,["scripts/pc-agent.mjs","--check"],{cwd:clean,stdio:"inherit"});
}
