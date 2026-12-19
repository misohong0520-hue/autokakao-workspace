import {readFileSync,writeFileSync,mkdirSync,copyFileSync,existsSync,readdirSync,statSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
function cpSync(source,target,options={}){
  if(options.filter&&!options.filter(source))return;
  if(statSync(source).isDirectory()){
    mkdirSync(target,{recursive:true});
    for(const name of readdirSync(source))cpSync(join(source,name),join(target,name),options);
  }else{mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);}
}
if(process.platform!=='win32'||process.arch!=='x64'||Number(process.versions.node.split('.')[0])<22)throw Error('Build on Windows x64 with Node 22.16 or later.');
const server=process.env.PC_INSTALLER_SERVER??'https://autokakao.hongsik.blog';
if(new URL(server).origin!==server||new URL(server).protocol!=='https:')throw Error('HTTPS origin required.');
const out=join(root,'output/pc-installer'),work=join(out,'build-'+Date.now()),payload=join(work,'payload');
mkdirSync(payload,{recursive:true});
const copy=(from,to)=>cpSync(from,to,{recursive:true,filter:p=>!/(^|[\/])(?:\.env(?:\..*)?|\.data|\.cache|\.ttj-kakao|node_modules|browser-profile|settings|bin|test|tests)(?:[\/]|$)|\.(?:pem|dpapi|edb|sqlite|db|log|tsbuildinfo)$/i.test(p.slice(root.length+1))});
for(const p of ['backend/src','backend/native','backend/vendor','scripts/protocol','scripts/briefing','generated/prisma','shared'])copy(join(root,p),join(payload,p));
for(const p of ['scripts/pc-agent.mjs','scripts/pc-setup.mjs','brandconnect/worker.cjs','brandconnect/lib'])copy(join(root,p),join(payload,p));
writeFileSync(join(payload,'package.json'),JSON.stringify({private:true,type:'module'}));
writeFileSync(join(payload,'server.json'),JSON.stringify({server}));
cpSync(process.execPath,join(payload,'node.exe'));
const nodeLicense=join(dirname(process.execPath),'LICENSE');
if(!existsSync(nodeLicense))throw Error('Node.js redistribution LICENSE is required.');
cpSync(nodeLicense,join(payload,'NODE-LICENSE.txt'));
// Copy the installed dependency graph, preserving nested resolution and package licenses.
const seen=new Set();
function packageDir(name,base){
  const require=createRequire(join(base,'package.json'));let entry;
  try{entry=require.resolve(name+'/package.json');}catch{entry=require.resolve(name);}
  let dir=dirname(entry);
  while(true){
    const file=join(dir,'package.json');
    if(existsSync(file)&&JSON.parse(readFileSync(file,'utf8')).name===name)break;
    const parent=dirname(dir);if(parent===dir)throw Error('Cannot locate '+name);dir=parent;
  }
  return dir;
}
function dependency(name,base,targetModules,ancestors=[]){
  let source;try{source=packageDir(name,base);}catch(e){throw Error('Missing dependency '+name+': '+e.message);}
  if(ancestors.includes(source))return;
  const rootTarget=join(payload,'node_modules',...name.split('/'));
  const target=!sources.has(rootTarget)||sources.get(rootTarget)===source?rootTarget:join(targetModules,...name.split('/'));
  const key=source+'|'+target;if(seen.has(key))return;seen.add(key);
  if(sources.has(target)){if(sources.get(target)!==source)throw Error('Dependency collision '+name);return;}
  sources.set(target,source);cpSync(source,target,{recursive:true,filter:p=>!p.slice(source.length+1).split(/[\/]/).includes('node_modules')});
  const pkg=JSON.parse(readFileSync(join(source,'package.json'),'utf8'));
  for(const dep of Object.keys(pkg.dependencies??{}))dependency(dep,source,join(target,'node_modules'),[...ancestors,source]);
  for(const dep of Object.keys(pkg.optionalDependencies??{})){
    let d;try{d=packageDir(dep,source);}catch{continue;}
    const meta=JSON.parse(readFileSync(join(d,'package.json'),'utf8'));
    if(meta.os&&!meta.os.includes('win32')||meta.cpu&&!meta.cpu.includes('x64'))continue;
    dependency(dep,source,join(target,'node_modules'),[...ancestors,source]);
  }
}
const sources=new Map();
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8')),backend=JSON.parse(readFileSync(join(root,'backend/package.json'),'utf8'));
for(const name of new Set([...Object.keys(pkg.dependencies),...Object.keys(backend.dependencies),'tsx','axios']))dependency(name,root,join(payload,'node_modules'));
const csc=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
function compile(source,target,extra=[]){execFileSync(csc,['/nologo','/target:winexe','/platform:x64','/optimize+','/out:'+target,'/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/win32manifest:'+join(root,'scripts/installer/app.manifest'),...extra,join(root,'scripts/installer',source)],{stdio:'inherit'});}
compile('Launcher.cs',join(payload,'AutokakaoPC.exe'));
const archive=join(work,'payload.zip');
// ZipFile supports long nested package paths better than Compress-Archive.
const q=s=>"'"+s.replaceAll("'","''")+"'";
execFileSync('powershell.exe',['-NoProfile','-Command',"Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory("+q(payload)+','+q(archive)+",[System.IO.Compression.CompressionLevel]::Optimal,$false)"],{stdio:'inherit'});
const exe=join(out,'AutokakaoSetup.exe');
compile('Installer.cs',exe,['/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/resource:'+archive+',payload.zip']);
const sha256=createHash('sha256').update(readFileSync(exe)).digest('hex');
writeFileSync(join(out,'manifest.json'),JSON.stringify({file:basename(exe),sha256,bytes:statSync(exe).size,node:process.version,server,builtAt:new Date().toISOString()},null,2));
// The API serves this artifact without needing a new frontend build.
mkdirSync(join(root,'mission/downloads'),{recursive:true});cpSync(exe,join(root,'mission/downloads/AutokakaoSetup.exe'));
console.log(JSON.stringify({exe,sha256,bytes:statSync(exe).size,payload},null,2));
