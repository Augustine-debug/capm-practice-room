/* CAPM Practice Room · optional sign-in and progress sync (docs/sync-design.md).
   The browser copy (cpr.history, cpr.wrong, cpr.cards) is the one the app uses. This file keeps a second
   copy in the candidate's Supabase account in step with it. Without sign-in, nothing here runs.
   Part 1 is the merge rules: no network, no page, tested by tests/sync.test.js. Part 2 talks to Supabase. */

/* ---------- 1. merge rules ----------
   meta (cpr.sync) = {user, email, del:[attempt times deleted here, not sent yet],
                      q:{"m12":["wrong",ms], "c30":["know",ms]}  changes to mistakes (m) and cards (c), not sent yet} */
const SyncCore={
  KEEP:30,         // attempts kept, as in submit()
  MAX_SIZE:40000,  // characters; a larger attempt stays in this browser (the database refuses it)
  newMeta:(user,email)=>({user,email:email||"",del:[],q:{}}),

  /* The app is about to replace the value of a synced key: note what changed */
  track(meta,key,old,next,now){
    if(key==="history"){
      if(next.length>=this.KEEP)return;   // a full list only drops its oldest attempt; that is not a deletion
      const left=new Set(next.map(h=>h.t));
      old.forEach(h=>{if(!left.has(h.t)&&!meta.del.includes(h.t))meta.del.push(h.t)});
    }else if(key==="wrong"){
      const a=new Set(old),b=new Set(next);
      b.forEach(id=>{if(!a.has(id))meta.q["m"+id]=["wrong",now]});
      a.forEach(id=>{if(!b.has(id))meta.q["m"+id]=["right",now]});
    }else if(key==="cards"){
      new Set([...Object.keys(old),...Object.keys(next)]).forEach(id=>{
        if(old[id]!==next[id])meta.q["c"+id]=[next[id]||"none",now]});
    }
  },

  /* First sign-in in a browser that already has progress. A mistake takes the time of the latest attempt with
     that question; what has no time counts as oldest, so it fills gaps and never overwrites the account. */
  seed(meta,local){
    const seen={};
    local.history.forEach(h=>(h.ids||[]).forEach(id=>{seen[id]=Math.max(seen[id]||1,h.t)}));
    const wrong=new Set(local.wrong);
    Object.keys(seen).forEach(id=>{if(!wrong.has(+id))meta.q["m"+id]=["right",seen[id]]});
    wrong.forEach(id=>{meta.q["m"+id]=["wrong",seen[id]||1]});
    Object.keys(local.cards).forEach(id=>{meta.q["c"+id]=[local.cards[id],1]});
    return meta;
  },

  /* Attempts the account has and this browser does not. list = [{t,deleted}] */
  missing(history,meta,list){
    const here=new Set(history.map(h=>h.t));
    return list.filter(r=>!r.deleted&&!here.has(r.t)&&!meta.del.includes(r.t)).map(r=>r.t);
  },
  mergeHistory(history,meta,list,fetched){
    const gone=new Set([...meta.del,...list.filter(r=>r.deleted).map(r=>r.t)]),all=new Map();
    [...fetched,...history].forEach(h=>{if(!gone.has(h.t))all.set(h.t,h)});
    return [...all.values()].sort((a,b)=>b.t-a.t).slice(0,this.KEEP);
  },
  toUpload(history,list){
    const there=new Set(list.map(r=>r.t));
    return history.filter(h=>!there.has(h.t)&&JSON.stringify(h).length<=this.MAX_SIZE);
  },

  /* rows = [{kind,question_id,value,changed_at}]. The later change wins; a change here that lost is dropped from meta. */
  mergeState(local,meta,rows){
    const wrong=new Set(local.wrong),cards={...local.cards};
    rows.forEach(r=>{
      const key=(r.kind==="mistake"?"m":"c")+r.question_id,mine=meta.q[key];
      if(mine&&mine[1]>Date.parse(r.changed_at))return;
      delete meta.q[key];
      if(r.kind==="mistake")r.value==="wrong"?wrong.add(r.question_id):wrong.delete(r.question_id);
      else if(r.value==="none")delete cards[r.question_id];
      else cards[r.question_id]=r.value;
    });
    return {wrong:[...wrong].sort((a,b)=>a-b),cards};
  },
  stateRows:q=>Object.keys(q).map(k=>({kind:k[0]==="m"?"mistake":"card",question_id:+k.slice(1),value:q[k][0],changed_at:new Date(q[k][1]).toISOString()})),
  waiting:(meta,upload=0)=>meta.del.length+Object.keys(meta.q).length+upload
};

/* ---------- 2. sign-in and sending ---------- */
const Sync=(()=>{
  /* The publishable key is meant to be public: the database rules decide what each person can reach.
     Preview links and localhost use a separate test project (docs/sync-setup.md). */
  const DEV={url:"https://cfxsdwutfjdcyyajuwus.supabase.co",key:"sb_publishable_4FVSiTDlcp_3-y-pkdMoaQ_kmTehhoI"},
    LIVE={url:"https://bxnnvibjhispwmlmijac.supabase.co",key:"sb_publishable_PVKFUp2R7x0rTYsueEjoOg_6V445GVi"};
  const host=typeof location==="undefined"?"":location.hostname;
  const cfg=host==="capm-practice-room.vercel.app"?LIVE:host==="localhost"||host==="127.0.0.1"||/^capm-practice-room-.*\.vercel\.app$/.test(host)?DEV:null;
  const LIB="js/vendor/supabase-2.121.0.js",KEYS=["history","wrong","cards"],EMPTY={history:[],wrong:[],cards:{}};
  let app=null;      // {get,set,del, valid(attempt), changed(), status()} from app.js
  let client=null,loading=null,running=null,again=false,timer=null,lastSync=0,code="";   // code: brought back from Google, used once
  /* off: signed out · busy · ok · offline: could not reach the account · expired: sign in again · conflict: another account's progress is here */
  let state="off",note="",other=null;

  const meta=()=>app.get("sync",null);
  const local=()=>({history:app.get("history",[]),wrong:app.get("wrong",[]),cards:app.get("cards",{})});
  function setState(s,n=""){if(s===state&&n===note)return;state=s;note=n;app.status()}

  function load(){
    return loading=loading||new Promise((ok,no)=>{
      const s=document.createElement("script");s.src=LIB;
      s.onload=()=>{client=window.supabase.createClient(cfg.url,cfg.key,{auth:{flowType:"pkce",storageKey:"cpr.auth",detectSessionInUrl:false}});ok(client)};
      s.onerror=()=>{loading=null;s.remove();no(new Error("library not loaded"))};
      document.head.append(s)});
  }
  const must=async query=>{const r=await query;if(r.error)throw r.error;return r.data};

  /* One round: read the account, merge into this browser, send what the account does not have. */
  async function round(){
    const c=await load();
    if(code){const x=code;code="";const r=await c.auth.exchangeCodeForSession(x);if(r.error)console.warn("Sign-in:",r.error.message)}   // failed: no session below
    const {data,error}=await c.auth.getSession();
    if(error&&error.name==="AuthRetryableFetchError")throw error;
    const user=data.session&&data.session.user;let m=meta();
    if(!user){setState(m?"expired":"off");return}
    if(m&&m.user!==user.id){
      if(!m.email||m.email.toLowerCase()!==(user.email||"").toLowerCase()){other=user;setState("conflict");return}
      // Same person, account deleted and made again: this browser's progress goes to the new account
      const n=SyncCore.seed(SyncCore.newMeta(user.id,user.email),local());n.del=m.del;Object.assign(n.q,m.q);app.set("sync",n);
    }
    if(!m){
      const l=local();
      if(l.history.length||l.wrong.length||Object.keys(l.cards).length)app.set("backup",{at:Date.now(),...l});
      app.set("sync",SyncCore.seed(SyncCore.newMeta(user.id,user.email),l));
    }
    const list=await must(c.from("attempts").select("t,deleted"));
    const want=SyncCore.missing(local().history,meta(),list);
    const got=want.length?(await must(c.from("attempts").select("t,data").in("t",want))).filter(r=>r.data).map(r=>({...r.data,t:r.t})).filter(app.valid):[];
    const rows=await must(c.from("question_state").select("kind,question_id,value,changed_at"));

    // From here to the last app.set nothing waits, so an answer given meanwhile is not lost
    m=meta();if(!m||m.user!==user.id)return;   // signed out in another tab
    const l=local(),history=SyncCore.mergeHistory(l.history,m,list,got),{wrong,cards}=SyncCore.mergeState(l,m,rows),next={history,wrong,cards};
    const diff=KEYS.filter(k=>JSON.stringify(l[k])!==JSON.stringify(next[k]));
    diff.forEach(k=>app.set(k,next[k]));app.set("sync",m);
    if(diff.length)app.changed();

    const up=SyncCore.toUpload(history,list);
    if(up.length)await must(c.from("attempts").upsert(up.map(h=>({t:h.t,data:h,deleted:false})),{onConflict:"user_id,t"}));
    const del=m.del.slice();
    if(del.length){await must(c.from("attempts").upsert(del.map(t=>({t,data:null,deleted:true})),{onConflict:"user_id,t"}));
      const x=meta();if(x){x.del=x.del.filter(t=>!del.includes(t));app.set("sync",x)}}
    const st=SyncCore.stateRows(m.q);
    if(st.length){await must(c.from("question_state").upsert(st,{onConflict:"user_id,kind,question_id"}));
      const x=meta();if(x){Object.keys(m.q).forEach(k=>{if(x.q[k]&&x.q[k][1]===m.q[k][1]&&x.q[k][0]===m.q[k][0])delete x.q[k]});app.set("sync",x)}}
    lastSync=Date.now();setState("ok");
  }
  function now(){
    if(running){again=true;return running}
    clearTimeout(timer);if(state!=="conflict")setState("busy");
    return running=round().catch(e=>{console.warn("Sync:",e&&e.message||e);setState("offline")}).then(()=>{running=null;if(again){again=false;return now()}});
  }
  function soon(){clearTimeout(timer);timer=setTimeout(now,3000)}
  function forget(){["history","wrong","cards","sync","backup"].forEach(k=>app.del(k))}
  async function endSession(){try{const c=await load();await c.auth.signOut({scope:"local"})}catch(e){}app.del("auth");app.del("auth-code-verifier")}

  return {
    get enabled(){return !!cfg},
    get state(){return state},
    get note(){return note},
    get email(){const m=app&&meta();return m?m.email:""},
    get otherEmail(){return other?other.email:""},
    /* app.js calls this before it changes a stored value */
    track(key,old,next){
      if(!cfg||!app||!KEYS.includes(key))return;const m=meta();if(!m)return;
      SyncCore.track(m,key,old||EMPTY[key],next||EMPTY[key],Date.now());app.set("sync",m);soon()},
    /* Answers to a question, also when the mistakes list here does not change: another device may still list it */
    answered(ids,right){
      if(!cfg||!app)return;const m=meta();if(!m)return;const t=Date.now();
      ids.forEach(id=>{m.q["m"+id]=[right(id)?"right":"wrong",t]});app.set("sync",m);soon()},
    start(hooks){
      if(!cfg)return false;app=hooks;
      const p=new URLSearchParams(location.search),back=p.has("code")||p.has("error");
      // Take the code out of the address before anything else can read it (the visit counter sends the address's query)
      if(p.has("code")){code=p.get("code");history.replaceState(null,"",location.pathname+location.hash)}
      if(p.has("error")){history.replaceState(null,"",location.pathname+"#/account");setState("off","Sign-in was not completed. You can try again.")}
      if(p.has("code")||meta()||app.get("auth",null))now().then(()=>{
        if(p.has("code")&&state==="off")setState("off","Sign-in was not completed. You can try again.")});
      document.addEventListener("visibilitychange",()=>{const m=meta();if(!m)return;
        if(document.hidden?SyncCore.waiting(m)>0:Date.now()-lastSync>30000)now()});
      window.addEventListener("online",()=>{if(meta())now()});
      // Back from Google's page: the browser may restore this page as it was left, still "busy"
      window.addEventListener("pageshow",e=>{if(e.persisted&&state==="busy"&&!running)setState(meta()?"expired":"off")});
      return back;   // true: just returned from Google
    },
    now,
    async signIn(){
      setState("busy");
      try{const c=await load();await must(c.auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:"select_account"}}}))}
      catch(e){setState(meta()?"expired":"off","Could not reach the sign-in service. Check your connection and try again.")}
    },
    /* Returns false when something could not be sent; call again with force to sign out anyway */
    async signOut(force){
      if(!force){await now();const m=meta();if(state!=="ok"||m&&SyncCore.waiting(m))return false}
      clearTimeout(timer);await endSession();forget();
      setState("off",force?"You are signed out. Progress that had not been sent to your account was removed.":"You are signed out. Your progress is safe in your account.");app.changed();return true;
    },
    /* Another account's progress is in this browser */
    async useOther(){forget();app.changed();state="busy";await now()},
    async cancelOther(){other=null;await endSession();setState("expired")},
    async deleteAccount(keepHere){
      try{const c=await load();await must(c.rpc("delete_my_account"))}
      catch(e){return false}
      clearTimeout(timer);await endSession();
      if(keepHere){app.del("sync");app.del("backup")}else forget();
      setState("off","Your account and its data are deleted."+(keepHere?" Your progress is still in this browser.":""));app.changed();return true;
    }
  };
})();
if(typeof module!=="undefined")module.exports={SyncCore};
