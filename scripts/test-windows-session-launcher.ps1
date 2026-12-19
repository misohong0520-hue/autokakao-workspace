$ErrorActionPreference='Stop'
$testDir=Join-Path ([IO.Path]::GetTempPath()) ('autokakao-session-test-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory((Join-Path $testDir 'scripts'))
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$src=(Resolve-Path -LiteralPath scripts/installer/Launcher.cs).Path
$manifest=(Resolve-Path -LiteralPath scripts/installer/app.manifest).Path
$exe=Join-Path $testDir 'AutokakaoPC.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ ("/out:"+$exe) /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll ("/win32manifest:"+$manifest) $src
if($LASTEXITCODE -ne 0){throw 'Compile failed'}
$config=@{project=$testDir;node=(Get-Command node).Source;state=(Join-Path $testDir 'not-a-real-account.json');server='https://autokakao.hongsik.blog'} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $testDir 'launch-settings.json'),$config)
$stub=@'
const fs=require("fs"),path=require("path");
fs.appendFileSync(path.join(__dirname,"..","starts"),"started\n");
const timer=setInterval(()=>{if(fs.existsSync(path.join(__dirname,"..","stop"))){clearInterval(timer);process.exitCode=73;}},100);
'@
[IO.File]::WriteAllText((Join-Path $testDir 'scripts/pc-agent.mjs'),$stub.Replace('const fs=require("fs"),path=require("path");','import fs from "node:fs";import path from "node:path";import{fileURLToPath}from"node:url";const __dirname=path.dirname(fileURLToPath(import.meta.url));'))
$first=$null;$second=$null
try{
 $first=Start-Process -FilePath $exe -ArgumentList 'autokakao://start' -WindowStyle Hidden -PassThru
 $deadline=[DateTime]::UtcNow.AddSeconds(12)
 while(!(Test-Path -LiteralPath (Join-Path $testDir 'starts')) -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 100}
 if(!(Test-Path -LiteralPath (Join-Path $testDir 'starts'))){throw 'Worker did not start'}
 $second=Start-Process -FilePath $exe -ArgumentList 'autokakao://start' -WindowStyle Hidden -PassThru
 if(!$second.WaitForExit(5000)){throw 'Duplicate launcher stayed alive'}
 Start-Sleep -Seconds 3
 if(@(Get-Content -LiteralPath (Join-Path $testDir 'starts')).Count -ne 1){throw 'Duplicate worker started'}
 [IO.File]::WriteAllText((Join-Path $testDir 'stop'),'stop')
 if(!$first.WaitForExit(8000)){throw 'Launcher did not stop on session end'}
 Start-Sleep -Seconds 3
 if(@(Get-Content -LiteralPath (Join-Path $testDir 'starts')).Count -ne 1){throw 'Worker restarted after logout'}
 Write-Output 'PASS native Windows launcher starts once, ignores duplicate start and exits without restart after managed worker code 73'
}finally{
 foreach($owned in @($first,$second)){if($null -ne $owned -and !$owned.HasExited){Stop-Process -Id $owned.Id -Force}}
 $resolved=(Resolve-Path -LiteralPath $testDir).Path
 if(!$resolved.StartsWith(([IO.Path]::GetTempPath()).TrimEnd('\')+'\autokakao-session-test-')){throw 'Unexpected test folder'}
 Remove-Item -LiteralPath $resolved -Recurse -Force
}
