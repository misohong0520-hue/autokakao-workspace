// The user selects one window locally. The server receives a short-lived public
// room ID, never a native handle or the PC's other window titles.
import { randomUUID } from "node:crypto";
import { enqueue, getJob, listJobs } from "../jobs.ts";
import { native } from "./native.ts";
import { pinPcRequest } from "../../../shared/pc-path.mjs";

const invalid = "Windows 연결 창에서 채팅창을 다시 선택해 주세요.";
const unsupported = "공개 PC 연결은 선택한 창의 화면 조회와 초안 입력을 지원합니다. 다른 기능은 예시 방에서 체험하세요.";
const response = (id,status,data) => ({id,status,type:"application/json",data:JSON.stringify(data)});
const safeTitle = s => typeof s === "string" && s.trim() && s.length <= 200 &&
  !/[\p{Cc}\p{Cf}]/u.test(s);
const same = (a,b) => a?.hwnd === b?.hwnd && a?.title === b?.title && a?.pid === b?.pid;

export function windowsWorkspace({account, approve, call = native}) {
  let selected = null;
  const ids = new Set();
  async function choices() {
    const {windows} = await call({op:"windows"});
    return windows.filter(w => safeTitle(w.title) && windows.filter(x=>x.title===w.title).length===1);
  }
  function clear() {
    for(const id of ids) {
      const job = getJob(id);
      if (job) delete job.result;
    }
    ids.clear();
    selected = null;
  }
  async function select(choice) {
    const current = (await choices()).find(w=>same(choice,w));
    if (!current) throw Error(invalid);
    clear();
    selected = {...current,chatId:randomUUID()};
  }
  async function check(w) {
    if (!w || w!==selected) throw Error(invalid);
    const valid = (await choices()).some(x=>same(w,x));
    if (!valid || w!==selected) {
      if (w===selected) clear();
      throw Error(invalid);
    }
  }
  const current = () => selected?.title ?? null;
  async function run(body, w) {
    const {command} = body;
    if (command === "ping") {
      return {source:"open-windows",engine:"node-native",running:Boolean(selected),
        loggedIn:Boolean(selected),activeAccount:account,accountCount:1,
        cachedKeys:0,storeReadable:false,version:null};
    }
    if (command === "rooms" || command === "windows") {
      if(w) await check(w);
      const base = {source:"open-windows",count:w?1:0};
      if(command === "windows") return {...base,windows:w?[{title:w.title,hwnd:1,isMain:false}]:[]};
      return {...base,rooms:w?[{title:w.title,accountId:account,chatId:w.chatId,
        members:"",unread:"",keyCached:false,lastMessage:null,lastUpdated:null}]:[]};
    }
    if (!w || body.room !== w.title || (body.chatId !== undefined && body.chatId!==w.chatId))
      throw Error(invalid);
    await check(w);
    const window = {title:w.title,hwnd:w.hwnd,pid:w.pid};
    if (command === "peek") {
      if (!await approve({op:"peek",room:w.title})) throw Error("PC에서 화면 조회를 승인하지 않았습니다.");
      await check(w);
      const result = await call({...window,op:"peek"});
      await check(w);
      return {room:w.title,lines:result.lines};
    }
    if (command !== "send" || body.transport !== "window" || body.me ||
        body.image !== undefined || body.chatId !== w.chatId ||
        !(body.dryRun === true || body.stage === true) ||
        typeof body.text !== "string" || !body.text.trim() || body.text.length>2000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(body.text))
      throw Error(unsupported);
    if(body.dryRun === true) return {ok:true,sent:false,status:"dry-run"};
    if (!await approve({op:"stage",room:w.title,text:body.text}))
      throw Error("PC에서 초안 입력을 승인하지 않았습니다.");
    await check(w);
    return call({...window,op:"stage",text:body.text});
  }
  async function execute(task) {
    const id=task?.id;
    const fail=(status,error)=>response(id,status,{error});
    if (!id || task.account !== account) return fail(403,"등록된 PC가 다릅니다.");
    let req;
    try {req=pinPcRequest(task,account);} catch {return fail(403,"허용되지 않은 요청입니다.");}
    if (req.method==="GET" && req.path==="/api/jobs")
      return response(id,200,listJobs().filter(j=>ids.has(j.id)));
    const jobId = /^\/api\/jobs\/([0-9a-f-]+)$/.exec(req.path)?.[1];
    if (req.method==="GET" && jobId) {
      const job = ids.has(jobId) && getJob(jobId);
      return job?response(id,200,job):fail(404,"이번 연결의 작업을 찾을 수 없습니다.");
    }
    if (req.method!=="POST" || req.path!=="/api/jobs" ||
        !["ping","rooms","windows","peek","send"].includes(req.body.command))
      return fail(400,unsupported);
    const w=selected;
    try {
      const job = enqueue(req.body.command, async()=>{
        const data = await run(req.body,w);
        if (w!==selected && req.body.command!=="ping") throw Error(invalid);
        return data;
      });
      ids.add(job.id);
      if(ids.size>300) ids.delete(ids.values().next().value);
      return response(id,202,job);
    } catch {return fail(429,"진행 중인 작업이 많습니다. 잠시 후 다시 시도하세요.");}
  }
  return {choices,select,current,clear,execute};
}
