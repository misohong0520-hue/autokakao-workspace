export function pcPath(method, path) {
  if (typeof path !== "string" || path.length > 1800 || /[\\#\r\n]/.test(path)) return false;
  const [p, search = ""] = path.split("?");
  if (path.split("?").length > 2) return false;
  const q = new URLSearchParams(search);
  if (q.size > 10 || [...q].some(([k,v]) => !/^[a-zA-Z]\w*$/.test(k) || v.length > 500 || /[\r\n]/.test(v))) return false;
  if (method === "GET") return /^\/api\/(?:health|jobs(?:\/[a-zA-Z0-9-]+)?|protocol\/(?:session|receipts\/[a-zA-Z0-9-]+)|briefings|cards\/\d+\.png|brandconnect\/(?:status|candidates|publications\/\d+\/card))$/.test(p);
  if (method === "POST") return /^\/api\/(?:jobs|protocol\/login|brandconnect\/(?:session-check|register|collect|preview|verify|publish|publications\/\d+\/(?:reconcile|resolve)))$/.test(p);
  return method === "PATCH" && p === "/api/brandconnect/config";
}
// Pin all account-aware commands to the account confirmed once on this PC.
export function pinPcRequest(task, account) {
  if (!/^[a-f0-9]{8,128}$/i.test(account??"") || !pcPath(task.method,task.path)) throw Error("연결된 PC 계정을 확인하세요.");
  const u=new URL(task.path,"https://pc.invalid");
  let body=task.body;
  if (u.pathname==="/api/jobs" && task.method==="POST" || u.pathname==="/api/protocol/login") {
    if(!body || typeof body!=="object" || Array.isArray(body) || body.user && body.user!==account)
      throw Error("연결한 카카오톡 계정만 사용할 수 있습니다.");
    body={...body,user:account};
  }
  if(u.pathname.startsWith("/api/protocol/") && task.method==="GET") {
    if(u.searchParams.has("user") && u.searchParams.get("user")!==account) throw Error("연결한 카카오톡 계정만 사용할 수 있습니다.");
    u.searchParams.set("user",account);
  }
  return {...task,path:u.pathname+u.search,body};
}
