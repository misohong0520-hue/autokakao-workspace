import express from "express";
import {mountPcSetup} from "./pc-setup.mjs";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {pcPath,pinPcRequest} from "../shared/pc-path.mjs";

const digest=v=>createHash("sha256").update(v).digest("hex");
const secret=()=>randomBytes(24).toString("base64url");
const fail=(res,status,error)=>res.status(status).json({error});
export function createPcRelay(db) {
  // Personal bindings use their own tables. Old experimental shared-PC rows are never used.
  db.exec("CREATE TABLE IF NOT EXISTS personal_pc(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,account TEXT NOT NULL,token TEXT NOT NULL,seen INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS personal_pc_owner ON personal_pc(owner,revoked); CREATE TABLE IF NOT EXISTS personal_pc_code(digest TEXT PRIMARY KEY,owner TEXT NOT NULL,session TEXT NOT NULL,expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS personal_pc_view(owner TEXT NOT NULL,session TEXT NOT NULL,device TEXT,PRIMARY KEY(owner,session));");
  if(!db.prepare('PRAGMA table_info(personal_pc)').all().some(c=>c.name==='platform'))db.exec("ALTER TABLE personal_pc ADD COLUMN platform TEXT NOT NULL DEFAULT 'win32'");
  db.exec("CREATE TABLE IF NOT EXISTS personal_pc_presence(owner TEXT NOT NULL,session TEXT NOT NULL,device TEXT NOT NULL,PRIMARY KEY(owner,session))");
  const tasks=new Map(), agent=express.Router(), member=express.Router();
  const owned=(owner)=>db.prepare("SELECT * FROM personal_pc WHERE owner=? AND revoked=0 ORDER BY rowid DESC LIMIT 1").get(owner);
  const kakao=(owner)=>!!db.prepare("SELECT 1 FROM account WHERE userId=? AND providerId='kakao'").get(owner);
  function selection(req) {
    if(!kakao(req.owner)) return null;
    const id=owned(req.owner)?.id??null;
    const row=db.prepare("SELECT * FROM personal_pc_view WHERE owner=? AND session=?").get(req.owner,req.memberSession);
    if(row?.session===req.memberSession && row.device===id) return id;
    db.prepare("INSERT OR REPLACE INTO personal_pc_view VALUES(?,?,?)").run(req.owner,req.memberSession,id);
    return id;
  }
  function rejectTasks(owner,session) {
    for(const t of tasks.values()) if(t.owner===owner && (!session || t.session===session)) t.finish(403,{error:"PC 연결 또는 회원 세션이 변경됐습니다."});
  }
  member.use(express.json({limit:"4kb",inflate:false}));
  member.post("/activate",(req,res)=>{
    const id=selection(req);
    if(!id||req.body?.device!==id)return fail(res,403,"본인 PC 연결을 확인하세요.");
    db.prepare("INSERT OR REPLACE INTO personal_pc_presence VALUES(?,?,?)").run(req.owner,req.memberSession,id);
    res.json({ok:true});
  });
  member.post("/deactivate",(req,res)=>{
    db.prepare("DELETE FROM personal_pc_presence WHERE owner=? AND session=?").run(req.owner,req.memberSession);
    res.json({ok:true});
  });
  member.get("/",(req,res)=>{
    const d=kakao(req.owner)?owned(req.owner):null;
    res.json({canPair:kakao(req.owner),selected:selection(req),device:d?{id:d.id,name:d.name,online:Date.now()-d.seen<15000,accountHint:d.account.slice(0,8),platform:d.platform}:null});
  });
  member.post("/pair-code",(req,res)=>{
    if(!kakao(req.owner)) return fail(res,403,"본인 PC를 연결하려면 카카오로 로그인하세요.");
    const code=secret(), expires=Date.now()+600000;
    db.prepare("DELETE FROM personal_pc_code WHERE owner=? OR expires<?").run(req.owner,Date.now());
    db.prepare("INSERT INTO personal_pc_code VALUES(?,?,?,?)").run(digest(code),req.owner,req.memberSession,expires);
    res.json({code,expiresAt:new Date(expires).toISOString()});
  });
  member.post("/source",(req,res)=>{
    const id=req.body?.device,d=owned(req.owner);
    if(!kakao(req.owner) || !d || id!==d.id) return fail(res,403,"본인에게 등록된 PC만 사용할 수 있습니다.");
    rejectTasks(req.owner,req.memberSession);
    db.prepare("INSERT OR REPLACE INTO personal_pc_view VALUES(?,?,?)").run(req.owner,req.memberSession,id);
    res.json({ok:true});
  });
  member.post("/disconnect",(req,res)=>{
    const d=owned(req.owner);
    if(!d || d.id!==req.body?.device || !kakao(req.owner)) return fail(res,403,"본인 PC 연결을 확인하세요.");
    db.prepare("UPDATE personal_pc SET revoked=1 WHERE owner=?").run(req.owner);
    db.prepare("DELETE FROM personal_pc_code WHERE owner=?").run(req.owner);
    db.prepare("DELETE FROM personal_pc_setup WHERE owner=?").run(req.owner);
    db.prepare("DELETE FROM personal_pc_setup_done WHERE owner=?").run(req.owner);
    db.prepare("DELETE FROM personal_pc_view WHERE owner=?").run(req.owner);
    rejectTasks(req.owner);
    res.json({ok:true});
  });
  agent.use(express.json({limit:"4kb",inflate:false,type:req=>req.path.startsWith("/setup/")&&req.is("application/json")}));
  mountPcSetup({db,agent,member,kakao,rejectTasks});
  agent.post("/pair",express.json({limit:"4kb",inflate:false}),(req,res)=>{
    const {code,name,account,confirmed}=req.body??{};
    if(typeof code!=="string" || code.length>100 || typeof name!=="string" || !name.trim() || name.length>64 || !/^[a-f0-9]{8,128}$/i.test(account??"") || confirmed!==true)
      return fail(res,400,"본인 PC 확인과 연결 정보를 확인하세요.");
    const entry=db.prepare("SELECT * FROM personal_pc_code WHERE digest=? AND expires>?").get(digest(code),Date.now());
    if(!entry || !kakao(entry.owner) || !db.prepare("SELECT 1 FROM session WHERE id=? AND userId=? AND expiresAt>?").get(entry.session,entry.owner,Date.now()))
      return fail(res,403,"연결 코드가 만료됐거나 발급한 회원이 로그아웃했습니다.");
    const id=randomUUID(), token=secret();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM personal_pc_code WHERE digest=?").run(entry.digest);
      db.prepare("UPDATE personal_pc SET revoked=1 WHERE owner=?").run(entry.owner);
      db.prepare("DELETE FROM personal_pc_view WHERE owner=?").run(entry.owner);
      db.prepare("INSERT INTO personal_pc(id,owner,name,account,token,seen) VALUES(?,?,?,?,?,?)").run(id,entry.owner,name.trim(),account,digest(token),Date.now());
      db.prepare("INSERT OR REPLACE INTO personal_pc_view VALUES(?,?,?)").run(entry.owner,entry.session,id);
      db.exec("COMMIT");
    } catch(e) {db.exec("ROLLBACK");throw e;}
    rejectTasks(entry.owner);
    res.status(201).json({id,token,account});
  });
  agent.use((req,res,next)=>{
    const token=req.get("authorization")?.match(/^Bearer ([a-zA-Z0-9_-]{32})$/)?.[1];
    const d=token&&db.prepare("SELECT * FROM personal_pc WHERE token=? AND revoked=0").get(digest(token));
    if(!d) return fail(res,401,"PC 연결이 해제됐습니다.");
    req.pc=d;db.prepare("UPDATE personal_pc SET seen=? WHERE id=?").run(Date.now(),d.id);next();
  });
  agent.use(express.json({limit:"48mb",inflate:false}));
  const sessionActive=pc=>!!db.prepare("SELECT 1 FROM personal_pc_presence p JOIN session s ON s.id=p.session AND s.userId=p.owner WHERE p.owner=? AND p.device=? AND s.expiresAt>? LIMIT 1").get(pc.owner,pc.id,Date.now());
  agent.post("/lifecycle",(req,res)=>res.json({active:sessionActive(req.pc)}));
  function active(t) {
    return !!db.prepare("SELECT 1 FROM session WHERE id=? AND userId=? AND expiresAt>?").get(t.session,t.owner,Date.now()) &&
      db.prepare("SELECT device FROM personal_pc_view WHERE owner=? AND session=?").get(t.owner,t.session)?.device===t.device &&
      owned(t.owner)?.id===t.device;
  }
  agent.post("/poll",(req,res)=>{
    const pending=[];
    for(const [id,t] of tasks) {
      if(!active(t)) {t.finish(403,{error:"PC 연결 또는 회원 세션이 변경됐습니다."});continue;}
      if(t.device===req.pc.id && !t.claimed) {t.claimed=true;pending.push({id,method:t.method,path:t.path,body:t.body,account:req.pc.account});if(pending.length===8)break;}
    }
    res.json({tasks:pending,sessionActive:sessionActive(req.pc)});
  });
  agent.post("/result",(req,res)=>{
    const b=req.body,t=tasks.get(b?.id);
    if(!t || !t.claimed || t.device!==req.pc.id) return fail(res,404,"완료할 PC 요청이 없습니다.");
    if(!active(t)) {t.finish(403,{error:"PC 연결 또는 회원 세션이 변경됐습니다."});return res.sendStatus(204);}
    if(!Number.isInteger(b.status)||b.status<200||b.status>599||!["application/json","image/png","image/jpeg"].includes(b.type)||typeof b.data!=="string"||b.data.length>45*1024*1024) return fail(res,400,"PC 응답 형식을 확인하세요.");
    t.finish(b.status,b.data,b.type);res.sendStatus(204);
  });
  function forward(req,res,next) {
    const id=selection(req),expected=req.get("X-Workspace-Device");
    if(!id)return fail(res,403,"본인 카카오톡 PC를 먼저 연결하세요.");
    if(expected!==id) return fail(res,409,"PC 연결 대상이 바뀌었습니다. 새로고침하세요.");
    const d=owned(req.owner);
    if(!d || d.id!==id) return fail(res,403,"본인 PC 연결을 확인하세요.");
    if(Date.now()-d.seen>=15000) return fail(res,503,"본인 PC가 오프라인입니다. PC 연결 프로그램과 기존 백엔드를 실행하세요.");
    if(!pcPath(req.method,req.url)) return fail(res,404,"기존 PC 앱에서 지원하는 경로가 아닙니다.");
    let request;
    try {request=pinPcRequest({method:req.method,path:req.url,body:req.body},d.account);}
    catch(e){return fail(res,403,e.message);}
    const bodyBytes=Buffer.byteLength(JSON.stringify(request.body??{}));
    if(tasks.size>=100||[...tasks.values()].filter(t=>t.owner===req.owner).length>=12||[...tasks.values()].reduce((n,t)=>n+t.bodyBytes,bodyBytes)>32*1024*1024)return fail(res,429,"PC 작업이 많습니다. 완료 후 다시 시도하세요.");
    const taskId=randomUUID(),t={...request,bodyBytes,owner:req.owner,session:req.memberSession,device:id,claimed:false};
    const timer=setTimeout(()=>t.finish(504,{error:"PC 응답 시간이 초과됐습니다. 실제 전송 여부는 실행 기록에서 확인하세요."}),25000);
    t.finish=(status,data,type="application/json")=>{
      if(!tasks.delete(taskId))return;
      clearTimeout(timer);
      if(!res.destroyed) {if(typeof data==="string")res.status(status).type(type).send(type.startsWith("image/")?Buffer.from(data,"base64"):data);else res.status(status).json(data);}
    };
    tasks.set(taskId,t);
    res.on("close",()=>{if(tasks.delete(taskId))clearTimeout(timer);});
  }
  return {agent,member,forward,canPair:kakao};
}
