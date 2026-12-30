/* Merge rules of js/sync.js. Run: node --test tests/sync.test.js */
const test=require("node:test"),assert=require("node:assert/strict");
const {SyncCore:C}=require("../js/sync.js");
const at=(t,ids=[])=>({t,ids,mode:"custom",c:0,n:ids.length,s:1});
const meta=()=>C.newMeta("u","a@example.com");
const row=(kind,id,value,ms)=>({kind,question_id:id,value,changed_at:new Date(ms).toISOString()});

test("attempts from two devices are both kept, newest first",()=>{
  const list=[{t:2,deleted:false}],h=[at(1),at(3)];
  assert.deepEqual(C.missing(h,meta(),list),[2]);
  assert.deepEqual(C.mergeHistory(h,meta(),list,[at(2)]).map(x=>x.t),[3,2,1]);
  assert.deepEqual(C.toUpload(h,list).map(x=>x.t),[1,3]);
});
test("only the newest 30 attempts are kept",()=>{
  const h=Array.from({length:30},(_,i)=>at(i+1));
  const m=C.mergeHistory(h,meta(),[{t:99,deleted:false}],[at(99)]);
  assert.equal(m.length,30);assert.equal(m[0].t,99);assert.equal(m[29].t,2);
});
test("an attempt deleted on another device goes away and is not sent back",()=>{
  const list=[{t:1,deleted:true}],h=C.mergeHistory([at(1),at(2)],meta(),list,[]);
  assert.deepEqual(h.map(x=>x.t),[2]);assert.deepEqual(C.toUpload(h,list).map(x=>x.t),[2]);
});
test("an attempt deleted here does not come back before the deletion is sent",()=>{
  const m=meta();C.track(m,"history",[at(2),at(1)],[at(2)],5);
  assert.deepEqual(m.del,[1]);assert.deepEqual(C.missing([at(2)],m,[{t:1,deleted:false},{t:2,deleted:false}]),[]);
});
test("clearing the history deletes every attempt; a full list dropping its oldest deletes none",()=>{
  let m=meta();C.track(m,"history",[at(2),at(1)],[],5);assert.deepEqual(m.del,[2,1]);
  const h=Array.from({length:30},(_,i)=>at(30-i));m=meta();
  C.track(m,"history",h,[at(31),...h].slice(0,30),5);assert.deepEqual(m.del,[]);
});
test("mistakes and cards: the later change wins",()=>{
  const m=meta();C.track(m,"wrong",[],[1,2],100);C.track(m,"cards",{7:"know"},{8:"again"},100);
  const r=C.mergeState({wrong:[1,2],cards:{8:"again"}},m,[row("mistake",1,"right",200),row("mistake",2,"right",50),row("mistake",3,"wrong",10),row("card",7,"again",200),row("card",8,"none",50)]);
  assert.deepEqual(r,{wrong:[2,3],cards:{7:"again",8:"again"}});
  assert.deepEqual(Object.keys(m.q).sort(),["c8","m2"]);   // only the winners are still to be sent
});
test("cards cleared here are sent as none",()=>{
  const m=meta();C.track(m,"cards",{7:"know"},{},100);
  assert.deepEqual(C.stateRows(m.q),[{kind:"card",question_id:7,value:"none",changed_at:new Date(100).toISOString()}]);
});
test("first sign-in fills gaps and does not overwrite newer data in the account",()=>{
  const l={history:[at(100,[1,2,3])],wrong:[1,5],cards:{9:"know",10:"know"}},m=C.seed(meta(),l);
  const r=C.mergeState(l,m,[row("mistake",1,"right",200),row("mistake",2,"wrong",50),row("mistake",5,"right",10),row("card",9,"again",10)]);
  assert.deepEqual(r,{wrong:[],cards:{9:"again",10:"know"}});
  assert.deepEqual(Object.keys(m.q).sort(),["c10","m2","m3"]);
});
test("an attempt too large for the database stays here and does not block the others",()=>{
  const big={...at(1),x:"a".repeat(C.MAX_SIZE)};
  assert.deepEqual(C.toUpload([at(2),big],[]).map(x=>x.t),[2]);
});
