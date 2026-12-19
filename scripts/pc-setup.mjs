import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
export function browserCommand(url,platform=process.platform){
  const u=new URL(url);if(u.protocol!=='https:')throw Error('HTTPS 주소가 필요합니다.');
  if(platform==='darwin')return ['/usr/bin/open',[u.href]];
  if(platform==='win32')return ['rundll32.exe',['url.dll,FileProtocolHandler',u.href]];
  throw Error('지원하지 않는 운영체제입니다.');
}
export function openBrowser(url){
  const u=new URL(url);if(u.protocol!=='https:')throw Error('HTTPS 주소가 필요합니다.');
  // No shell interpolation; the URL contains only the configured HTTPS origin and opaque ID.
  const [command,args]=browserCommand(u.href);
  const child=spawn(command,args,{windowsHide:true,stdio:'ignore'});
  child.on('error',()=>console.error('브라우저를 열지 못했습니다. PC 연결 프로그램에서 다시 연결하세요.'));child.unref();
}
export async function browserSetup({server,name,account,platform,request,open=openBrowser,wait=delay,signal}){
  const secret=randomBytes(24).toString('base64url');
  const started=await request({server},'setup/start',{secret,name,account,...(platform?{platform}:{})});
  open(server+'/?pcSetup='+encodeURIComponent(started.id));
  const deadline=Date.parse(started.expiresAt);
  while(Date.now()<deadline&&!signal?.aborted){
    const result=await request({server},'setup/poll',{id:started.id,secret});
    if(!result.pending)return {server,...result};
    await wait(1500,undefined,{signal});
  }
  throw Error('PC 연결 시간이 만료됐습니다. PC 연결 프로그램에서 다시 연결하세요.');
}
