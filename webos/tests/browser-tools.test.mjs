import test from 'node:test';
import assert from 'node:assert/strict';
import {browserToolBridge,bindToolDraft} from '../app.mjs';

const thread = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const turn = () => new Promise(resolve=>setImmediate(resolve));
function fixture(t) {
  const state = {thread,valid:true,policy:{revision:'one',calculator:true,applications:false},calls:[],sockets:[]};
  const abort = new AbortController();
  globalThis.window = new EventTarget();
  globalThis.location = new URL('https://desktop.invalid/');
  globalThis.WebSocket = class {
    constructor(url) {this.url=url;this.readyState=1;this.responses=[];state.sockets.push(this);}
    close() { this.readyState=3;this.onclose?.(); }
    send(text) {this.responses.push(JSON.parse(text));}
    call(data={}) {return this.onmessage({data:JSON.stringify({id:'1',action:'list',thread,revision:'one',request:{turn:'a'.repeat(32)},...data})});}
  };
  t.after(()=>{abort.abort();delete globalThis.window;delete globalThis.location;delete globalThis.WebSocket;});
  const host = {signal:abort.signal,assistantCommands:scope=>Object.assign(async(action,request,c)=>{
    if (!await scope(c))return null;
    state.calls.push({action,request,signal:c.signal});
    if (state.wait) await state.wait;
    if (c.listingTicket) {
      state.ticket=c.listingTicket;
      return {directory:'',revision:7,total:1,entries:[{path:'Test.txt',name:'Test.txt',directory:false}]};
    }
    return action==='list' ? {id:'token',commands:[]} : 42;
  }, {claimListing:async(ticket,c)=>{
    assert.equal(ticket,state.ticket);
    assert.ok(c.claimLive());
    state.claims=(state.claims||0)+1;
    return true;
  }})};
  const ctx={valid:()=>state.valid,files:{request:async(op,data)=>{
    assert.equal(op,'assistant-tools');
    assert.equal(data.resource,'ai-chat');
    return state.policy;
  }}};
  const bridge=browserToolBridge(host,ctx,()=>state.valid,()=>state.thread,msg=>state.notice=msg);
  return Object.assign(state,{abort,bridge});
}

test('no transport for a draft, invalid endpoint, ungranted tools or lost account',async t=>{
  const s=fixture(t);
  s.thread='new';
  await s.bridge.refresh();
  s.thread=thread;
  location.protocol='http:';
  await s.bridge.refresh();
  location.protocol='https:';
  s.policy.calculator=false;
  await s.bridge.refresh();
  s.valid=false;
  s.policy.calculator=true;
  await s.bridge.refresh();
  assert.equal(s.sockets.length,0);
});

test('only an authenticated save may transfer a completed listing, before normal discovery',async t=>{
  const draft='draft/'+crypto.randomUUID(), id='c'.repeat(32);
  for (const mode of ['success','wrong','revoke','event','reconnect']) {
    const s=fixture(t);
    s.thread=draft;
    s.policy.applications=true;
    await s.bridge.refresh();
    const [old]=s.sockets;
    await old.call({id,action:'execute',listingProof:true,thread:draft});
    assert.ok(s.ticket);
    s.thread=thread;
    await s.bridge.refresh(mode==='event'?new Event('webos:assistant-tools-changed'):mode!=='reconnect');
    assert.equal(old.readyState,3);
    assert.ok(s.calls[0].signal.aborted);
    const saved=s.sockets.at(-1);
    saved.onopen?.();
    if (mode==='event'||mode==='reconnect') {
      assert.deepEqual(saved.responses,[]);
    } else {
      assert.deepEqual(saved.responses,[{type:'claim-listing',id,draft}]);
      const list=saved.call();
      await turn();
      assert.equal(s.calls.length,1);
      if (mode==='revoke') {
        s.policy.applications=false;
        window.dispatchEvent(new Event('webos:assistant-tools-changed'));
      }
      const ack={id,type:'listing-claim',thread:mode==='wrong'?crypto.randomUUID():thread,accepted:true};
      await saved.call(ack);
      await list;
      await saved.call(ack);
      assert.equal(s.claims||0,mode==='success'?1:0);
      assert.equal(s.calls.length,mode==='revoke'?1:2);
      if (mode==='wrong') assert.match(s.notice,/list the file again/);
    }
    s.abort.abort();
  }
});

test('only new, matching commands can execute, and results require fresh permission',async t=>{
  const s=fixture(t);
  await s.bridge.refresh();
  const [socket]=s.sockets;
  assert.equal(socket.url,'wss://desktop.invalid/ai-chat/webos-tools?thread='+thread);
  await socket.call();
  await socket.call();
  await socket.call({id:'2',action:'execute',request:{index:0,turn:'a'.repeat(32)}});
  await socket.call({id:'3',action:'execute',revision:'other'});
  await socket.call({id:'4',thread:'unrelated'});
  await socket.call({id:'5',action:'delete'});
  assert.deepEqual(socket.responses.map(r=>r.result),[{id:'token',commands:[]},42,null,null,null]);
  let release;
  s.wait=new Promise(resolve=>{release=resolve;});
  const result=socket.call({id:'6',action:'execute'});
  await turn();
  s.policy.revision='two';
  release();
  await result;
  assert.equal(socket.responses.at(-1).result,null);
  await socket.call({id:'7'});
  assert.equal(s.calls.length,3);
});

test('changing thread, revoking access or signing out cancels an in-flight command',async t=>{
  for (const reason of ['thread','revoke','close']) {
    const s=fixture(t);
    await s.bridge.refresh();
    const [socket]=s.sockets;
    let release;
    s.wait=new Promise(resolve=>{release=resolve;});
    const result=socket.call();
    await turn();
    if (reason==='thread') {s.thread='new';await s.bridge.refresh();}
    if (reason==='revoke') {s.policy.calculator=false;window.dispatchEvent(new Event('webos:assistant-tools-changed'));}
    if (reason==='close') s.abort.abort();
    release();
    await result;
    assert.equal(s.calls[0].signal.aborted,true);
    assert.equal(socket.readyState,3);
    assert.deepEqual(socket.responses,[]);
    s.abort.abort();
  }
});

test('transient disconnect rechecks permissions and reconnects after backoff',async t=>{
  const s=fixture(t);
  location.href='http://127.0.0.1:5189/';
  await s.bridge.refresh();
  const [socket]=s.sockets;
  assert.ok(socket.url.startsWith('ws://127.0.0.1:5189/'));
  socket.close();
  assert.equal(s.sockets.length,1);
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(s.sockets.length,2);
});

test('the first turn uses a separate nonce only for the local chat POST',async t=>{
  const s=fixture(t);
  const sent=[];
  const win={document:{baseURI:'https://desktop.invalid/ai-chat/'},
    fetch:(input,opts)=>sent.push(opts?.headers?.get('X-WebOS-Tool-Draft')),
    XMLHttpRequest:class {
      open(){}
      setRequestHeader(name,id){assert.equal(name,'X-WebOS-Tool-Draft');this.id=id;}
      send(){sent.push(this.id);}
    }};
  bindToolDraft(win,s.abort.signal,()=>thread);
  const post={method:'POST'};
  win.fetch('api/agents/chat',post);
  win.fetch('https://elsewhere.invalid/ai-chat/api/agents/chat',post);
  win.fetch('api/agents/chat');
  const req=new win.XMLHttpRequest();
  req.open('POST','/ai-chat/api/agents/chat/Qwen');
  req.send();
  s.thread='draft/'+thread;
  await s.bridge.refresh();
  const [socket]=s.sockets;
  assert.equal(socket.url,'wss://desktop.invalid/ai-chat/webos-tools?draft='+thread);
  await socket.call({id:'saved',thread});
  await socket.call({id:'draft',thread:s.thread});
  assert.equal(socket.responses[0].result,null);
  assert.equal(socket.responses[1].result.id,'token');
  s.abort.abort();
  win.fetch('api/agents/chat',post);
  assert.deepEqual(sent,[thread,undefined,undefined,thread,undefined]);
});
