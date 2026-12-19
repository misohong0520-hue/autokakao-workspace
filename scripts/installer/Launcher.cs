using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;
class Launcher : ApplicationContext {
  NotifyIcon tray; Process agent; System.Windows.Forms.Timer timer; bool stopping; int failures; DateTime retry=DateTime.MinValue;
  readonly string root=AppDomain.CurrentDomain.BaseDirectory;
  readonly string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Autokakao","data");
  string server,project,node,state;bool custom;
  static EventWaitHandle reconnect;
  [STAThread] static void Main(string[] args){
    if(args.Length>0){
      Uri uri;if(args.Length!=1||!Uri.TryCreate(args[0],UriKind.Absolute,out uri)||uri.Scheme!="autokakao"||uri.Host!="start"||!String.IsNullOrEmpty(uri.Query)||!String.IsNullOrEmpty(uri.Fragment))return;
    }
    AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
    AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
    bool created;using(var mutex=new Mutex(true,"Local\\AutokakaoPersonalPC",out created)){
      if(!created){try{EventWaitHandle.OpenExisting("Local\\AutokakaoPersonalPCReconnect").Set();}catch{}return;}
      reconnect=new EventWaitHandle(false,EventResetMode.AutoReset,"Local\\AutokakaoPersonalPCReconnect");
      Application.EnableVisualStyles();Application.Run(new Launcher());reconnect.Dispose();
    }
  }
  Launcher(){
    Directory.CreateDirectory(data);
    var configFile=Path.Combine(root,"launch-settings.json");custom=File.Exists(configFile);
    var settings=new JavaScriptSerializer().DeserializeObject(File.ReadAllText(custom?configFile:Path.Combine(root,"server.json"))).AsDictionary();
    server=(string)settings["server"];
    project=custom?(string)settings["project"]:root;
    node=custom?(string)settings["node"]:Path.Combine(root,"node.exe");
    state=custom?(string)settings["state"]:Path.Combine(data,"personal-pc.json");
    var menu=new ContextMenuStrip();menu.Items.Add("워크스페이스 열기",null,(s,e)=>Open());menu.Items.Add("이 PC 다시 연결",null,(s,e)=>Start(true));
    menu.Items.Add("연결 상태 확인",null,(s,e)=>{var log=Path.Combine(data,"connection.log");MessageBox.Show(File.Exists(log)?LastLine(log):"PC 연결을 시작하고 있습니다.","카카오톡 PC 연결");});
    menu.Items.Add("이번 Windows 로그인 동안 종료",null,(s,e)=>ExitThread());
    tray=new NotifyIcon{Icon=SystemIcons.Application,Text="카카오톡 PC 자동 연결",Visible=true,ContextMenuStrip=menu};tray.DoubleClick+=(s,e)=>Open();
    Start(false);timer=new System.Windows.Forms.Timer{Interval=2000};timer.Tick+=(s,e)=>{
      if(agent!=null&&agent.HasExited&&agent.ExitCode==73){ExitThread();return;}
      if(reconnect.WaitOne(0)){if(agent==null||agent.HasExited)Start(false);}
      if(!stopping&&(agent==null||agent.HasExited)&&DateTime.Now>=retry){
        if(failures==1){tray.BalloonTipTitle="PC 연결 확인";tray.BalloonTipText="Windows 카카오톡 로그인 상태를 확인하세요. 알림 영역 메뉴의 연결 상태 확인에서 자세히 볼 수 있습니다.";tray.ShowBalloonTip(6000);}
        Start(false);
      }
    };timer.Start();
  }
  string LastLine(string file){try{var lines=File.ReadAllLines(file);return lines.Length==0?"연결 대기 중":lines[lines.Length-1];}catch{return "연결 상태를 읽지 못했습니다.";}}
  void Open(){Process.Start(new ProcessStartInfo(server){UseShellExecute=true});}
  void Start(bool setup){
    Stop();
    var args="\""+Path.Combine(project,"scripts","pc-agent.mjs")+"\" --state \""+state+"\" --server "+server+" --session-managed"+(setup?" --setup":"");
    var p=new Process{StartInfo=new ProcessStartInfo(node,args){WorkingDirectory=project,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true}};
    if(!custom)p.StartInfo.EnvironmentVariables["TTJ_KAKAO_STATE_DIR"]=Path.Combine(data,"engine");
    p.EnableRaisingEvents=true;
    p.OutputDataReceived+=(s,e)=>{if(!String.IsNullOrEmpty(e.Data))Log(e.Data);};
    p.ErrorDataReceived+=(s,e)=>{if(!String.IsNullOrEmpty(e.Data))Log(e.Data);};
    p.Exited+=(s,e)=>{failures++;retry=DateTime.Now.AddSeconds(Math.Min(60,5*failures));};
    try{p.Start();agent=p;p.BeginOutputReadLine();p.BeginErrorReadLine();retry=DateTime.Now.AddSeconds(10);}catch(Exception e){Log(e.Message);retry=DateTime.Now.AddSeconds(30);}
  }
  readonly object logLock=new object();
  void Log(string text){lock(logLock){try{var log=Path.Combine(data,"connection.log");if(File.Exists(log)&&new FileInfo(log).Length>1024*1024)File.WriteAllText(log,"");File.AppendAllText(log,DateTime.Now.ToString("s")+" "+text+Environment.NewLine);}catch{}}}
  void Stop(){if(agent!=null){try{if(!agent.HasExited){
    // Stop the owned process tree, including the local backend. No other Node process is touched.
    using(var kill=Process.Start(new ProcessStartInfo("taskkill.exe","/PID "+agent.Id+" /T /F"){UseShellExecute=false,CreateNoWindow=true})){kill.WaitForExit(10000);}
  }}catch{}agent.Dispose();agent=null;}}
  protected override void ExitThreadCore(){stopping=true;if(timer!=null)timer.Stop();Stop();tray.Visible=false;tray.Dispose();base.ExitThreadCore();}
}
static class JsonObject {public static System.Collections.Generic.Dictionary<string,object> AsDictionary(this object value){return (System.Collections.Generic.Dictionary<string,object>)value;}}
