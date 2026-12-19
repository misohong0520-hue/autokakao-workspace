import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {resolve,join} from "node:path";
const require=createRequire(resolve("mission/package.json"));
const {chromium}=require("playwright-core");
const express=require("express");
const dir=resolve(process.argv[2]);
const app=express();app.use(express.static(dir,{extensions:["html"]}));
const server=createServer(app);server.listen(0,"127.0.0.1");
await new Promise(r=>server.once("listening",r));
const base="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
 for(const mac of [true,false]){
  const context=await browser.newContext({viewport:{width:1280,height:850}});
  await context.addInitScript(p=>Object.defineProperty(navigator,"platform",{get:()=>p}),mac?"MacIntel":"Win32");
  await context.route("**/mission-api/me",r=>r.fulfill({status:401,contentType:"application/json",body:"{}"}));
  await context.route("**/api/auth/providers",r=>r.fulfill({json:{kakao:true,google:false}}));
  const page=await context.newPage(); const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/?mac=installed&pcSetup="+"x".repeat(32));
  if(mac){
   await page.getByRole("heading",{name:"현재 Windows 버전만 지원합니다"}).waitFor();
   assert.equal(await page.getByText("처음 한 번, 내 Mac 연결",{exact:true}).count(),0);
   assert.equal(await page.getByRole("link",{name:/다운로드/}).count(),0);
   for(const width of [1280,390]){
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
  }else{
   await page.getByRole("button",{name:"카카오 로그인",exact:true}).waitFor();
   assert.equal(await page.getByRole("heading",{name:"현재 Windows 버전만 지원합니다"}).count(),0);
  }
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log("PASS Mac blocked before login and stale setup, Windows Kakao login retained, mobile layout, no browser errors");
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
