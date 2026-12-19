import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {resolve} from "node:path";
import express from "express";
import {chromium} from "playwright-core";
import {createApp} from "../server.mjs";
import {runAgent,waitForWebSession} from "../../scripts/pc-agent.mjs";
const web=process.argv[2];if(!web)throw Error("Build directory required");
const actualFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const req=new Request(input,init),u=new URL(req.url);
 if(u.href==="https://kauth.kakao.com/oauth/token")return Response.json({access_token:"fixture",token_type:"bearer",expires_in:3600});
 if(u.href==="https://kapi.kakao.com/v2/user/me")return Response.json({id:101,kakao_account:{profile:{nickname:"세션 시험"}}});
 if(u.hostname==="127.0.0.1")return actualFetch(input,init);
 throw Error("External requests blocked");
};
let app;const site=express();site.use(express.static(resolve(web),{extensions:["html"]}));
const server=createServer((q,r)=>/^\/(?:api\/auth|mission-api)\//.test(q.url)?app(q,r):site(q,r));
server.listen(0,"127.0.0.1");await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;
app=await createApp({origin,workspace:true,socialProviders:{kakao:{clientId:"fixture",clientSecret:"fixture-only"}}});
const browser=await chromium.launch({channel:"chrome",headless:true});
const controller=new AbortController();let worker;
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:900}});
 await ctx.addInitScript(()=>{
  Object.defineProperty(navigator,"platform",{get:()=>"Win32"});
  const setter=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,"src").set;
  Object.defineProperty(HTMLIFrameElement.prototype,"src",{set(value){
   if(String(value).startsWith("autokakao:")){
    localStorage.setItem("test-wakes",String(Number(localStorage.getItem("test-wakes"))+1));return;
   }setter.call(this,value);
  }});
 });
 await ctx.route("https://kauth.kakao.com/**",route=>{
  const u=new URL(route.request().url());return route.fulfill({status:302,headers:{location:origin+"/api/auth/callback/kakao?"+new URLSearchParams({code:"fixture",state:u.searchParams.get("state")})}});
 });
 const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 const post=(path,body)=>ctx.request.post(origin+path,{headers:{origin},data:body});
 await page.goto(origin);
 await page.getByRole("button",{name:"카카오 로그인",exact:true}).click();
 await page.getByRole("button",{name:"로그아웃",exact:true}).first().waitFor();
 const codeResponse=await post("/mission-api/pc/pair-code",{});assert.equal(codeResponse.status(),200);
 const {code}=await codeResponse.json(),account="a".repeat(40);
 const paired=await post("/mission-api/pc-agent/pair",{code,name:"fixture PC",account,confirmed:true});assert.equal(paired.status(),201);
 const binding={server:origin,...await paired.json()};
 const jobs=new Map();let count=0;
 async function executeTask(task){
  const reply=(status,body)=>({id:task.id,status,type:"application/json",data:JSON.stringify(body)});
  if(task.method==="POST"){
   const command=task.body.command,id=String(++count);
   jobs.set(id,{id,command,state:"done",result:command==="ping"?{engine:"node-native",source:"decrypted-store",loggedIn:true}:{source:"decrypted-store",count:0,rooms:[]}});
   return reply(202,{id,state:"queued"});
  }return reply(200,jobs.get(task.path.split("/").pop())||[]);
 }
 async function startWorker(){
  assert.equal(await waitForWebSession(binding,{wait:()=>new Promise(r=>setTimeout(r,50)),attempts:300}),true);
  worker=runAgent(binding,{signal:controller.signal,sessionManaged:true,readStatus:async()=>({engine:"node-native",activeAccount:account}),executeTask});
 }
 await startWorker();
 await page.getByRole("navigation",{name:"주요 메뉴"}).waitFor();
 await page.getByText("카카오톡 로그인됨",{exact:true}).waitFor({timeout:20000});
 assert.equal(await page.evaluate(()=>localStorage.getItem("test-wakes")),"1");
 await page.getByRole("button",{name:"로그아웃",exact:true}).click();
 await page.getByRole("button",{name:"카카오 로그인",exact:true}).waitFor();
 await Promise.race([worker,new Promise((_,reject)=>setTimeout(()=>reject(Error("worker stayed alive after logout")),3500))]);
 const activeCount=()=>app.locals.db.prepare("SELECT COUNT(*) n FROM personal_pc_presence").get().n;
 assert.equal(activeCount(),0);
 await page.getByRole("button",{name:"카카오 로그인",exact:true}).click();
 await startWorker();
 await page.getByText("카카오톡 로그인됨",{exact:true}).waitFor({timeout:20000});
 assert.equal(await page.evaluate(()=>localStorage.getItem("test-wakes")),"2");
 assert.equal((await (await ctx.request.get(origin+"/mission-api/pc/")).json()).selected,binding.id);
 await page.getByRole("button",{name:"로그아웃",exact:true}).click();
 await page.getByRole("button",{name:"카카오 로그인",exact:true}).waitFor();
 await worker;
 assert.equal(activeCount(),0);
 assert.deepEqual(errors,[]);
 console.log("PASS actual OAuth fixture login wakes once; authenticated device resumes; logout stops real agent loop; second login resumes same binding and logout stops again");
}finally{
 controller.abort();await worker?.catch(()=>{});await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));app.locals.db.close();globalThis.fetch=actualFetch;
}
