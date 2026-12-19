using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

// TypeScript와 Windows 전용 기능 사이의 JSON 경계다.
// native.ts가 요청 객체를 표준 입력으로 보내면 Main이 Run을 실행하고 JSON 결과를 돌려준다.
// state는 카카오톡 실행·로그인·창 상태, scan은 Scanner.cs의 키 탐색,
// peek와 send는 현재 사용자 세션에 열린 창의 화면 조회·입력 작업이다.
// DB 파일 읽기, 페이지 복호화, WAL 반영, SQL 조회는 store.ts에서 처리한다.
// scan 응답에는 키가 포함되므로 호출자는 이를 외부 로그로 남기지 않아야 한다.
public static class Bridge {
  static JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 128 };
  // JavaScriptSerializer가 역직렬화한 값은 object이므로 필드를 한 곳에서 변환한다.
  static string S(Dictionary<string,object> r, string key, string fallback = "") { return r.ContainsKey(key) && r[key] != null ? Convert.ToString(r[key]) : fallback; }
  static bool B(Dictionary<string,object> r, string key) { return r.ContainsKey(key) && Convert.ToBoolean(r[key]); }
  // 다른 Windows 로그인 세션의 KakaoTalk 프로세스는 작업 대상에서 제외한다.
  static Process[] Processes() { int session = Process.GetCurrentProcess().SessionId; return Process.GetProcessesByName("KakaoTalk").Where(p => { try { return p.SessionId == session; } catch { return false; } }).ToArray(); }
  static List<Dictionary<string,object>> Windows() {
    // UI Automation으로 현재 세션의 KakaoTalk 소유 창만 수집한다.
    // 제목과 핸들은 이후 peek/send 전에 CheckedWindow에서 다시 대조한다.
    var ids = new HashSet<int>(Processes().Select(p => p.Id));
    var found = new List<Dictionary<string,object>>();
    var wins = AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition);
    foreach (AutomationElement w in wins) { try {
      if (!ids.Contains(w.Current.ProcessId)) continue;
      found.Add(new Dictionary<string,object> { {"title",w.Current.Name}, {"class",w.Current.ClassName}, {"hwnd",(long)w.Current.NativeWindowHandle}, {"pid",w.Current.ProcessId} });
    } catch {} }
    return found;
  }
  static IntPtr CheckedWindow(Dictionary<string,object> r) {
    // 창을 선택한 뒤 교체되거나 닫혔을 때 낡은 핸들로 입력하지 않도록 재확인한다.
    long h = Convert.ToInt64(r["hwnd"]); string title = S(r,"title");
    if (!Windows().Any(w => Convert.ToInt64(w["hwnd"]) == h && (string)w["title"] == title)) throw new Exception("Target KakaoTalk window changed.");
    return new IntPtr(h);
  }
  static bool Foreground(IntPtr h) {
    // 전경 입력 모드에서만 창을 복원하고 키보드 초점을 대상으로 옮긴다.
    if (TtjKakaoNative.IsIconic(h)) TtjKakaoNative.ShowWindow(h,9);
    TtjKakaoNative.keybd_event(0x12,0,0,IntPtr.Zero); TtjKakaoNative.keybd_event(0x12,0,2,IntPtr.Zero);
    uint pid; uint target = TtjKakaoNative.GetWindowThreadProcessId(h,out pid), current = TtjKakaoNative.GetCurrentThreadId();
    TtjKakaoNative.AttachThreadInput(current,target,true);
    bool ok;
    try { TtjKakaoNative.BringWindowToTop(h); TtjKakaoNative.ShowWindow(h,5); ok = TtjKakaoNative.SetForegroundWindow(h); }
    finally { TtjKakaoNative.AttachThreadInput(current,target,false); }
    if (!ok) TtjKakaoNative.SwitchToThisWindow(h,true);
    Thread.Sleep(350); return TtjKakaoNative.GetForegroundWindow() == h;
  }
  static object Run(Dictionary<string,object> r) {
    string op=S(r,"op");
    if(op=="state") {
      // 실행 중인 프로세스와 로그인 화면의 UI 상태를 함께 보고한다.
      var wins=Windows(); var procs=Processes();
      bool logged=wins.Any(w=>TtjKakaoNative.HasChildTitled(new IntPtr(Convert.ToInt64(w["hwnd"])),"OnlineMainView"));
      string path=S(r,"appPath"); string version=File.Exists(path)?FileVersionInfo.GetVersionInfo(path).ProductVersion:null;
      return new { running=procs.Length>0, loggedIn=logged, pids=procs.Select(p=>p.Id).ToArray(), windows=wins, version=version, sessionId=Process.GetCurrentProcess().SessionId };
    }
    if(op=="scan") {
      // 외부에서 전달된 PID가 현재 사용자 세션의 KakaoTalk인지 검사한다.
      // ct와 두 IV 후보는 store.ts가 각 DB의 암호화된 첫 페이지에서 준비했다.
      // 결과 문자열의 키는 TypeScript의 로컬 키 캐시로 돌아간다.
      int pid=Convert.ToInt32(r["pid"]);
      if(!Processes().Any(p=>p.Id==pid)) throw new Exception("Scanner target must be KakaoTalk in this Windows session.");
      var hot=((IEnumerable)r["hot"]).Cast<object>().Select(x=>Convert.ToInt64(x)).ToArray();
      return new { result=TtjKakaoFastScan.Scan(pid,Convert.FromBase64String(S(r,"ct")),Convert.FromBase64String(S(r,"iv80")),Convert.FromBase64String(S(r,"iv48")),Convert.ToInt32(r["count"]),Convert.ToInt32(r["step"]),hot,Environment.ProcessorCount) };
    }
    var h=CheckedWindow(r);
    if(op=="peek") {
      // 화면에 노출된 접근성 텍스트만 반환한다. DB 대화 전체 조회와는 다르다.
      var el=AutomationElement.FromHandle(h); var texts=new List<string>();
      var children=el.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text));
      foreach(AutomationElement child in children) { try { string t=child.Current.Name; if(!string.IsNullOrWhiteSpace(t)) texts.Add(t); }catch{} }
      return new {room=S(r,"title"),lines=texts,note="Best-effort UIA text; most KakaoTalk message bubbles are not exposed."};
    }
    if(op!="send") throw new Exception("Unknown native operation.");
    // The web API and briefing watcher are separate Node processes. Serialize their
    // Windows input and clipboard operations in the current interactive session.
    using(var mutex=new Mutex(false,"Local\\TTJ-KakaoNodeInput")) {
      try { mutex.WaitOne(); } catch(AbandonedMutexException) {}
      try { return Send(r); } finally { mutex.ReleaseMutex(); }
    }
  }
  static object Send(Dictionary<string,object> r) {
    // 입력 직전에 선택된 창을 다시 확인한다. stage는 입력만 하고 Enter를 누르지 않는다.
    var h=CheckedWindow(r);
    string text=S(r,"text"); string image=S(r,"image"); bool stage=B(r,"stage"), foreground=B(r,"foreground"); bool closed=false;
    if(!foreground) {
      // 백그라운드 모드는 RICHEDIT50W 입력창을 직접 찾아 텍스트를 넣는다.
      // 넣은 문자열을 다시 읽어 대조한 후에만 실제 전송 키를 보낸다.
      if(image.Length>0) throw new Exception("Background image send is not supported.");
      var edit=TtjKakaoBg.FindChildByClass(h,"RICHEDIT50W");
      if(edit==IntPtr.Zero) throw new Exception("RICHEDIT50W input control not found. Open the room as a separate window.");
      TtjKakaoBg.SetInput(edit,text); Thread.Sleep(120);
      if(TtjKakaoBg.GetText(edit).Replace("\r","").TrimEnd('\n')!=text.Replace("\r","").TrimEnd('\n')) throw new Exception("Input verification failed; no message was sent.");
      if(!stage) {
        TtjKakaoBg.PostMessage(edit,TtjKakaoBg.WM_KEYDOWN,(IntPtr)13,(IntPtr)0x001C0001);
        TtjKakaoBg.PostMessage(edit,TtjKakaoBg.WM_KEYUP,(IntPtr)13,new IntPtr(0xC01C0001L)); Thread.Sleep(350);
      }
    } else {
      // 전경 모드는 UI 입력창을 클릭한 뒤 클립보드와 키 입력을 사용한다.
      // 이미지 첨부도 이 경로에서만 처리한다.
      if(!Foreground(h)) throw new Exception("Cannot focus the target KakaoTalk window.");
      var el=AutomationElement.FromHandle(h); var rect=el.Current.BoundingRectangle;
      TtjKakaoNative.SetCursorPos((int)(rect.X+rect.Width/2),(int)(rect.Y+rect.Height-55)); Thread.Sleep(120);
      TtjKakaoNative.mouse_event(2,0,0,0,IntPtr.Zero); TtjKakaoNative.mouse_event(4,0,0,0,IntPtr.Zero); Thread.Sleep(160);
      SendKeys.SendWait("^a"); Thread.Sleep(80); SendKeys.SendWait("{DEL}"); Thread.Sleep(80);
      string[] lines=text.Split('\n');
      for(int i=0;i<lines.Length;i++) {
        if(lines[i].Length>0){Clipboard.SetText(lines[i]);Thread.Sleep(130);SendKeys.SendWait("^v");Thread.Sleep(140);}
        if(i<lines.Length-1){TtjKakaoNative.keybd_event(0x10,0,0,IntPtr.Zero);TtjKakaoNative.keybd_event(13,0,0,IntPtr.Zero);TtjKakaoNative.keybd_event(13,0,2,IntPtr.Zero);TtjKakaoNative.keybd_event(0x10,0,2,IntPtr.Zero);Thread.Sleep(120);}
      }
      if(image.Length>0){using(var img=System.Drawing.Image.FromFile(image)){Clipboard.SetImage(img);Thread.Sleep(150);SendKeys.SendWait("^v");Thread.Sleep(500);}}
      if(!stage){SendKeys.SendWait("{ENTER}");Thread.Sleep(350);if(!B(r,"keep")){if(Foreground(h)){SendKeys.SendWait("{ESC}");closed=true;}}}
    }
    return stage?(object)new {ok=true,staged=true,room=S(r,"title")} : new {ok=true,sent=true,room=S(r,"title"),closed=closed};
  }
  [STAThread] public static int Main() {
    // 매 요청을 독립 프로세스로 처리한다. 성공과 실패 모두 JSON으로 반환한다.
    Console.InputEncoding=new UTF8Encoding(false); Console.OutputEncoding=new UTF8Encoding(false);
    try {var request=json.Deserialize<Dictionary<string,object>>(Console.In.ReadToEnd()); Console.Write(json.Serialize(new {ok=true,data=Run(request)}));return 0;}
    catch(Exception e){Console.Write(json.Serialize(new {ok=false,error=e.Message}));return 1;}
  }
}
