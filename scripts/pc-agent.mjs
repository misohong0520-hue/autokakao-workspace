// A visible, user-operated Windows client for the existing personal PC relay.
// One locally selected window per run; the web side never chooses a native handle.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, openSync, closeSync, unlinkSync } from "node:fs";
import { hostname } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomInt } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { native } from "../backend/src/kakao/native.ts";
import { windowsWorkspace } from "../backend/src/kakao/windows-workspace.mjs";

const file = fileURLToPath(import.meta.url);
const root = resolve(dirname(file), "..");
const server = "https://autokakao.hongsik.blog";
const validCode = /^[A-Za-z0-9_-]{32}$/;
export function parsePairInput(input) {
  const parts = input.trim().split(/\s+/);
  if (validCode.test(input.trim())) return {code:input.trim(), startup:false};
  if (parts[0]==="node" && parts[1]==="scripts/pc-agent.mjs" && parts[2]==="--server" &&
      parts[3]===server && parts[4]==="--code" && validCode.test(parts[5]) &&
      parts[6]==="--confirm-own-pc" &&
      (parts.length===7 || (parts.length===8 && parts[7]==="--install-startup")))
    return {code:parts[5], startup:parts.length===8};
  throw Error("본인 웹 화면의 새 연결 명령 한 줄을 그대로 붙여 넣으세요.");
}
export async function cloudRequest(config,path,body,signal) {
  const r=await fetch(server+"/mission-api/pc-agent/"+path,{
    method:"POST",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(18000)]),
    headers:{Origin:server,"Content-Type":"application/json",...(config.token?{Authorization:"Bearer "+config.token}:{})},
    body:JSON.stringify(body)
  });
  if(!r.ok)throw Object.assign(Error("PC 연결 서버 응답 "+r.status),{status:r.status});
  return r.status===204?null:r.json();
}
export async function runAgent(config, workspace, signal, request=cloudRequest) {
  const complete=[];
  let offline=false;
  while(!signal.aborted){
    try{
      while(complete.length){
        try{await request(config,"result",complete[0],signal);}
        catch(e){if(e.status!==404 && e.status!==403)throw e;}
        complete.shift();
      }
      const {tasks}=await request(config,"poll",{},signal);
      for(const task of tasks){
        if(signal.aborted) return;
        try{complete.push(await workspace.execute(task));}
        catch{complete.push({id:task.id,status:409,type:"application/json",data:JSON.stringify({error:"Windows에서 대상 창을 확인해 주세요."})});}
      }
      if(offline)console.log("연결이 복구됐습니다. 창을 다시 선택해 주세요.");
      offline=false;
      await delay(tasks.length?40:750,undefined,{signal});
    }catch(e){
      if(signal.aborted)return;
      if(e.status===401)throw Error("PC 등록이 해제됐습니다. 새 코드로 다시 연결하세요.");
      if(!offline){
        workspace.clear();
        console.log("네트워크를 확인하세요. 창 공유를 중지하고 다시 연결하는 중입니다.");
      }
      offline=true;
      await delay(3000,undefined,{signal}).catch(()=>{});
    }
  }
}

function lockState(state) {
  const path=state+".lock";
  mkdirSync(dirname(state),{recursive:true});
  if(existsSync(path)){
    const pid=Number(readFileSync(path,"utf8"));
    if(!Number.isSafeInteger(pid)||pid<1)throw Error("PC 연결 잠금 파일을 확인하세요.");
    try{process.kill(pid,0);throw Error("PC 연결 프로그램이 이미 실행 중입니다.");}
    catch(e){if(e.code!=="ESRCH")throw e;}
    unlinkSync(path);
  }
  const fd=openSync(path,"wx",0o600);
  writeFileSync(fd,String(process.pid));closeSync(fd);
  return ()=>{if(existsSync(path))unlinkSync(path);};
}
function startupFile() {
  return join(process.env.APPDATA,"Microsoft/Windows/Start Menu/Programs/Startup/Autokakao-Window.cmd");
}
function installStartup() {
  // Never put a token or pairing code in the startup file.
  const app=join(root,"Start-Autokakao.cmd");
  if(!existsSync(app) || /[%"\r\n]/.test(app))throw Error("압축을 푼 경로를 확인하세요.");
  const lines=["@echo off","chcp 65001 >nul","setlocal DisableDelayedExpansion",'"'+app+'"',""];
  writeFileSync(startupFile(),lines.join("\r\n"),"utf8");
  console.log("Windows 로그인 시 연결 프로그램이 표시됩니다. 창 공유는 매번 직접 선택합니다.");
}

// Local approval is never inferred from a web request. While a prompt is
// active, only its one-use number can authorize it. Pasted text is never run.
function localConsole(rl,account,controller) {
  let pending=null, listing=[], listingBusy=false;
  const approve=({op,room,text})=>new Promise(resolve=>{
    if(pending || controller.signal.aborted || listingBusy)return resolve(false);
    const pin=String(randomInt(1000,10000));
    const timer=setTimeout(()=>{if(pending?.pin===pin) pending.end(false);},60000);
    pending={pin,end:ok=>{clearTimeout(timer);pending=null;resolve(ok);if(!ok)console.log("요청을 취소했습니다.");}};
    console.log("\n선택한 방  "+room);
    if(op==="stage") console.log("아래 초안을 빈 입력란에 넣습니다. 전송은 카카오톡에서 직접 합니다.\n"+JSON.stringify(text));
    else console.log("이 창에 보이는 텍스트를 로그인한 웹 화면에 전달합니다. 개인정보가 없는지 확인하세요.");
    console.log("승인하려면 60초 안에 "+pin+" 입력 후 Enter · 취소하려면 Enter");
  });
  const workspace=windowsWorkspace({account,approve});
  const list=async()=>{
    listing=[];
    console.log("\n카카오톡에서 사용할 채팅방을 별도 창으로 열어 주세요.");
    listing=await workspace.choices();
    listing.forEach((w,i)=>console.log("  "+(i+1)+". "+w.title));
    if(!listing.length)console.log("선택 가능한 창이 없습니다. 같은 제목의 창은 하나만 열어 주세요.");
    console.log("번호를 입력하면 해당 창 제목이 내 웹 화면에 공유됩니다.\nL  새로고침    0  공유 중지    Q  종료");
  };
  const handle=async line=>{
    const s=line.trim().toLowerCase();
    if(s==="q"){controller.abort();return;}
    if(s==="0"){pending?.end(false);workspace.clear();console.log("창 공유를 중지했습니다.");return;}
    if(pending){pending.end(s===pending.pin);return;}
    if(listingBusy)return;
    listingBusy=true;
    try {
      if(s==="l"||!s) return await list();
      const w=listing[Number(s)-1];
      if(!/^[1-9]\d{0,2}$/.test(s)||!w){console.log("L을 입력해 목록을 확인하세요.");return;}
      await workspace.select(w);
      console.log("공유 중  "+workspace.current()+"\n웹 화면의 방 목록을 새로고침하세요. 0을 입력하면 공유를 중지합니다.");
    } finally { listingBusy=false; }
  };
  rl.on("line",line=>void handle(line).catch(()=>console.log("채팅창이 변경됐습니다. L을 입력해 목록을 새로고침하세요.")));
  controller.signal.addEventListener("abort",()=>{pending?.end(false);workspace.clear();},{once:true});
  return {workspace,start:()=>handle("l")};
}

async function main() {
  if(process.platform!=="win32" || process.arch!=="x64")throw Error("Windows x64용 Node.js 22.23 이상이 필요합니다.");
  const args=process.argv.slice(2);
  if(args[0]==="--check"){
    if((await native({op:"check"})).ready) console.log("Windows 연결 준비 완료 · 컴파일 확인 · 등록 및 창 조회 없음");
    return;
  }
  const state=join(process.env.LOCALAPPDATA,"Autokakao-Window","personal-pc.json");
  const release=lockState(state);
  const controller=new AbortController();
  const rl=createInterface({input:process.stdin,output:process.stdout,terminal:true,historySize:0});
  rl.on("SIGINT",()=>controller.abort());
  rl.on("close",()=>controller.abort());
  const ask=question=>rl.question(question,{signal:controller.signal});
  try{
    if(args[0]==="--remove"){
      if(existsSync(startupFile()))unlinkSync(startupFile());
      if(existsSync(state))unlinkSync(state);
      console.log("이 PC의 자동 시작과 연결 정보를 지웠습니다. 웹에서도 PC 등록 해제를 눌러 주세요.");
      return;
    }
    await native({op:"check"});
    let config=existsSync(state)?JSON.parse(readFileSync(state,"utf8")):null;
    console.log("카카오톡 워크스페이스 · "+server+"\n공유할 채팅창은 이 PC에서 직접 선택합니다. Ctrl+C로 종료할 수 있습니다.");
    let input="";
    if(args.length && args[0]!=="--pair") input="node scripts/pc-agent.mjs "+args.join(" ");
    else if(!config || args[0]==="--pair") input=await ask("본인의 연결 명령 한 줄을 붙여 넣고 Enter를 누르세요.\n");
    if(input){
      const {code,startup}=parsePairInput(input);
      console.log("웹과 PC 카카오톡이 모두 내 계정인지 직접 확인하세요. 사이트에는 PC 이름이 표시됩니다.");
      console.log("타인에게 받은 명령은 사용하지 마세요. 기존 PC를 등록했으면 등록 대상이 바뀝니다.");
      if((await ask("본인 PC 등록에 동의하면 Y 입력 후 Enter  ")).trim().toLowerCase()!=="y")return;
      const account=randomBytes(20).toString("hex");
      const paired=await cloudRequest({},"pair",{code,name:hostname().slice(0,64),account,confirmed:true},controller.signal);
      if(paired.account!==account||!validCode.test(paired.token))throw Error("등록 응답을 확인하세요.");
      config={id:paired.id,token:paired.token,account};
      writeFileSync(state+".tmp",JSON.stringify(config),{mode:0o600});
      renameSync(state+".tmp",state);
      console.log("PC 등록 완료. 다음 카카오 로그인부터 이 PC가 선택됩니다.");
      if(startup && (await ask("Windows 로그인 시 이 창을 자동 실행하려면 Y 입력 후 Enter, 건너뛰려면 Enter  ")).trim().toLowerCase()==="y")
        installStartup();
    }
    if(!config || !validCode.test(config.token) || !/^[a-f0-9]{40}$/.test(config.account))
      throw Error("연결 명령이 필요합니다. Start-Autokakao.cmd를 다시 실행하세요.");
    const {workspace,start}=localConsole(rl,config.account,controller);
    console.log("웹에 연결 중입니다. 새 계정으로 바꿀 때는 먼저 웹에서 PC 등록을 해제하세요.");
    void start().catch(()=>console.log("L을 입력해 창 목록을 새로고침하세요."));
    await runAgent(config,workspace,controller.signal);
  }catch(e){
    if(!controller.signal.aborted){
      if(e.status===401 && existsSync(state))unlinkSync(state);
      if(e.status===403)throw Error("연결 코드가 만료됐습니다. 웹에서 다시 발급하세요.");
      throw e;
    }
  }finally{
    controller.abort();rl.close();release();
  }
}
if(process.argv[1] && resolve(process.argv[1])===file)main().catch(e=>{
  console.error(e.message);process.exitCode=1;
});
