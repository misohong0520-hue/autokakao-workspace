import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {randomUUID} from "node:crypto";
const require=createRequire(resolve("mission/package.json"));
const {chromium}=require("playwright-core"),express=require("express");
const app=express();app.use(express.static(resolve(process.argv[2]),{extensions:["html"]}));
const server=createServer(app);server.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));
const base="http://127.0.0.1:"+server.address().port,browser=await chromium.launch({channel:"chrome",headless:true});
let online=false,requests=0;const jobs=new Map();
try{
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addInitScript(()=>Object.defineProperty(navigator,"platform",{get:()=>"Win32"}));
 await context.route("**/mission-api/**",async route=>{
  const req=route.request(),u=new URL(req.url()),path=u.pathname;
  if(path==="/mission-api/me")return route.fulfill({json:{id:"fixture-user",name:"시험 사용자",credits:3,aiReady:false,payReady:false}});
  if(path==="/mission-api/pc/")return route.fulfill({json:{canPair:true,selected:"own-device",device:{id:"own-device",name:"등록 PC",online,platform:"win32",accountHint:"fixture"}}});
  if(path.includes("/workspace/")){
   requests++;
   if(!online)return route.fulfill({status:503,json:{error:"offline fixture"}});
   if(req.method()==="POST"){
    const command=req.postDataJSON().command,id=randomUUID();
    const result=command==="ping"?{engine:"node-native",running:true,loggedIn:true,source:"decrypted-store"}:{source:"decrypted-store",count:0,rooms:[]};
    jobs.set(id,{id,command,state:"done",result});
    return route.fulfill({status:202,json:{id,state:"queued"}});
   }
   const id=path.split("/").pop();return route.fulfill({json:jobs.get(id)||[]});
  }
  return route.fulfill({json:{}});
 });
 const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base);
 const nav=page.getByRole("navigation",{name:"주요 메뉴"});
 await nav.waitFor();
 await page.getByText("PC 연결 프로그램이 꺼져 있습니다.",{exact:false}).waitFor();
 assert.ok(await nav.getByRole("button",{name:"DB 조회",exact:true}).isVisible());
 assert.equal(await page.getByRole("heading",{name:"내 PC 자동 연결",exact:true}).count(),0);
 assert.equal(await page.getByRole("link",{name:/설치 프로그램 다운로드/}).count(),0);
 assert.equal(await page.getByRole("link",{name:"이 PC에서 연결 프로그램 열기",exact:true}).count(),0);
 assert.equal(requests,0,"offline login must not issue work requests");
 online=true;await page.reload();await nav.waitFor();
 await page.getByText("카카오톡 로그인됨",{exact:true}).waitFor();
 assert.equal(await page.getByText("PC 연결 프로그램이 꺼져 있습니다.",{exact:false}).count(),0);
 assert.equal(await page.getByRole("heading",{name:"내 PC 자동 연결",exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log("PASS registered Windows offline login opens full navigation without setup or requests; online login restores original device without installation");
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
