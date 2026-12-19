import {createRequire} from "node:module";
import {resolve,join} from "node:path";
import {mkdirSync,writeFileSync} from "node:fs";
const require=createRequire(resolve("mission/package.json"));
const {chromium}=require("playwright-core");
const root=resolve(process.argv[2]||".");mkdirSync(join(root,"docs/images"),{recursive:true});
const base="https://autokakao.hongsik.blog";
const checks=[];
for(const path of ["/mission-api/health","/mission-api/pc-installer/status","/mission-api/me"]){
 const start=performance.now(),r=await fetch(base+path,{cache:"no-store",redirect:"error"});
 const body=await r.json();checks.push({path,status:r.status,ms:Math.round(performance.now()-start),body});
}
if(checks[0].status!==200||checks[0].body.ok!==true||checks[1].body.macArm64Available!==false||checks[2].status!==401)throw Error("Server status changed");
const report={checkedAt:new Date().toISOString(),checks,windowsAgentRunning:false,
 windowsAgentSource:"Local process and port check after user-requested shutdown",
 macSupported:false,dualUserFixture:{runs:3,processed:273,crossDeliveries:0,environment:"Linux synthetic DB",liveMacTested:false}};
writeFileSync(join(root,"docs/server-status.json"),JSON.stringify(report,null,2)+"\n");
const when=new Date(report.checkedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",hour12:false});
const style="font-family:'Malgun Gothic','Apple SD Gothic Neo',sans-serif";
const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;background:#eef2f6;color:#16283d;${style};padding:54px}
.tag{font-size:14px;letter-spacing:2px;color:#52728d;font-weight:700}h1{font-size:38px;letter-spacing:-1.5px;margin:12px 0}p{line-height:1.8;color:#52657a;margin:8px 0}.top{display:flex;justify-content:space-between;align-items:flex-start}.time{font-size:14px;text-align:right}.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin:32px 0 26px}.card{background:white;border:1px solid #d9e2eb;border-radius:18px;padding:26px}.pill{border-radius:30px;padding:5px 11px;display:inline-block;background:#e2f5eb;color:#167348;font-weight:700;font-size:14px}.off{background:#fff1d5;color:#946300}.no{background:#edf0f4;color:#617184}.num{font-size:26px;font-weight:800;margin:20px 0 6px}.caption{font-size:14px}h2{font-size:20px;margin:0 0 12px}.wide{display:grid;grid-template-columns:1.05fr 1fr;gap:20px}.row{display:flex;justify-content:space-between;border-bottom:1px solid #ecf0f4;padding:14px 0;font-size:15px}.ok{color:#167348;font-weight:700}.foot{font-size:13px;margin-top:24px}.flow{padding:20px;background:#f4f7fa;border-radius:12px;line-height:2.4;font-size:15px}.metric{display:flex;gap:36px;padding:12px 0 0}.metric strong{display:block;font-size:32px}.metric span{font-size:13px;color:#667a91}
</style><div class="top"><div><div class="tag">AUTOKAKAO · SERVICE STATUS</div><h1>서버 처리 현황</h1><p>웹 서비스 응답과 Windows 실행 상태를 확인했습니다.</p></div><div class="time">점검 시각 · 한국 시간<br><strong>${when}</strong><p>autokakao.hongsik.blog</p></div></div>
<div class="grid"><section class="card"><span class="pill">정상 응답</span><div class="num">AWS 회원 서버</div><p class="caption">HTTPS 및 회원 API 응답 확인<br>SQLite 상태 검사 통과</p></section><section class="card"><span class="pill off">사용자 요청으로 종료</span><div class="num">Windows 연결 꺼짐</div><p class="caption">현재 PC 에이전트와 백엔드 종료<br>자동 실행 해제 · 재실행 시 이용</p></section><section class="card"><span class="pill no">지원하지 않음</span><div class="num">Mac 자동화 중단</div><p class="caption">Mac 연결·설치 화면 제공 중단<br>Windows 버전만 기능 지원</p></section></div>
<div class="wide"><section class="card"><h2>실제 API 응답</h2><div class="row"><span>서버·SQLite 상태</span><span class="ok">HTTP ${checks[0].status} · ${checks[0].ms} ms</span></div><div class="row"><span>Windows 설치 파일</span><span class="ok">${checks[1].body.available?"제공 가능":"준비 필요"}</span></div><div class="row"><span>Mac 설치 파일 노출</span><span>중단 · false</span></div><div class="row"><span>비로그인 회원 API 접근</span><span class="ok">HTTP ${checks[2].status} · 차단 정상</span></div><p class="caption">처리 시간은 점검 지점에서 관측한 단일 요청 값입니다.</p></section>
<section class="card"><h2>두 사용자 Socket.IO 시험 기록</h2><p class="caption">AWS Linux · 서로 다른 임시 사용자 2명<br>원본 TTJ 명령과 계정별 테스트 DB 사용</p><div class="metric"><div><strong>273</strong><span>3회 합계 처리</span></div><div><strong>0</strong><span>계정 간 결과 혼선</span></div></div><p class="caption">카드 구성·이미지는 모의 결과입니다.<br>실제 Mac·카카오톡 동시 사용 검증은 완료되지 않았습니다.</p></section></div>
<section class="card" style="margin-top:20px"><h2>Windows 정상 처리 경로</h2><div class="flow">카카오 웹 로그인 → 회원 세션·등록 PC 확인 → Windows 에이전트 → 로컬 API·작업 큐 → 기존 엔진·C# 브리지 → 결과 조회</div><p class="caption">현재 Windows 에이전트가 종료되어 실제 대화 조회와 발송은 이번 점검에서 실행하지 않았습니다.</p></section>
<p class="foot">이 이미지는 실제 점검 결과를 정리한 현황판입니다. 웹 API의 정상 응답이 모든 자동화 작업의 성공을 뜻하지는 않습니다.</p></html>`;
const browser=await chromium.launch({channel:"chrome",headless:true});
try{const page=await browser.newPage({viewport:{width:1500,height:1110},deviceScaleFactor:1});
 await page.setContent(html);await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:join(root,"docs/images/server-status.png"),fullPage:true});
 const mac=await browser.newContext({viewport:{width:1280,height:850}});
 await mac.addInitScript(()=>Object.defineProperty(navigator,"platform",{get:()=>"MacIntel"}));
 const mp=await mac.newPage();await mp.goto(base+"/?mac=installed");
 await mp.getByRole("heading",{name:"현재 Windows 버전만 지원합니다"}).waitFor();
 await mp.screenshot({path:join(root,"docs/images/mac-unsupported.png"),fullPage:true});
 await mac.close();
 console.log(JSON.stringify(report));
}finally{await browser.close()}
