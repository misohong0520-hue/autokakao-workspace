import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,openSync,closeSync,unlinkSync} from "node:fs";
import {hostname} from "node:os";
import {resolve,dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {browserSetup,openBrowser} from "./pc-setup.mjs";
import {pcPath,pinPcRequest} from "../shared/pc-path.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const local="http://127.0.0.1:3001",localOrigin="http://127.0.0.1:3000";

export async function executeLocal(task,fetchImpl=fetch) {
  if(!pcPath(task.method,task.path))throw Error("허용된 기존 앱 경로가 아닙니다.");
  const r=await fetchImpl(local+task.path,{method:task.method,redirect:"error",signal:AbortSignal.timeout(22000),headers:{Origin:localOrigin,"Content-Type":"application/json"},body:task.method==="GET"?undefined:JSON.stringify(task.body??{})});
  const type=r.headers.get("content-type")?.split(";")[0];
  if(!["application/json","image/png","image/jpeg"].includes(type))throw Error("기존 앱 응답 형식을 확인하세요.");
  const chunks=[];let size=0;
  for await(const c of r.body){size+=c.length;if(size>32*1024*1024)throw Error("응답이 32MB보다 큽니다. 조회 범위를 줄이세요.");chunks.push(c);}
  return {id:task.id,status:r.status,type,data:Buffer.concat(chunks).toString(type.startsWith("image/")?"base64":"utf8")};
}
export async function readEngineStatus() {
  const r=await executeLocal({id:"status",method:"POST",path:"/api/jobs",body:{command:"ping"}});
  if(r.status!==202)throw Error("기존 PC 엔진 상태를 확인하세요.");
  const created=JSON.parse(r.data);
  for(let i=0;i<50;i++){
    const task=JSON.parse((await executeLocal({id:"status",method:"GET",path:"/api/jobs/"+created.id})).data);
    if(task.state==="failed")throw Error("PC 상태 조회에 실패했습니다.");
    if(task.state==="done")return task.result;
    await delay(100);
  }
  throw Error("PC 상태 확인 시간이 초과됐습니다.");
}
export async function cloudRequest(config,path,body) {
  const r=await fetch(config.server+"/mission-api/pc-agent/"+path,{method:"POST",redirect:"error",signal:AbortSignal.timeout(18000),headers:{Origin:config.server,"Content-Type":"application/json",...(config.token?{Authorization:"Bearer "+config.token}:{})},body:JSON.stringify(body)});
  if(!r.ok)throw Object.assign(Error("PC 연결 서버 응답 "+r.status),{status:r.status});
  return r.status===204?null:r.json();
}
export async function checkedTask(task,config,readStatus=readEngineStatus,execute=executeLocal) {
  if(task.account!==config.account)throw Error("등록한 PC 계정과 일치하지 않습니다.");
  // Owned job polling must remain available while a long-running original task holds its queue.
  if(!(task.method==="GET" && /^\/api\/jobs(?:\/[a-zA-Z0-9-]+)?$/.test(task.path))) {
    const status=await readStatus();
    if(status.engine!=="node-native" || status.activeAccount!==config.account)throw Error("PC의 카카오톡 계정이 변경됐습니다. 본인 계정으로 돌아오거나 다시 연결하세요.");
  }
  return execute(pinPcRequest(task,config.account));
}
export function personalExecutor(execute=executeLocal) {
  const jobs=new Set();
  return async(task)=>{
    const p=new URL(task.path,local).pathname,match=p.match(/^\/api\/jobs\/([a-zA-Z0-9-]+)$/);
    if(task.method==="GET"&&match&&!jobs.has(match[1]))
      return {id:task.id,status:404,type:"application/json",data:JSON.stringify({error:"이 PC 연결에서 실행한 작업만 조회할 수 있습니다."})};
    const response=await execute(task);
    if(response.type!=="application/json"||response.status>=400)return response;
    if(task.method==="POST"&&["/api/jobs","/api/protocol/login"].includes(p)){
      const id=JSON.parse(response.data)?.id;
      if(typeof id==="string"){jobs.add(id);if(jobs.size>1000)jobs.delete(jobs.values().next().value);}
    }
    if(task.method==="GET"&&p==="/api/jobs"){
      response.data=JSON.stringify(JSON.parse(response.data).filter(job=>jobs.has(job.id)));
    }
    return response;
  };
}
export async function runAgent(config,{signal,readStatus=readEngineStatus,executeTask=executeLocal,onOnline,sessionManaged=false}={}) {
  const complete=[];let notified=false;
  const execute=personalExecutor(executeTask);
  console.log("본인 카카오톡 PC 자동 연결 실행 중. Ctrl+C로 종료할 수 있습니다.");
  while(!signal?.aborted){
    try{
      while(complete.length){
        try{await cloudRequest(config,"result",complete[0]);}catch(e){if(e.status!==404)throw e;}
        complete.shift();
      }
      const {tasks,sessionActive}=await cloudRequest(config,"poll",{});
      if(sessionManaged&&sessionActive===false)return;
      onOnline?.();
      for(const task of tasks){
        if(signal?.aborted)break;
        try{complete.push(await checkedTask(task,config,readStatus,execute));}
        catch{complete.push({id:task.id,status:409,type:"application/json",data:JSON.stringify({error:"등록한 PC 계정과 현재 엔진 상태를 확인하세요. 요청을 자동 재실행하지 않았습니다."})});}
      }
      if(notified)console.log("PC 자동 연결이 복구됐습니다.");
      notified=false;
      await delay(tasks.length?50:750);
    }catch(e){
      if(e.status===401)throw Error("PC 등록이 해제됐습니다. 새 연결 코드로 등록하세요.");
      if(!notified)console.log("서버 연결을 재확인하고 있습니다. 완료한 명령은 재실행하지 않습니다.");
      notified=true;await delay(3000);
    }
  }
}
async function ensureBackend() {
  try{
    const h=await fetch(local+"/api/health",{signal:AbortSignal.timeout(2000)}).then(r=>r.json());
    if(h.engine!=="node-native"||h.platform!=="win32")throw Error("PORT_IN_USE");
    return null;
  }catch(e){
    if(e.message==="PORT_IN_USE")throw Error("3001 포트가 기존 Windows 엔진이 아닙니다.");
  }
  console.log("기존 TypeScript 백엔드를 시작합니다.");
  const child=spawn(process.execPath,["--import","tsx","backend/src/index.ts"],{cwd:root,windowsHide:true,stdio:["ignore","pipe","pipe"]});
  child.stdout.on("data",()=>{});child.stderr.on("data",()=>{});
  for(let i=0;i<60;i++){
    if(child.exitCode!==null)throw Error("기존 백엔드 실행 실패. 로컬 환경 설정을 확인하세요.");
    try{const h=await fetch(local+"/api/health",{signal:AbortSignal.timeout(1000)}).then(r=>r.json());if(h.engine==="node-native"&&h.platform==="win32")return child;}catch{}
    await delay(500);
  }
  child.kill();throw Error("기존 백엔드 실행 시간이 초과됐습니다.");
}
export async function waitForWebSession(config,{signal,request=cloudRequest,wait=delay,attempts=180}={}){
  for(let i=0;i<attempts&&!signal?.aborted;i++){
    try{if((await request(config,"lifecycle",{})).active===true)return true;}
    catch(e){if(e.status===401)throw e;}
    await wait(1000);
  }
  return false;
}
export function installStartup(state) {
  if(process.platform!=="win32"||!process.env.APPDATA)throw Error("Windows 시작 프로그램 경로가 필요합니다.");
  const target=join(process.env.APPDATA,"Microsoft/Windows/Start Menu/Programs/Startup/Autokakao-Personal-PC.cmd");
  // The visible console uses the saved personal binding. No code, token or password in this shortcut.
  const lines=['@echo off','chcp 65001 >nul','title 내 카카오톡 PC 자동 연결','cd /d "'+root+'"','"'+process.execPath+'" "'+join(root,"scripts/pc-agent.mjs")+'" --state "'+state+'"','if errorlevel 1 pause',''];
  writeFileSync(target,lines.join("\r\n"),"utf8");
  console.log("Windows 로그인 시 본인 PC 연결 프로그램을 시작하도록 등록했습니다.");
}
function lockState(state) {
  const path=state+".lock";
  mkdirSync(dirname(state),{recursive:true});
  if(existsSync(path)){
    const pid=Number(readFileSync(path,"utf8"));
    if(!Number.isSafeInteger(pid)||pid<1)throw Error("PC 연결 잠금 파일을 확인하세요.");
    try{process.kill(pid,0);throw Error("본인 PC 연결 프로그램이 이미 실행 중입니다.");}
    catch(e){if(e.code!=="ESRCH")throw e;}
    unlinkSync(path);
  }
  const fd=openSync(path,"wx",0o600);
  writeFileSync(fd,String(process.pid));
  let released=false;
  return ()=>{if(!released){released=true;closeSync(fd);try{unlinkSync(path);}catch{}}};
}
async function main(){
  if(process.platform!=="win32")throw Error("기존 PC 엔진은 Windows에서 실행합니다.");
  const args=process.argv.slice(2),opt=k=>{const i=args.indexOf(k);return i<0?undefined:args[i+1];};
  const sessionManaged=args.includes("--session-managed");
  const state=resolve(opt("--state")??join(root,"mission/.data/personal-pc.json"));
  let config=existsSync(state)?JSON.parse(readFileSync(state,"utf8")):null;
  const code=opt("--code");
  if(code&&!args.includes("--confirm-own-pc"))throw Error("웹에서 로그인한 본인의 카카오톡이 이 PC에 있는지 확인하고 --confirm-own-pc 옵션을 사용하세요.");
  let backend,release;
  const controller=new AbortController();
  const stop=()=>{controller.abort();backend?.kill();};
  process.once("SIGINT",stop);process.once("SIGTERM",stop);
  try{
    release=lockState(state);
    if(sessionManaged&&config&&!code&&!args.includes("--setup")&&
       !await waitForWebSession(config,{signal:controller.signal})){process.exitCode=73;return;}
    backend=await ensureBackend();
    if(code || !config || args.includes("--setup")){
      const server=opt("--server")??"https://autokakao.hongsik.blog",u=new URL(server);
      if(u.protocol!=="https:"||u.origin!==server||u.username||u.password)throw Error("HTTPS 웹앱 주소를 확인하세요.");
      const status=await readEngineStatus();
      if(status.engine!=="node-native"||!/^[a-f0-9]{8,128}$/i.test(status.activeAccount??""))throw Error("본인 카카오톡의 PC 저장소를 먼저 준비하세요.");
      if(!status.running||!status.loggedIn)throw Error('Windows 카카오톡을 실행하고 로그인한 뒤 PC 연결 프로그램에서 다시 연결하세요.');
      const paired=code?await cloudRequest({server},"pair",{code,name:hostname(),account:status.activeAccount,confirmed:true}):await browserSetup({server,name:hostname(),account:status.activeAccount,request:cloudRequest,signal:controller.signal});
      config={server,id:paired.id,token:paired.token,account:paired.account};
      mkdirSync(dirname(state),{recursive:true});
      writeFileSync(state+".tmp",JSON.stringify(config),{mode:0o600});
      renameSync(state+".tmp",state);
      if(!code)openBrowser(server+"/?pcConnected=1");
      console.log("본인 PC 등록 완료. 다음 카카오 로그인부터 이 PC가 자동 선택됩니다.");
    }
    if(!config||new URL(config.server).protocol!=="https:"||!/^[a-f0-9]{8,128}$/i.test(config.account??""))throw Error("웹앱에서 최초 PC 연결 코드를 발급받으세요.");
    if(args.includes("--install-startup"))installStartup(state);
    await runAgent(config,{signal:controller.signal,sessionManaged});
    if(sessionManaged)process.exitCode=73;
  }finally{backend?.kill();release?.();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
