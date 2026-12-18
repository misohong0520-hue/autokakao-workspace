import assert from "node:assert/strict";
import test from "node:test";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createApp} from "../server.mjs";
import {pcPath,pinPcRequest} from "../../shared/pc-path.mjs";
import {checkedTask,executeLocal,personalExecutor} from "../../scripts/pc-agent.mjs";
const origin="https://workspace.example",actualFetch=globalThis.fetch;
const providers={kakao:{clientId:"test-kakao",clientSecret:"fixture-only"}};
const accountA="a".repeat(40),accountB="b".repeat(40);
let fixtureTime=Date.now();
async function fixture(t){
  fixtureTime+=3600000;
  t.mock.timers.enable({apis:["Date"],now:fixtureTime});
  t.mock.method(globalThis,"fetch",async(input,init)=>{
    const r=new Request(input,init),u=new URL(r.url);
    if(u.href==="https://kauth.kakao.com/oauth/token"){
      const body=new URLSearchParams(await r.text());return Response.json({access_token:body.get("code"),token_type:"bearer",expires_in:3600});
    }
    if(u.href==="https://kapi.kakao.com/v2/user/me"){
      const a=r.headers.get("authorization")==="Bearer a";
      return Response.json({id:a?101:102,kakao_account:{profile:{nickname:a?"회원 A":"회원 B"}}});
    }
    if(u.hostname==="127.0.0.1")return actualFetch(input,init);
    throw Error("Unexpected external request");
  });
  const dir=mkdtempSync(join(tmpdir(),"personal-pc-test-")),dbPath=join(dir,"member.sqlite"),secret=randomUUID()+randomUUID();
  let app,server,base;
  async function start(){app=await createApp({origin,workspace:true,dbPath,secret,socialProviders:providers});server=app.listen(0,"127.0.0.1");await once(server,"listening");base="http://127.0.0.1:"+server.address().port;}
  async function stop(){server.closeAllConnections();await new Promise(r=>server.close(r));app.locals.db.close();}
  await start();
  t.after(async()=>{await stop();assert.ok(dir.startsWith(join(tmpdir(),"personal-pc-test-")));rmSync(dir,{recursive:true,force:true});});
  async function request(path,{cookie="",token,body,device}={}){
    return actualFetch(base+path,{method:body===undefined?"GET":"POST",redirect:"manual",headers:{Origin:origin,"Content-Type":"application/json",cookie,...(token?{Authorization:"Bearer "+token}:{}),...(device?{"X-Workspace-Device":device}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  }
  const cookies=r=>r.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ");
  async function login(code){
    t.mock.timers.tick(60001);
    const begin=await request("/api/auth/sign-in/social",{body:{provider:"kakao"}});
    assert.equal(begin.status,200);
    const url=new URL((await begin.json()).url);
    const r=await request("/api/auth/callback/kakao?"+new URLSearchParams({code,state:url.searchParams.get("state")}),{cookie:cookies(begin)});
    assert.equal(r.status,302);
    const cookie=cookies(r);
    assert.equal((await request("/mission-api/me",{cookie})).status,200);
    return cookie;
  }
  const member=(cookie,path,body)=>request("/mission-api/pc"+path,{cookie,body});
  const agent=(token,path,body={})=>request("/mission-api/pc-agent"+path,{token,body});
  async function pair(cookie,account){
    const r=await member(cookie,"/pair-code",{});assert.equal(r.status,200);
    const {code}=await r.json();
    const paired=await agent(null,"/pair",{code,account,name:"본인 Windows",confirmed:true});
    assert.equal(paired.status,201);
    return {...await paired.json(),code};
  }
  async function poll(token){
    for(let i=0;i<60;i++){const r=await agent(token,"/poll");assert.equal(r.status,200);const {tasks}=await r.json();if(tasks.length)return tasks;await delay(10);}
    assert.fail("PC 요청 수신 실패");
  }
  return {request,member,agent,login,pair,poll,db:()=>app.locals.db,restart:async()=>{await stop();await start();}};
}

test("Kakao login restores only the member's PC across logout and server restart",async t=>{
  const f=await fixture(t);
  let a=await f.login("a");const b=await f.login("b");
  assert.equal((await f.member("","/")).status,401);
  const pc=await f.pair(a,accountA);
  assert.equal((await f.agent(null,"/pair",{code:pc.code,account:accountA,name:"copy",confirmed:true})).status,403);
  const status=await (await f.member(a,"/")).json();
  assert.equal(status.selected,pc.id);assert.equal(status.device.online,true);assert.equal(status.canPair,true);
  assert.equal(JSON.stringify(status).includes(pc.token),false);
  assert.equal((await (await f.member(b,"/")).json()).device,null);
  assert.equal((await f.member(b,"/source",{device:pc.id})).status,403);
  assert.equal((await f.member(b,"/disconnect",{device:pc.id})).status,403);
  assert.equal((await f.member(a,"/source",{device:null})).status,403);
  assert.equal((await (await f.member(a,"/")).json()).selected,pc.id);
  const old=a;
  assert.equal((await f.request("/api/auth/sign-out",{cookie:a,body:{}})).status,200);
  assert.equal((await f.member(old,"/")).status,401);
  a=await f.login("a");
  assert.equal((await (await f.member(a,"/")).json()).selected,pc.id,"new Kakao login selects registered PC automatically");
  const another=await f.login("a");
  assert.equal((await (await f.member(another,"/")).json()).selected,pc.id);
  assert.equal((await (await f.member(a,"/")).json()).selected,pc.id,"two sessions keep independent source modes");
  assert.equal(f.db().prepare("SELECT COUNT(*) n FROM personal_pc WHERE revoked=0").get().n,1);
  assert.notEqual(f.db().prepare("SELECT token FROM personal_pc WHERE id=?").get(pc.id).token,pc.token);
  await f.restart();
  assert.equal((await (await f.member(a,"/")).json()).selected,pc.id,"server restart keeps personal registration");
  assert.equal((await f.agent(pc.token,"/poll")).status,200);
  assert.equal((await f.member(a,"/disconnect",{device:pc.id})).status,200);
  assert.equal((await f.agent(pc.token,"/poll")).status,401);
  assert.equal((await (await f.member(a,"/")).json()).selected,null);
});

test("two personal PCs cannot receive each other's requests; logout cancels queued work",async t=>{
  const f=await fixture(t),a=await f.login("a"),b=await f.login("b");
  const pcA=await f.pair(a,accountA),pcB=await f.pair(b,accountB);
  assert.equal((await f.request("/mission-api/workspace/api/jobs",{cookie:a,device:pcB.id})).status,409);
  assert.equal((await f.request("/mission-api/workspace/api/jobs",{cookie:a,device:pcA.id,body:{command:"rooms",user:accountB}})).status,403);
  const pending=f.request("/mission-api/workspace/api/jobs",{cookie:a,device:pcA.id,body:{command:"rooms"}});
  const [task]=await f.poll(pcA.token);
  assert.equal(task.body.user,accountA);assert.equal(task.account,accountA);
  assert.deepEqual((await (await f.agent(pcA.token,"/poll")).json()).tasks,[],"no repeated execution");
  assert.deepEqual((await (await f.agent(pcB.token,"/poll")).json()).tasks,[]);
  const result={id:task.id,status:202,type:"application/json",data:'{"id":"original-job","state":"queued"}'};
  assert.equal((await f.agent(pcB.token,"/result",result)).status,404);
  assert.equal((await f.agent(pcA.token,"/result",result)).status,204);
  assert.equal((await pending).status,202);
  assert.equal((await f.agent(pcA.token,"/result",result)).status,404);
  const waiting=f.request("/mission-api/workspace/api/jobs",{cookie:a,device:pcA.id,body:{command:"names"}});
  const [late]=await f.poll(pcA.token);
  await f.request("/api/auth/sign-out",{cookie:a,body:{}});
  await f.agent(pcA.token,"/result",{...result,id:late.id});
  assert.equal((await waiting).status,403,"signed-out member receives no PC data");
  f.db().prepare("UPDATE personal_pc SET seen=0 WHERE id=?").run(pcB.id);
  assert.equal((await f.request("/mission-api/workspace/api/jobs",{cookie:b,device:pcB.id})).status,503);
  assert.equal((await (await f.member(b,"/")).json()).selected,pcB.id,"offline does not fall back to sample");
});

test("pair codes require a live Kakao session, local confirmation, expire and revoke old registration",async t=>{
  const f=await fixture(t);let a=await f.login("a");
  const first=await f.pair(a,accountA);
  const {code}=await (await f.member(a,"/pair-code",{})).json();
  assert.equal((await f.agent(null,"/pair",{code,account:accountA,name:"PC",confirmed:false})).status,400);
  f.db().prepare("UPDATE personal_pc_code SET expires=0").run();
  assert.equal((await f.agent(null,"/pair",{code,account:accountA,name:"PC",confirmed:true})).status,403);
  const {code:logout}=await (await f.member(a,"/pair-code",{})).json();
  await f.request("/api/auth/sign-out",{cookie:a,body:{}});
  assert.equal((await f.agent(null,"/pair",{code:logout,account:accountA,name:"PC",confirmed:true})).status,403);
  a=await f.login("a");const replacement=await f.pair(a,accountA);
  assert.notEqual(replacement.id,first.id);
  assert.equal((await f.agent(first.token,"/poll")).status,401);
  assert.equal((await f.agent(replacement.token,"/poll")).status,200);
});

test("worker uses pinned accounts and rejects a changed Windows account without executing",async()=>{
  const task={id:"task",method:"POST",path:"/api/jobs",body:{command:"read",room:"예시 방"},account:accountA};
  let calls=0;
  const execute=async t=>{calls++;assert.equal(t.body.user,accountA);return {status:202};};
  await checkedTask(task,{account:accountA},async()=>({engine:"node-native",activeAccount:accountA}),execute);
  assert.equal(calls,1);
  await assert.rejects(checkedTask(task,{account:accountA},async()=>({engine:"node-native",activeAccount:accountB}),execute),/계정이 변경/);
  assert.equal(calls,1);
  assert.throws(()=>pinPcRequest({...task,body:{command:"rooms",user:accountB}},accountA),/연결한/);
  assert.equal(pinPcRequest({method:"GET",path:"/api/protocol/session"},accountA).path,"/api/protocol/session?user="+accountA);
  for(const path of ["https://example.com","/api/../.env","/api/jobs/%2e%2e","/api/jobs?x=%0a"])assert.equal(pcPath("GET",path),false);
  const r=await executeLocal(task,async(url,init)=>{
    assert.equal(url,"http://127.0.0.1:3001/api/jobs");assert.equal(init.headers.Authorization,undefined);
    return Response.json({id:"local-job"},{status:202});
  });
  assert.equal(r.status,202);
});

test("email members cannot register a PC and prior local jobs are not exposed",async t=>{
  const f=await fixture(t);
  const signup=await f.request("/api/auth/sign-up/email",{body:{name:"이메일 회원",email:randomUUID()+"@example.com",password:randomUUID()}});
  assert.equal(signup.status,200);
  const cookie=signup.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ");
  assert.equal((await (await f.member(cookie,"/")).json()).canPair,false);
  assert.equal((await f.member(cookie,"/pair-code",{})).status,403);
  const execute=personalExecutor(async task=>({
    id:task.id,status:task.method==="POST"?202:200,type:"application/json",
    data:JSON.stringify(task.method==="POST"?{id:"owned-job"}:task.path==="/api/jobs"?[{id:"owned-job"},{id:"other-local-job"}]:{id:"owned-job",state:"done"}),
  }));
  assert.equal((await execute({method:"GET",path:"/api/jobs/other-local-job"})).status,404);
  await execute({method:"POST",path:"/api/jobs",body:{command:"rooms"}});
  assert.deepEqual(JSON.parse((await execute({method:"GET",path:"/api/jobs"})).data),[{id:"owned-job"}]);
  assert.equal((await execute({method:"GET",path:"/api/jobs/owned-job"})).status,200);
});
