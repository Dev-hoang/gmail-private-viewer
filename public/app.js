const $ = id => document.getElementById(id);
let messages = [];
async function api(url, options={}) {
  const r = await fetch(url, {credentials:"same-origin", ...options, headers:{"Content-Type":"application/json", ...(options.headers||{})}});
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || "Có lỗi xảy ra.");
  return data;
}
function showLogin(){ $("loginView").hidden=false; $("mailView").hidden=true; }
function showMail(){ $("loginView").hidden=true; $("mailView").hidden=false; }
$("loginForm").addEventListener("submit", async e=>{
  e.preventDefault(); $("loginError").textContent="";
  const f=new FormData(e.target);
  try { await api("/api/login",{method:"POST",body:JSON.stringify({username:f.get("username"),password:f.get("password")})}); showMail(); await load(); }
  catch(err){ $("loginError").textContent=err.message; }
});
$("logout").onclick=async()=>{await api("/api/logout",{method:"POST"});showLogin();};
$("refresh").onclick=async()=>{ $("refresh").disabled=true; try{await api("/api/sync",{method:"POST",body:"{}"});await load();}catch(e){alert(e.message)}finally{$("refresh").disabled=false;} };
$("search").oninput=render;
$("back").onclick=()=>{$("reader").hidden=true;$("inbox").hidden=false;};
async function load(){
  const status=await api("/api/status");
  $("status").textContent=status.linked ? `Đã liên kết • ${status.count} email • Đồng bộ: ${status.lastSync ? new Date(status.lastSync).toLocaleString("vi-VN"):"chưa có"}` : "Chưa liên kết Gmail";
  $("connectBox").hidden=status.linked;
  const data=await api("/api/messages"); messages=data.messages; render();
}
function render(){
  const q=$("search").value.toLowerCase();
  const list=messages.filter(m=>[m.from,m.subject,m.snippet,m.text].join(" ").toLowerCase().includes(q));
  $("messageList").innerHTML="";
  $("empty").hidden=list.length>0;
  for(const m of list){
    const item=document.createElement("article");item.className="mailitem";
    const from=document.createElement("small");from.textContent=m.from||"(Không rõ người gửi)";
    const subject=document.createElement("strong");subject.textContent=m.subject;
    const snippet=document.createElement("div");snippet.className="snippet";snippet.textContent=m.snippet||m.text||"";
    const date=document.createElement("small");date.textContent=m.date||"";
    item.append(from,subject,snippet,date);item.onclick=()=>openMessage(m.id);$("messageList").append(item);
  }
}
async function openMessage(id){
  const {message:m}=await api("/api/messages/"+encodeURIComponent(id));
  $("inbox").hidden=true;$("reader").hidden=false;
  $("subject").textContent=m.subject;$("from").textContent="Từ: "+m.from;
  $("date").textContent=m.date;$("bodyText").textContent=m.text||"";
  // Email HTML is rendered in a sandboxed iframe to isolate untrusted email markup.
  $("bodyHtml").innerHTML="";
  if(m.html){const frame=document.createElement("iframe");frame.setAttribute("sandbox","");frame.style.cssText="width:100%;min-height:300px;border:0;background:white;border-radius:8px";$("bodyHtml").append(frame);frame.srcdoc=m.html;}
}
(async()=>{try{const me=await api("/api/me");if(me.loggedIn){showMail();await load();}else showLogin();}catch{showLogin();}})();
if(location.search.includes("linked=1")) history.replaceState({}, "", "/");
