using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// Public Windows build. Only a chat opened by the local user can be selected.
// No command accepts paths, process IDs or handles from the web client.
public static class Bridge {
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  static string S(Dictionary<string,object> r, string key) {
    return r.ContainsKey(key) ? Convert.ToString(r[key]) : "";
  }

  static List<object> Windows() {
    int session = Process.GetCurrentProcess().SessionId;
    var ids = new HashSet<int>();
    foreach (Process p in Process.GetProcessesByName("KakaoTalk")) {
      using (p) { try { if (p.SessionId == session) ids.Add(p.Id); } catch {} }
    }
    var found = new List<object>();
    if (ids.Count == 0) return found;
    var wins = AutomationElement.RootElement.FindAll(TreeScope.Children,
      new PropertyCondition(AutomationElement.ClassNameProperty, "EVA_Window_Dblclk"));
    foreach (AutomationElement w in wins) {
      try {
        var h = new IntPtr(w.Current.NativeWindowHandle);
        string title = w.Current.Name;
        if (!ids.Contains(w.Current.ProcessId) || h == IntPtr.Zero ||
            !TtjKakaoNative.IsWindowVisible(h) || String.IsNullOrWhiteSpace(title) ||
            title == "카카오톡" || title == "KakaoTalk" ||
            TtjKakaoBg.FindChildByClass(h,"RICHEDIT50W") == IntPtr.Zero) continue;
        found.Add(new Dictionary<string,object> {
          {"title",title}, {"class",w.Current.ClassName}, {"hwnd",h.ToInt64()}, {"pid",w.Current.ProcessId}
        });
      } catch (ElementNotAvailableException) {}
    }
    return found;
  }

  static IntPtr CheckedWindow(Dictionary<string,object> r) {
    var hits = Windows().Cast<Dictionary<string,object>>()
      .Where(w => (string)w["title"] == S(r,"title")).ToList();
    if (hits.Count != 1 || S(hits[0],"hwnd") != S(r,"hwnd") || S(hits[0],"pid") != S(r,"pid"))
      throw new Exception("채팅창이 바뀌었습니다. Windows에서 다시 선택하세요.");
    var h = new IntPtr(Convert.ToInt64(r["hwnd"]));
    if (TtjKakaoNative.IsIconic(h)) throw new Exception("최소화한 채팅창을 다시 열어 주세요.");
    return h;
  }

  static object Run(Dictionary<string,object> r) {
    string op = S(r,"op");
    if (op == "check") return new {ready=true};
    if (op == "windows") return new {windows=Windows()};
    if (op != "peek" && op != "stage") throw new Exception("지원하지 않는 창 작업입니다.");
    IntPtr h = CheckedWindow(r);
    if (op == "peek") {
      var el = AutomationElement.FromHandle(h);
      var lines = new List<string>();
      var children = el.FindAll(TreeScope.Descendants,
        new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text));
      foreach (AutomationElement t in children) {
        try {
          if (t.Current.IsOffscreen || t.Current.IsPassword) continue;
          string line = t.Current.Name;
          if (!String.IsNullOrWhiteSpace(line)) lines.Add(line.Substring(0, Math.Min(line.Length, 500)));
          if (lines.Count >= 30) break;
        } catch (ElementNotAvailableException) {}
      }
      return new {lines=lines};
    }
    string text = S(r,"text");
    if (String.IsNullOrWhiteSpace(text) || text.Length > 2000 || text.Contains("\0"))
      throw new Exception("초안은 1~2,000자까지 입력할 수 있습니다.");
    var edit = TtjKakaoBg.FindChildByClass(h,"RICHEDIT50W");
    if (edit == IntPtr.Zero || TtjKakaoBg.GetText(edit).Length > 0)
      throw new Exception("입력창이 없거나 기존 초안이 있습니다. 채팅창을 확인해 주세요.");
    TtjKakaoBg.SetInput(edit,text);
    Thread.Sleep(120);
    if (TtjKakaoBg.GetText(edit).Replace("\r","").TrimEnd('\n') != text.Replace("\r","").TrimEnd('\n'))
      throw new Exception("입력 결과를 PC에서 확인하세요. 자동으로 전송하지 않았습니다.");
    return new {ok=true, staged=true, sent=false};
  }

  [STAThread] public static int Main() {
    Console.InputEncoding=new UTF8Encoding(false);
    Console.OutputEncoding=new UTF8Encoding(false);
    try {
      var request=Json.Deserialize<Dictionary<string,object>>(Console.In.ReadToEnd());
      Console.Write(Json.Serialize(new {ok=true,data=Run(request)}));
      return 0;
    } catch (Exception e) {
      Console.Write(Json.Serialize(new {ok=false,error=e.Message}));
      return 1;
    }
  }
}
