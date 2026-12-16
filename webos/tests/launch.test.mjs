// No browser or network. A synthetic iframe delivers load events and DOM changes
// to the exported mount. The real adapter handles authority, retry and tools.
import test from 'node:test';
import assert from 'node:assert/strict';

const base = 'https://aichat.test';
const path = '/ai-chat/c/new';
const message = 'AI Chat is unavailable.';
const owner = 'orchard-fixture';
const start = base + path;
const observers = new Set();
globalThis.location = new URL(base);
globalThis.matchMedia = query => ({matches:query.includes('coarse')});
globalThis.MutationObserver = class {
  constructor(fn) { this.fn = fn; }
  observe(node) { this.node=node; observers.add(this); }
  disconnect() { observers.delete(this); }
};
const {mount} = await import("../app.mjs");

class Element extends EventTarget {
  constructor(name) {
    super();
    this.name = name;
    this.children = [];
    this.style = {};
    this.attributes = {};
    this.dataset = {};
    this.text = '';
    this.loads = [];
    this.hidden = false;
  }
  append(...list) { for (const child of list) { child.parent=this; this.children.push(child); } }
  prepend(child) { child.parent=this; this.children.unshift(child); }
  before(child) { this.parent.insertBefore(child,this); }
  insertBefore(child,current) {
    child.parent=this;
    this.children.splice(this.children.indexOf(current),0,child);
  }
  remove() {
    if (this.parent) this.parent.children=this.parent.children.filter(child=>child!==this);
    this.parent=null;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent=null;
    this.children=[]; this.text=''; this.append(...nodes);
  }
  set textContent(value) { this.replaceChildren(); this.text=value; }
  get textContent() { return this.text+this.children.map(c=>c.textContent).join(''); }
  set src(path) { this.loads.push(path); }
  get src() { return this.loads.at(-1); }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  contains(node) { return node===this || this.children.some(el=>el.contains(node)); }
  all(name) {
    return this.children.flatMap(child=>[...(child.name===name?[child]:[]),...child.all(name)]);
  }
  focus() { document.activeElement=this; }
}
class Doc extends EventTarget {
  constructor({url=start, type='text/html', text='', input=null}={}) {
    super();
    this.URL=url;
    this.contentType=type;
    this.body=new Element('body');
    this.body.textContent=text;
    this.documentElement=new Element('html');
    this.head=new Element('head');
    this.readyState='complete';
    this.input=input;
  }
  createElement(name) { return new Element(name); }
  createElementNS(ns,name) { return new Element(name); }
  querySelector(selector) {
    assert.equal(selector,'[data-testid="text-input"]');
    if(this.input) this.input.getAttribute=key=>this.input[key]??null;
    return this.input;
  }
  mutate(input) {
    this.input=input;
    for(const item of [...observers]) if(item.node===this.documentElement) item.fn();
  }
}
const failure = () => new Doc({type:'text/plain',text:message});
const healthy = () => new Doc({input:{value:'Existing draft',disabled:false,readOnly:false}});
async function fixture(t, version='2', ok=true, ask=false, withBar=false) {
  const controller = new AbortController();
  const state = { session:{public:{name:'orchardqa'}},owner,valid:true,requests:[],fetches:[],picks:0 };
  const files = {async request(op,data) {
    assert.equal(data.resource,'ai-chat');
    state.requests.push([op,data]);
    if (op==='launch') return {ticket:'T'.repeat(43)};
    if (op==='list-chat-files') return {files:[]};
    if (op==='share-chat-file') return {files:[{fileId:'orchard',path:data.path,mode:'read'}]};
    throw Error('Unexpected file operation: '+op);
  }};
  globalThis.document=new Doc({url:base+'/'});
  globalThis.fetch=async(url,opts)=>{
    state.fetches.push(url);
    assert.equal(opts.signal,controller.signal);
    assert.equal(opts.credentials,'same-origin');
    if (url==='/ai-chat/webos-session') {
      assert.equal(opts.method,'POST');
      assert.equal(opts.body,'T'.repeat(43));
      return {ok,headers:{get:name=>name==='X-WebOS-WordCraft'?version:null}};
    }
    assert.equal(url,'/ai-chat/webos-document-ticket');
    return {status:401}; // Close the simulated document stream with no save ticket.
  };
  t.after(()=>{ controller.abort(); observers.clear(); });
  const host = {signal:controller.signal,w:{ownerSub:owner,recordContext:ask?{askAIChat:{owner,path:'/Orchard.md',digest:'a'.repeat(64)}}:null},
    session:()=>state.session, storage:{
      signedInSubject:()=>state.owner,
      accountFileContext:async()=>({valid:()=>state.valid,files}),
      pickAccountFile:async()=>{ state.picks++; return '/Orchard.md'; }
    }};
  if (withBar) {
    globalThis.window = new EventTarget();
    t.after(()=>{delete globalThis.window;});
    state.cleared = 0;
    host.chatAssistantBar = () => Object.assign(new Element('div'),{
      clearContext:()=>state.cleared++
    });
  }
  const view = mount(host);
  if(!ok){
    await assert.rejects(view.ready,/could not open this WebOS session/);
    assert.equal(view.element.all('iframe').length,0);
    return state;
  }
  await view.ready;
  const root=view.element;
  const frame=root.all('iframe')[0];
  assert.deepEqual(frame.loads,[path]);
  const load=doc=>{
    frame.contentDocument=doc;
    frame.contentWindow=doc?{location:new URL(doc.URL), navigation:new EventTarget()}:null;
    frame.dispatchEvent(new Event('load'));
  };
  const button=label=>root.all('button').find(b=>b.textContent===label);
  const tools=()=>{
    const panels=root.all('details');
    const meters=panels.filter(panel=>panel.all('summary').some(s=>s.textContent.startsWith('Metered in CC')));
    assert.equal(meters.length,root.all("iframe").length);
    return panels.length-meters.length;
  };
  const quiet=()=>{
    assert.equal(tools(),0);
    assert.equal(root.all('button').filter(b=>b.textContent!=='Retry').length,0);
    assert.deepEqual(state.requests.map(row=>row[0]),['launch']);
    assert.deepEqual(state.fetches,['/ai-chat/webos-session']);
    assert.equal(state.picks,0);
  };
  return {frame,root,load,button,tools,state,controller,view,quiet,files,host};
}

test('initial exact gateway failure waits for an explicit retry and never resends the launch',async t=>{
  const {frame,root,load,button,tools,state,quiet}=await fixture(t);
  quiet();
  load(new Doc({url:'about:blank'}));
  quiet();
  load(failure());
  assert.match(root.textContent,/unavailable/);
  assert.equal(frame.hidden,true);
  assert.deepEqual(frame.loads,[path]);
  quiet();
  const retry=button('Retry');
  assert.equal(retry.type,'button');
  assert.equal(retry.style.minHeight,'44px');
  retry.onclick();
  retry.onclick();
  quiet();
  assert.equal(retry.disabled,true);
  assert.deepEqual(frame.loads,[path,path]);
  load(failure());
  retry.onclick();
  assert.deepEqual(frame.loads,[path,path]);
  quiet();
  button('Retry').onclick();
  const good=healthy();
  load(good);
  assert.deepEqual(frame.loads,[path,path,path]);
  assert.equal(button('Retry'),undefined);
  assert.equal(frame.hidden,false);
  assert.equal(good.input.value,'Existing draft');
  assert.equal(tools(),1);
  assert.deepEqual(state.fetches,['/ai-chat/webos-session','/ai-chat/webos-document-ticket']);
  assert.equal(state.requests.length,1);
});

test('slow initial rendering, disabled composer and read-only composer stay intact',async t=>{
  const {frame,load,button,tools,quiet}=await fixture(t);
  const doc=new Doc({text:'Loading…'});
  load(doc);
  quiet();
  assert.equal(button('Retry'),undefined);
  const input={value:'Unsent',disabled:true};
  doc.mutate(input);
  quiet();
  input.disabled=false; input.readOnly=true;
  doc.mutate(input);
  quiet();
  input.readOnly=false; input['aria-disabled']='true';
  doc.mutate(input);
  quiet();
  input['aria-disabled']='false';
  doc.mutate(input);
  assert.equal(tools(),1);
  assert.equal(observers.size,0);
  assert.equal(input.value,'Unsent');
  assert.deepEqual(frame.loads,[path]);
});

test('the gateway phrase in an HTML chat message is ordinary content',async t=>{
  const {frame,load,button,tools}=await fixture(t);
  const doc=new Doc({text:message,input:{value:message}});
  load(doc);
  assert.equal(button('Retry'),undefined);
  assert.equal(tools(),1);
  assert.equal(doc.input.value,message);
  assert.deepEqual(frame.loads,[path]);
  load(failure());
  assert.equal(button('Retry'),undefined);
  assert.deepEqual(frame.loads,[path]);
});

test('a failed navigation after legitimate initial waiting cannot become a retry',async t=>{
  const {load,button,quiet,frame}=await fixture(t);
  const loading=new Doc();
  load(loading);
  load(failure());
  loading.mutate({value:'Late composer'});
  quiet();
  assert.equal(button('Retry'),undefined);
  assert.deepEqual(frame.loads,[path]);
});

for (const [label,doc] of [
  ['conversation path',new Doc({url:base+'/ai-chat/c/90000000-0000-4000-8000-000000000000',type:'text/plain',text:message})],
  ['redirect with query',new Doc({url:start+'?session=ended',type:'text/plain',text:message})],
  ['session expired',new Doc({type:'text/plain',text:'Your WebOS session has ended.'})],
  ['unrelated document',new Doc({url:'https://unrelated.test/ai-chat/c/new',type:'text/plain',text:message})],
  ['inaccessible frame',null]
]) test('no retry on '+label,async t=>{
  const {frame,load,button,quiet}=await fixture(t);
  load(doc);
  quiet();
  assert.equal(button('Retry'),undefined);
  assert.deepEqual(frame.loads,[path]);
});

for (const [scenario,invalidate] of [
  ['account changed',x=>{x.state.owner='someone-else';}],
  ['session changed',x=>{x.state.session={public:{name:'orchardqa'}};}],
  ['file context expired',x=>{x.state.valid=false;}],
  ['signal aborted',x=>x.controller.abort()],
  ['view removed',x=>x.view.dispose()],
  ['document replaced',x=>{x.frame.contentDocument=healthy();}],
  ['document changed',x=>{x.frame.contentDocument.body.textContent='Other response';}]
]) test('stale Retry ignored when '+scenario,async t=>{
  const x=await fixture(t);
  x.load(failure());
  const retry=x.button('Retry');
  invalidate(x);
  retry.onclick();
  assert.deepEqual(x.frame.loads,[path]);
  x.quiet();
});

test('closing the window disconnects the waiting composer observer',async t=>{
  const x=await fixture(t);
  const doc=new Doc();
  x.load(doc);
  assert.equal(observers.size,1);
  x.controller.abort();
  assert.equal(observers.size,0);
  doc.mutate({value:'late'});
  x.quiet();
});

test('a failed WebOS session exchange never restarts itself',async t=>{
  const state=await fixture(t,'2',false);
  assert.deepEqual(state.fetches,['/ai-chat/webos-session']);
  assert.equal(state.requests.length,1);
});

test('touch controls retain native labels, scope the grant and preserve the draft',async t=>{
  const x=await fixture(t);
  const doc=healthy();
  x.load(doc);
  assert.equal(x.root.all('summary')[0].textContent,'Metered in CC · Token prices and receipts');
  assert.equal(x.root.all('summary').find(s=>s.textContent==='Files in this chat').style.lineHeight,'44px');
  await x.button('Add from My Files').onclick();
  assert.equal(x.button('Read').attributes['aria-pressed'],'true');
  assert.equal(x.button('Edit').attributes['aria-pressed'],'false');
  for(const name of ['Read','Edit','Add from My Files','Remove from chat'])
    assert.equal(x.button(name).style.minHeight,'44px');
  assert.equal(doc.input.value,'Existing draft');
  const [op,data]=x.state.requests.at(-1);
  assert.equal(op,'share-chat-file');
  assert.equal(data.path,'Orchard.md');
  assert.equal(data.thread,'draft/'+doc.documentElement.dataset.webosFileDraft);
});

test('legacy file selection is gated on the composer, with the original labels',async t=>{
  const x=await fixture(t,'1');
  x.load(failure());
  x.quiet();
  x.button('Retry').onclick();
  x.load(healthy());
  for (const label of ['Reference WebOS File','Edit WebOS File'])
    assert.equal(x.button(label).style.minHeight,'44px');
  assert.equal(x.tools(),0);
});

test('without a file capability, recovery cannot enable attachments',async t=>{
  const x=await fixture(t,null);
  x.load(failure());
  x.button('Retry').onclick();
  x.load(healthy());
  x.quiet();
});

test('Files opens a read-only draft bound to the selected digest without sending',async t=>{
  const x=await fixture(t,'2',true,true);
  const doc=healthy();
  x.load(doc);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.button('Read').attributes['aria-pressed'],'true');
  assert.equal(x.button('Edit').attributes['aria-pressed'],'false');
  assert.equal(doc.input.value,'Existing draft');
  const grants=x.state.requests.filter(([op])=>op==='share-chat-file');
  assert.equal(grants.length,1);
  assert.equal(grants[0][1].thread,'draft/'+doc.documentElement.dataset.webosFileDraft);
  assert.equal(grants[0][1].expectedDigest,'a'.repeat(64));
});

const settle = () => new Promise(resolve=>setImmediate(resolve));
const threadA = 'aaaaaaaa-1111-4222-8333-123456789abc';
const threadB = 'bbbbbbbb-1111-4222-8333-123456789abc';
function navigate(x,id) {
  const child = x.frame.contentWindow;
  child.location.pathname = '/ai-chat/c/'+id;
  child.navigation.dispatchEvent(new Event('currententrychange'));
}

test('navigation clears Assistant and open citations, and rejects late results even on return', async t=>{
  const x = await fixture(t,'2',true,false,true);
  const doc = healthy();
  x.load(doc);
  navigate(x,threadA);
  Element.prototype.showModal = function() { this.open=true; };
  t.after(()=>{delete Element.prototype.showModal;});
  const link = {href:base+'/ai-chat/webos-source/'+'a'.repeat(24),isConnected:true};
  doc.closest = ()=>link;
  const click = ()=>doc.dispatchEvent(new Event('click',{cancelable:true}));
  const source = {name:'Orchard',line:1,text:'Private excerpt'};
  const request = x.files.request;
  let pending;
  x.files.request = (op,data)=>op==='open-chat-source' ? pending || source : request(op,data);
  click();
  await settle();
  assert.match(document.body.textContent,/Private excerpt/);
  const count=x.state.cleared;
  navigate(x,threadB);
  assert.equal(x.state.cleared,count+1);
  assert.equal(document.body.textContent,'');
  navigate(x,threadA);
  let resolve;
  pending = new Promise(done=>{resolve=done;});
  click();
  navigate(x,threadB);
  navigate(x,threadA);
  resolve(source);
  await settle();
  assert.equal(document.body.textContent,'');
});

test('branch navigation requires paused grants and rejects the previous picker',async t=>{
  const x = await fixture(t,'2',true,false,true);
  const doc = healthy();
  x.load(doc);
  navigate(x,threadA);
  let picked, paused, resumed=0;
  x.host.storage.pickAccountFile = ()=>new Promise(done=>{picked=done;});
  const picking = x.button('Add from My Files').onclick();
  const request = x.files.request;
  x.files.request = (op,data)=>op==='pause-chat-files' ? new Promise(done=>{paused=done;}) : request(op,data);
  const branch=()=>doc.dispatchEvent(new CustomEvent('webos:change-branch',{
    cancelable:true,detail:{resume:()=>resumed++}
  }));
  assert.equal(branch(),false);
  assert.equal(resumed,0);
  const file={fileId:'orchard',path:'Orchard.md',mode:'edit'};
  paused({files:[file]});
  await settle();
  assert.equal(resumed,0);
  branch();
  paused({files:[{...file,mode:'off'}]});
  await settle();
  assert.equal(resumed,1);
  assert.equal(x.button('Edit').attributes['aria-pressed'],'false');
  assert.equal(x.button('Read').attributes['aria-pressed'],'false');
  picked('/Late.md');
  await picking;
  assert.ok(!x.state.requests.some(([op])=>op==='share-chat-file'));
  branch();
  navigate(x,threadB);
  paused({files:[]});
  await settle();
  assert.equal(resumed,1);
});

test('refresh cannot hide a pending draft grant and invalidation clears its marker',async t=>{
  const x = await fixture(t);
  const doc = healthy();
  x.load(doc);
  const panel=x.root.all('details').find(d=>d.textContent.includes('Add from My Files'));
  let done;
  x.files.request=()=>new Promise(resolve=>{done=resolve;});
  const pending=x.button('Add from My Files').onclick();
  await settle();
  panel.open=true;
  panel.dispatchEvent(new Event('toggle'));
  done({files:[{fileId:'orchard',path:'Orchard.md',mode:'read'}]});
  await pending;
  assert.ok(doc.documentElement.dataset.webosFileDraft);
  x.state.valid=false;
  x.frame.contentWindow.navigation.dispatchEvent(new Event('currententrychange'));
  assert.equal(doc.documentElement.dataset.webosFileDraft,undefined);
  assert.ok(!panel.textContent.includes('Orchard.md'));
  assert.equal(panel.hidden,true);
});

test('a provisional iframe without a root retires pending file grants until the next composer',async t=>{
  const x=await fixture(t);
  const original=healthy();
  x.load(original);
  const panel=x.root.all('details').find(d=>d.textContent.includes('Add from My Files'));
  let resolve;
  x.files.request=()=>new Promise(done=>{resolve=done;});
  const pending=x.button('Add from My Files').onclick();
  await settle();
  x.frame.contentDocument={documentElement:null};
  x.frame.contentWindow.navigation.dispatchEvent(new Event('currententrychange'));
  resolve({files:[{fileId:'orchard',path:'Orchard.md',mode:'read'}]});
  await pending;
  assert.equal(panel.hidden,true);
  assert.ok(!panel.textContent.includes('Orchard.md'));
  assert.equal(original.documentElement.dataset.webosFileDraft,undefined);
  const fresh=healthy();
  x.load(fresh);
  assert.equal(panel.hidden,false);
  assert.equal(fresh.documentElement.dataset.webosFileDraft,undefined);
  assert.ok(!panel.textContent.includes('Orchard.md'));
});

test('a failed pause restores controls, and late pause errors and reports stay scoped',async t=>{
  const x=await fixture(t);
  const doc=healthy();
  x.load(doc);
  const file={fileId:'orchard',path:'Orchard.md',mode:'edit'};
  let fail, paused, changes=0, reports=0;
  x.files.request=async(op,data)=>{
    if (op==='pause-chat-files') return new Promise((yes,no)=>{paused=yes;fail=no;});
    if (op==='open-chat-report') reports++;
    if (op==='change-chat-access') changes++;
    return {files:[file]};
  };
  navigate(x,threadA);
  await settle();
  const branch=()=>doc.dispatchEvent(new CustomEvent('webos:change-branch',{
    cancelable:true,detail:{resume(){}}
  }));
  let signal, confirm;
  x.host.ui={confirm:(_,opts)=>new Promise(done=>{confirm=done;signal=opts.signal;})};
  const removal=x.button('Remove from chat').onclick();
  branch();
  assert.ok(signal.aborted);
  confirm(true);
  await removal;
  assert.equal(changes,0);
  fail(Error());
  await settle();
  await x.button('Edit').onclick();
  assert.equal(changes,1);
  branch();
  const stale=fail;
  doc.closest=()=>({href:base+'/ai-chat/webos-report/'+threadA});
  doc.dispatchEvent(new Event('click',{cancelable:true}));
  assert.equal(reports,0);
  navigate(x,threadB);
  navigate(x,threadA);
  branch();
  paused({files:[{...file,mode:'off'}]});
  await settle();
  stale(Error());
  await settle();
  assert.match(x.root.textContent,/File access paused after switching/);
});
