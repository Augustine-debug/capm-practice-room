/* Sign-in and sync in two real browsers, against a stand-in for Supabase that follows the database's rules.
   Needs Playwright. Start "python3 -m http.server 8123" in the project folder, then: node tests/sync.e2e.js */
const {chromium}=require("playwright"),assert=require("assert");
const db={att:{},st:{}};let down=false,expired=false;const log=[];
const uid={a:"00000000-0000-4000-8000-00000000000a",b:"00000000-0000-4000-8000-00000000000b"};
const b64=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
const exp=()=>Math.floor(Date.now()/1000)+3600;
const user=w=>({id:uid[w],aud:"authenticated",role:"authenticated",email:w+"@example.com",app_metadata:{},user_metadata:{},created_at:"2026-01-01T00:00:00Z"});
const sess=w=>({access_token:b64({alg:"HS256",typ:"JWT"})+"."+b64({sub:uid[w],exp:exp(),role:"authenticated"})+".sig",token_type:"bearer",expires_in:3600,expires_at:exp(),refresh_token:"r"+w,user:user(w)});
async function mock(ctx){await ctx.route(/fonts\.|goatcounter|gc\.zgo/,r=>r.abort());
 await ctx.route(/supabase\.co/,async r=>{const q=r.request(),u=new URL(q.url()),H={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"};
  if(q.method()==="OPTIONS")return r.fulfill({status:200,headers:H});
  if(down)return r.abort();
  const J=(b,s=200)=>r.fulfill({status:s,headers:{...H,"content-type":"application/json"},body:b===null?"":JSON.stringify(b)});
  log.push(q.method()+" "+u.pathname);
  if(u.pathname.endsWith("/token")){const b=q.postDataJSON();if(u.searchParams.get("grant_type")==="pkce")return b.auth_code==="bad"?J({code:"bad",message:"bad"},400):J(sess(b.auth_code));return expired?J({code:"refresh_token_not_found",message:"x"},400):J(sess(b.refresh_token[1]))}
  if(u.pathname.endsWith("/logout"))return J(null,204);
  if(u.pathname.endsWith("/authorize"))return r.fulfill({status:204});   // Google's page: the browser stays where it is
  const t=q.headers().authorization.split(" ")[1].split(".")[1],me=JSON.parse(Buffer.from(t,"base64url")).sub;
  const A=db.att[me]??={},S=db.st[me]??={};
  if(u.pathname.endsWith("delete_my_account")){delete db.att[me];delete db.st[me];return J(null,204)}
  if(u.pathname.endsWith("/attempts")){if(q.method()==="GET"){let l=Object.values(A);const f=u.searchParams.get("t");if(f){const s=f.slice(4,-1).split(",").map(Number);l=l.filter(x=>s.includes(x.t))}return J(l)}
   for(const x of q.postDataJSON()){const o=A[x.t];if(!o||(!o.deleted&&x.deleted))A[x.t]=x}return J(null,201)}
  if(u.pathname.endsWith("/question_state")){if(q.method()==="GET")return J(Object.values(S));
   for(const x of q.postDataJSON()){const k=x.kind+x.question_id,o=S[k];if(!o||x.changed_at>o.changed_at)S[k]=x}return J(null,201)}
  throw Error("unhandled "+q.url())})}
const U="http://localhost:8123/";
(async()=>{const br=await chromium.launch();const errs=[];
 const dev=async(o={})=>{const c=await br.newContext(o);await mock(c);const p=await c.newPage();p.on("pageerror",e=>errs.push(e.message));await p.goto(U);await p.waitForSelector(".modes");return p};
 const ls=(p,k)=>p.evaluate(k=>JSON.parse(localStorage.getItem("cpr."+k)),k);
 const login=async(p,w)=>{await p.goto(U+"#/account");await p.waitForSelector("#acct");
   // stand in for the trip to Google: the library stores its PKCE verifier, Google returns with ?code=
   await p.evaluate(()=>{localStorage.setItem("cpr.auth-code-verifier",JSON.stringify("v"))});await p.goto(U+"?code="+w);await p.waitForSelector("#acct");await p.waitForFunction(()=>!["busy","off"].includes(Sync.state))};
 const sync=p=>p.evaluate(()=>Sync.now());
 const practice=async(p,right,include)=>{   // include: a question that must be in the set
   await p.goto(U+"#/");await p.waitForSelector("#startCustom");await p.evaluate(()=>{const e=document.querySelector("#oCount");e.value=3;e.dispatchEvent(new Event("input",{bubbles:true}))});await p.click("#startCustom");
   await p.evaluate(([right,include])=>{if(include&&!S.ids.includes(include)){S.ids[0]=include;S.perm[include]=BANK[include-1].o.map((_,i)=>i)}S.ids.forEach(id=>{const b=BANK[id-1];S.ans[id]=right?b.a:(Array.isArray(b.a)?[0]:(b.a+1)%b.o.length)});submit()},[right,include]);await p.waitForSelector("#resTitle")};
 // not signed in: nothing extra loaded
 const A=await dev();await practice(A,false);assert.equal(log.length,0);assert.equal(await A.evaluate(()=>!!window.supabase),false);
 const w0=await ls(A,"wrong");assert.equal(w0.length,3);
 await login(A,"a");assert.equal(await A.evaluate(()=>Sync.state),"ok");assert(!A.url().includes("code="));assert(A.url().endsWith("#/account"));
 assert.equal(Object.keys(db.att[uid.a]).length,1);assert((await ls(A,"backup")).history.length===1);
 assert.equal((await ls(A,"sync")).del.length+Object.keys((await ls(A,"sync")).q).length,0); 
 // second device gets it, answers right, first device follows
 const B=await dev({viewport:{width:360,height:740}});await practice(B,true,w0[2]);await login(B,"a");
 assert.equal((await ls(B,"history")).length,2);const bIds=(await ls(B,"history"))[0].ids;assert(bIds.includes(w0[2]));
 assert.deepEqual(await ls(B,"wrong"),w0.filter(id=>!bIds.includes(id)));   // answered right later on B: no longer a mistake 
 assert(await B.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"no sideways scroll");
 await B.goto(U+"#/");await B.click('[data-act="retryAll"]');await B.evaluate(()=>{S.ids.forEach(id=>S.ans[id]=BANK[id-1].a);submit()});await sync(B);
 await A.goto(U+"#/");await sync(A);assert.deepEqual(await ls(A,"wrong"),[]);assert.equal(await A.locator("table.hist tbody tr").count(),3);
 console.log("ok two devices, both directions");
 // flashcards
 await B.goto(U+"#/cards");await B.click('[data-fc="flip"]');await B.click('[data-fc="know"]');await sync(B);await sync(A);
 assert.deepEqual(await ls(A,"cards"),await ls(B,"cards"));assert.equal(Object.keys(await ls(A,"cards")).length,1);
 await B.click('[data-fc="reset"]');await sync(B);await sync(A);assert.deepEqual(await ls(A,"cards"),{});
 console.log("ok flashcards");
 // deletion travels
 await A.click("[data-delhist] >> nth=0");await A.click('[data-act="delHistYes"]');await sync(A);await sync(B);assert.equal((await ls(B,"history")).length,2);
 console.log("ok deletion");
 // offline: practice goes on, sign out warns, later it is sent
 down=true;await practice(B,false);await sync(B);assert.equal(await B.evaluate(()=>Sync.state),"offline");
 await B.goto(U+"#/account");await B.click('[data-do="out"]');await B.waitForSelector('[data-do="outForce"]');await B.click('[data-do="close"]');assert.equal((await ls(B,"history")).length,3);
 down=false;await sync(B);await sync(A);assert.equal((await ls(A,"history")).length,3);
 console.log("ok offline");
 // a sync during an exam does not touch the screen
 await A.goto(U+"#/");await A.click("#startCustom");await A.evaluate(()=>{document.querySelector("#app").firstElementChild.dataset.same=1});await practice(B,true);await sync(B);await sync(A);
 assert.equal(await A.locator("[data-same]").count(),1);assert.equal((await ls(A,"history")).length,4);
 console.log("ok during an exam");
 // expired sign-in keeps progress; another account is not mixed in
 expired=true;await A.evaluate(()=>{const s=JSON.parse(localStorage["cpr.auth"]);s.expires_at=1;localStorage["cpr.auth"]=JSON.stringify(s)});await A.goto(U+"?x#/account");await A.waitForFunction(()=>Sync.state==="expired");
 assert.equal((await ls(A,"history")).length,4);expired=false;await login(A,"b");assert.equal(await A.evaluate(()=>Sync.state),"conflict");assert(!db.att[uid.b]||!Object.keys(db.att[uid.b]).length);
 await A.click('[data-do="otherNo"]');await A.waitForFunction(()=>Sync.state==="expired");assert.equal((await ls(A,"history")).length,4);
 await login(A,"b");await A.click('[data-do="other"]');await A.waitForFunction(()=>Sync.state==="ok");assert.equal(((await ls(A,"history"))||[]).length,0);assert.equal(Object.keys(db.att[uid.a]).length,5);
 console.log("ok expired and other account");
 // sign out clears; delete account
 await B.goto(U+"#/account");await B.click('[data-do="out"]');await B.waitForSelector('[data-do="in"]');const keys=await B.evaluate(()=>Object.keys(localStorage));for(const k of ["history","wrong","cards","sync","backup","auth"])assert(!keys.includes("cpr."+k),k);
 await login(B,"a");assert.equal((await ls(B,"history")).length,4);await B.click('[data-do="del"]'); await B.click('[data-do="delKeep"]');await B.waitForSelector('[data-do="in"]');assert(!db.att[uid.a]);assert.equal((await ls(B,"history")).length,4);assert.equal(await ls(B,"sync"),null);
 console.log("ok sign out, delete");
 // the account is deleted and made again: another device's progress goes to the new account, no conflict
 const D=await dev();await practice(D,false);await login(D,"b");const dHist=(await ls(D,"history")).length,oldB=uid.b;delete db.att[oldB];delete db.st[oldB];uid.b="00000000-0000-4000-8000-0000000000bb";
 await login(D,"b");assert.equal(await D.evaluate(()=>Sync.state),"ok");assert.equal((await ls(D,"history")).length,dHist);assert.equal(Object.keys(db.att[uid.b]).length,dHist);assert.equal((await ls(D,"sync")).user,uid.b);
 console.log("ok account made again");
 // signing out anyway does not claim that unsent progress is safe
 down=true;await practice(D,false);await D.goto(U+"#/account");await D.click('[data-do="out"]');await D.click('[data-do="outForce"]',{timeout:60000});await D.waitForSelector('[data-do="in"]');
 const said=await D.textContent("#acct");assert(said.includes("had not been sent")&&!said.includes("safe in your account"));down=false;
 console.log("ok sign out anyway");
 // Back from Google with the page restored as it was left: the button is there again
 await Promise.all([D.waitForRequest(/authorize/),D.click('[data-do="in"]')]);assert.equal(await D.locator('[data-do="in"]').count(),0);
 await D.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));await D.waitForSelector('[data-do="in"]');
 console.log("ok back from Google");
 // the visit counter never sees the sign-in code
 const G=await dev();await G.addInitScript(()=>{window.seen=[];window.goatcounter={count:o=>window.seen.push([o.path,location.search])}});await login(G,"b");
 const seen=await G.evaluate(()=>window.seen);assert(seen.length&&seen.every(x=>!x[1]),JSON.stringify(seen));
 console.log("ok code not counted");
 // cancelled / failed Google sign-in
 await B.goto(U+"?error=access_denied&error_description=x#error=access_denied");await B.waitForSelector("#acct");assert((await B.textContent("#acct")).includes("not completed"));
 await B.evaluate(()=>localStorage.setItem("cpr.auth-code-verifier",'"v"'));await B.goto(U+"?code=bad");await B.waitForFunction(()=>document.querySelector("#acct")?.textContent.includes("not completed"));assert(!B.url().includes("code="));
 console.log("ok failed sign-in");
 // the live address uses the live project, not the test one
 const C=await br.newContext();await C.route("https://capm-practice-room.vercel.app/**",async r=>{const x=await fetch(U+new URL(r.request().url()).pathname);r.fulfill({status:x.status,headers:{"content-type":x.headers.get("content-type")},body:Buffer.from(await x.arrayBuffer())})});await C.route(/fonts\.|goatcounter|gc\.zgo/,r=>r.abort());
 let asked="";await C.route(/supabase\.co/,r=>{asked=r.request().url();return r.fulfill({status:200,body:"stop"})});
 const L=await C.newPage();await L.goto("https://capm-practice-room.vercel.app/#/account");await L.click('[data-do="in"]');await L.waitForURL(/supabase\.co/);
 const au=new URL(asked);assert.equal(au.host,"bxnnvibjhispwmlmijac.supabase.co");assert.equal(au.searchParams.get("provider"),"google");assert.equal(au.searchParams.get("redirect_to"),"https://capm-practice-room.vercel.app/");assert(au.searchParams.get("code_challenge"));
 console.log("ok live site uses the live project");
 const P=await dev({viewport:{width:360,height:740}});await P.goto(U+"privacy.html"); 
 assert.deepEqual(errs,[]);await br.close()})().catch(e=>{console.error(e);process.exit(1)});
