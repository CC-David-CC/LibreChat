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
    state.calls.push({action,request,signal:c.signal,navigation:c.navigationSignal,conversion:c.conversionConsent});
    if (state.review) return state.review(action,c);
    if (state.wait) await state.wait;
    if (state.audio && action==='list') return state.audio;
    if (state.audio && action==='execute' && c.conversionConsent===1) return {status:'prepared'};
    if (state.blank && request.explicitBlank && action==='execute') return state.blank;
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
  const bridge=browserToolBridge(host,ctx,()=>state.valid,()=>state.thread,msg=>state.notice=msg,()=>state.captureEditor?.());
  return Object.assign(state,{abort,bridge,host});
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

test('only a saved, matching, single-use Files offer can prepare a conversion',async t=>{
  for (const mode of ['success','early','wrong','args','draft','replay','thread','stop','pending','close','revision','offer','legacy',
                      'withdraw','unbound','stale','older-broker','superseded']) {
    const s=fixture(t);
    s.policy.applications=true;
    if(mode==='draft')s.thread='draft/'+thread;
    await s.bridge.refresh();
    const [socket]=s.sockets, turnId='c'.repeat(32);
    const list=crypto.randomUUID(),path='Audio/take.wav';
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(list+'\0'+path));
    const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    const commands=[{appId:'files',windowId:'2',id:'inspect-folder'},{appId:'files',windowId:'2',id:'review-convert'}];
    s.audio={id:list,commands,conversionConsent:mode==='legacy'?0:1,
      convertOffers:[{index:mode==='offer'?0:1,revision:5,digest}]};
    const epoch=101;
    const receipt={conversationId:thread,streamId:thread,status:'started',generationCreatedAt:epoch};
    const began=!['draft','unbound'].includes(mode)?s.bridge.starting():null;
    if(mode!=='early')began?.(receipt);
    const listingCall=socket.call({id:'catalog',thread:s.thread,request:{turn:turnId},
      conversionGeneration:mode==='older-broker'?undefined:mode==='stale'?epoch-1:epoch});
    if(mode==='early'){await turn();assert.deepEqual(socket.responses,[]);began(receipt);}
    await listingCall;
    const listing=socket.responses[0].result;
    if(mode==='older-broker'){
      assert.equal(listing.conversionWrapper,undefined);
      assert.equal(listing.commands[0].id,'inspect-folder');
      s.bridge.stop();
      continue;
    }
    if (['legacy','draft','offer','unbound','stale'].includes(mode)) {
      assert.equal(listing,null);
      s.bridge.stop();
      continue;
    }
    assert.equal(socket.responses[0].conversionGeneration,epoch);
    assert.equal(listing.conversionWrapper,1);
    assert.equal(s.calls[0].conversion,1);
    assert.ok(!JSON.stringify(listing).includes(path));
    const args={path,revision:5,format:'flac'};
    if(mode==='wrong')args.path='Audio/hidden.wav';
    if(mode==='revision')args.revision=6;
    if(mode==='args')args.name='overwrite.flac';
    const request={turn:turnId,id:list,index:1,args};
    let finish;
    if(['stop','close','withdraw','superseded'].includes(mode))s.wait=new Promise(resolve=>finish=resolve);
    const active=socket.call({id:'review',action:'execute',thread:mode==='thread'?'different':thread,request,
      conversionGeneration:epoch});
    const cancel=(type='cancel-convert',extra={})=>socket.call({id:'review',type,conversionGeneration:epoch,...extra});
    if(mode==='pending')await cancel();
    if(finish){
      while(s.calls.length<2)await turn();
      const signal=s.calls[1].signal;
      assert.notEqual(signal,s.calls[0].signal);
      await cancel('cancel-blank');
      await cancel('cancel-convert',{revision:'another'});
      await cancel('cancel-convert',{conversionGeneration:epoch-1});
      s.bridge.withdraw({conversationId:thread,generationCreatedAt:epoch-1});
      assert.equal(signal.aborted,false);
      if(mode==='stop')await cancel();
      else if(mode==='withdraw')s.bridge.withdraw({conversationId:thread,generationCreatedAt:epoch});
      else if(mode==='superseded')s.bridge.starting();
      else s.bridge.stop();
      assert.equal(signal.aborted,true);
      finish();
    }
    await active;
    if(mode==='withdraw')assert.deepEqual(socket.responses[1],{
      id:'review',result:null,conversionGeneration:epoch,reviewWithdrawn:true});
    if(mode==='replay')await socket.call({id:'another',action:'execute',request,conversionGeneration:epoch});
    if(['stop','pending','close','thread','superseded'].includes(mode))assert.equal(socket.responses.length,1,mode);
    if(['success','early','replay'].includes(mode)){
      assert.equal(s.calls.length,2);
      assert.deepEqual(socket.responses[1].result,{status:'prepared'});
      assert.equal(socket.responses[1].conversionGeneration,epoch);
      assert.ok(s.calls[1].signal.aborted);
    }else if(!finish)assert.equal(s.calls.length,1);
    s.bridge.stop();
  }
});

test('withdraw only the pending blank confirmation on the issuing socket',async t=>{
  const s=fixture(t);
  s.policy.applications=true;
  await s.bridge.refresh();
  const [socket]=s.sockets;
  const ask=(id,action='execute')=>socket.call({id,action,request:{turn:id,explicitBlank:'spreadsheet'}});
  const [listing,a,b,c]=['1','2','3','4'].map(x=>x.repeat(32));
  await ask(listing,'list');
  assert.equal(socket.responses[0].blankCancel,1);
  const lifetime=s.calls[0].signal;
  let finish;
  s.wait=new Promise(resolve=>{finish=resolve;});
  const first=ask(a),second=ask(b),other=socket.call({id:c,action:'execute'});
  await turn();
  const [one,two,normal]=s.calls.slice(1).map(call=>call.signal);
  assert.notEqual(one,two);
  assert.equal(normal,lifetime);
  const withdraw=(id,params={})=>socket.call({type:'cancel-blank',id,...params});
  await withdraw(a,{revision:'stale'});
  await withdraw(a,{thread:'other'});
  await withdraw(c);
  assert.ok(!one.aborted&&!two.aborted&&!normal.aborted);
  await withdraw(a);
  assert.ok(one.aborted&&!two.aborted&&!lifetime.aborted);
  finish();
  await Promise.all([first,second,other]);
  assert.deepEqual(socket.responses.map(x=>x.id),[listing,b,c]);
  await withdraw(b);
  await ask(a);
  assert.ok(two.aborted&&!lifetime.aborted);
  assert.equal(s.calls.length,4);
  assert.equal(socket.readyState,1);
  s.bridge.stop();
  assert.ok(two.aborted&&lifetime.aborted);
});

test('withdrawal during a permission check prevents a late blank dispatch',async t=>{
  const s=fixture(t);
  s.policy.applications=true;
  await s.bridge.refresh();
  const [socket]=s.sockets;
  const id='b'.repeat(32);
  const late=socket.call({id,action:'execute',request:{turn:id,explicitBlank:'document-editor'}});
  await socket.call({id,type:'cancel-blank'});
  await late;
  assert.deepEqual(s.calls,[]);
  assert.deepEqual(socket.responses,[]);
});

test('only a direct authenticated first save retains window focus, never an approval',async t=>{
  for (const app of ['spreadsheet','document-editor']) {
    for (const mode of ['saved','first','wrong','revision','off','missing','malformed','replayed','ambiguous',
      'closed','takeover','workspace','reconnect','signout','reload','unconfirmed','extra','before-reply','policy-event']) {
      const s=fixture(t);
      const draft='draft/'+crypto.randomUUID();
      const chat=s.host.w={id:2,app:'ai-chat',workspace:0,ownerSub:'local'};
      const editor={id:3,app,workspace:0,ownerSub:'local'};
      const desktop=s.host.desktop={active:3,current:0,windows:[chat,editor]};
      s.thread=mode==='saved'?thread:draft;
      s.policy.applications=true;
      await s.bridge.refresh();
      const [old]=s.sockets;
      s.blank={status:mode==='unconfirmed'?'other':'opened',appId:app,windowId:'3'};
      if (mode==='extra')s.blank.other=true;
      const execute={id:'1'.repeat(32),thread:s.thread,action:'execute',
        blankDestination:mode==='missing'?undefined:mode==='malformed'?'wrong':thread,
        request:{turn:'2'.repeat(32),explicitBlank:app}};
      let done;
      if (mode==='before-reply')s.wait=new Promise(resolve=>{done=resolve;});
      const pending=old.call(execute);
      await turn();
      const [{signal,navigation,request}]=s.calls;
      assert.ok(navigation && !navigation.aborted);
      assert.ok(!JSON.stringify(request).includes(thread));
      if (mode==='ambiguous')await old.call({...execute,id:'3'.repeat(32)});
      if (mode==='revision')s.policy.revision='changed';
      if (mode==='off')s.policy.applications=false;
      if (mode==='closed')desktop.windows.shift();
      if (mode==='takeover')desktop.active=9;
      if (mode==='workspace')desktop.current=1;
      if (mode==='signout')s.valid=false;
      if (mode==='reload')s.abort.abort();
      if (mode==='reconnect')old.close();
      if (mode!=='saved') {
        s.thread=mode==='wrong'?crypto.randomUUID():thread;
        await s.bridge.refresh(mode==='policy-event'?new Event('webos:assistant-tools-changed'):true);
      }
      done?.();
      await pending;
      assert.ok(signal.aborted,mode);
      assert.equal(navigation.aborted,!['saved','first','replayed'].includes(mode),mode);
      assert.ok(!JSON.stringify(old.responses).includes(thread));
      assert.equal(s.claims,undefined);
      await old.call(execute);
      assert.equal(s.calls.length,mode==='ambiguous'?2:1);
      if (!navigation.aborted) {
        const saved=s.sockets.at(-1);
        await saved.call({id:'4'.repeat(32),action:'list'});
        assert.ok(!navigation.aborted);
        s.thread=crypto.randomUUID();
        await s.bridge.refresh(true);
        s.thread=thread;
        await s.bridge.refresh(true);
        assert.ok(navigation.aborted);
      }
      s.bridge.stop();
    }
  }
});

test('guarded editor approvals follow saved generation Stop without changing other grants', async t=>{
  const s=fixture(t);
  s.policy.applications=true;
  await s.bridge.refresh();
  const [socket]=s.sockets;
  let epoch=10;
  const win={document:{baseURI:'https://desktop.invalid/ai-chat/'},fetch:async()=>Response.json({
    generationCreatedAt:epoch,status:'started',streamId:thread,conversationId:thread
  })};
  let settled;
  bindToolDraft(win,s.abort.signal,()=>undefined,{
    withdraw:s.bridge.withdraw,
    starting(){
      const accept=s.bridge.starting();
      let resolve;
      settled=new Promise(done=>{resolve=done;});
      return data=>{accept(data);resolve();};
    }
  });
  const start=async()=>{
    await win.fetch('api/agents/chat/Qwen',{method:'POST'});
    await settled;
  };
  const stop=(generationCreatedAt,conversationId=thread,url='api/agents/chat/abort')=>
    win.fetch(url,{method:'POST',body:JSON.stringify({conversationId,generationCreatedAt})});
  let guard,finish,valid=true;
  s.review=async(action,ctx)=>{
    guard=ctx.guardSignal;
    if(!guard)return 'ordinary';
    ctx.guardReady=()=>valid&&!guard.aborted;
    if(action==='list')return {id:'token',documentConsent:1,commands:[{appId:'image-editor',id:'inspect-size-v1',windowId:'2'}]};
    await new Promise(resolve=>{finish=resolve;});
    return 'dimensions';
  };
  await socket.call();
  assert.equal(socket.responses.at(-1).result,'ordinary');
  await start();
  await socket.call({id:'previous',reviewGeneration:epoch-1});
  assert.equal(socket.responses.at(-1).result,'ordinary');
  await socket.call({id:'2',reviewGeneration:epoch});
  assert.equal(socket.responses.at(-1).result.id,'token');
  const first=guard;
  const pending=socket.call({id:'3',action:'execute',reviewGeneration:epoch,request:{id:'token',index:0,turn:'a'.repeat(32)}});
  await turn();
  await stop(epoch,'other');
  await stop(epoch,thread,'https://other.invalid/ai-chat/api/agents/chat/abort');
  assert.equal(first.aborted,false);
  await stop(epoch);
  assert.equal(first.aborted,true);
  assert.equal(s.calls.at(-1).signal.aborted,false);
  finish();await pending;
  assert.equal(socket.responses.at(-1).reviewWithdrawn,true);
  assert.equal(socket.responses.at(-1).reviewGeneration,epoch);
  assert.equal(socket.responses.at(-1).result,null);
  await start();
  await socket.call({id:'same-epoch'});
  assert.equal(socket.responses.at(-1).result,'ordinary');
  epoch++;
  await start();
  await socket.call({id:'4',reviewGeneration:epoch});
  const second=guard;
  await stop(epoch-1);
  assert.ok(second!==first&&!second.aborted);
  const changed=socket.call({id:'5',action:'execute',reviewGeneration:epoch,request:{id:'token',index:0,turn:'a'.repeat(32)}});
  await turn();valid=false;finish();await changed;
  assert.equal(socket.responses.at(-1).result,null);
  valid=true;
  await socket.call({id:'6',request:{turn:'b'.repeat(32)}});
  assert.equal(socket.responses.at(-1).result,'ordinary');
  socket.close();
  assert.ok(second.aborted);
  await s.bridge.refresh();
  await s.sockets.at(-1).call();
  assert.equal(s.sockets.at(-1).responses.at(-1).result,'ordinary');
  const receipt=s.bridge.starting();
  await stop(epoch);
  receipt({status:'started',streamId:thread,conversationId:thread,generationCreatedAt:epoch});
  await s.sockets.at(-1).call({id:'7'});
  assert.equal(s.sockets.at(-1).responses.at(-1).result,'ordinary');
});

test('CAD change requires an opaque inspection on the same live target and a newer authenticated generation',async t=>{
  const s=fixture(t);
  s.policy.applications=true;
  await s.bridge.refresh();
  const [socket]=s.sockets;
  let epoch=0,serial=0,cleared=0,live=true,applied=0;
  const rpc=async(action,index,inspection)=>{
    const id=String(++serial);
    const request={turn:'d'.repeat(32),...(action==='execute'?{index,id:'snapshot',args:{revision:8}}:{})};
    await socket.call({action,id,reviewInspection:inspection,request,reviewGeneration:epoch});
    return socket.responses.at(-1);
  };
  const start=async()=>{
    s.bridge.starting()({conversationId:thread,streamId:thread,status:'started',generationCreatedAt:++epoch});
    return rpc('list');
  };
  s.review=async(action,context)=>{
    if(!context.guardSignal)return null;
    context.guardReady=()=>!context.guardSignal.aborted;
    if(action==='list'){
      context.modelOffers=live?[1]:[];
      return {id:'snapshot',documentConsent:1,commands:['inspect-model-v2','set-parameters-v2']
        .map(id=>({id,windowId:'2',appId:'replicad'}))};
    }
    if(epoch%2===0){applied++;return {revision:9};}
    context.clearModelReview=()=>cleared++;
    return {revision:8};
  };
  for(const mode of ['changed','stop','wrong','approved']){
    assert.equal((await start()).reviewSet,undefined);
    const read=await rpc('execute',0);
    if(mode==='stop')s.bridge.withdraw({conversationId:thread,generationCreatedAt:epoch});
    live=mode!=='changed';
    const list=await start();
    if(mode==='stop'||mode==='changed')assert.equal(list.reviewSet,undefined);
    else assert.deepEqual(list.reviewSet,{index:1,inspection:read.id});
    const result=await rpc('execute',1,mode==='wrong'?'bad':read.id);
    if(mode==='approved')assert.equal(result.result.revision,9);
    else assert.equal(result.result,null);
    assert.equal((await rpc('execute',1,read.id)).result,null);
  }
  assert.equal(applied,1);
  assert.equal(cleared,3);
});

async function craftBridge(t){
  const s=fixture(t);
  s.policy.applications=true;
  await s.bridge.refresh();
  const socket=s.sockets[0],seen=[];
  let serial=0,epoch=0;
  const target={id:'22',valid:true};
  s.review=async(action,context)=>{
    if(!context.guardSignal || context.guardSignal.aborted)return null;
    const windowId=target.id;
    if(!target.legacy)context.guardReady=()=>target.valid && target.id===windowId && !context.guardSignal.aborted;
    if(action==='list'){
      target.signal=context.guardSignal;
      if(target.program)return {id:crypto.randomUUID(),documentConsent:1,craftConsent:1,
        programConsent:target.permission,...(target.live&&{craftLive:target.indices??[0,1]}),
        commands:target.program.map((id,i)=>({id,appId:target.app,windowId:i&&target.second||windowId}))};
      return {id:crypto.randomUUID(),documentConsent:1,craftConsent:target.consent??1,
        ...(target.live && {craftLive:[1,3]}),commands:[
          {appId:'calculator',id:'calculate',windowId:'1'},
          {appId:'gridcraft',id:'grid-set-cell',windowId},
          {appId:'gridcraft',id:'pdf-rotate-page',windowId},
          {appId:'gridcraft',id:'grid-select-cells',windowId}
        ]};
    }
    if(context.guardSignal!==target.signal)return null;
    seen.push(s.calls.at(-1).request);
    if(target.wait)await target.wait;
    return {status:'edited'};
  };
  function begin(stopEarly=false){
    const generation=++epoch,turnId=crypto.randomUUID().replaceAll('-','');
    const started=s.bridge.starting();
    const stop=()=>s.bridge.withdraw({conversationId:thread,generationCreatedAt:generation});
    if(stopEarly)stop();
    started({conversationId:thread,streamId:thread,status:'started',generationCreatedAt:generation});
    async function rpc(action,fields={},extra={}){
      const id=String(++serial);
      await socket.call({id,action,reviewGeneration:generation,request:{turn:turnId,...fields},...extra});
      return socket.responses.find(reply=>reply.id===id);
    }
    return {stop,generation,turnId,rpc};
  }
  return {s,socket,seen,target,begin};
}

test('program input is bound to one live window, generation and permission',async t=>{
  const {target,seen,begin}=await craftBridge(t);
  for(const [app,program,field] of [
    ['notebook',['notebook-write','notebook-read'],'source'],
    ['terminal-arm64',['terminal-send','terminal-read'],'text']
  ]){
    for(const change of [{permission:undefined},{permission:true},{live:false},{indices:[1,1]},
                          {second:'77'},{app:'terminal'},{app:'linux-x11-arm64'}]){
      Object.assign(target,{app,program,permission:1,live:true,indices:undefined,second:undefined},change);
      const {rpc}=begin(),list=await rpc('list');
      assert.equal(list?.result?.craftWrapper,undefined);
      assert.equal((await rpc('execute',{id:list.result.id,index:0,args:{[field]:'hello'}}))?.result,null);
    }
    Object.assign(target,{app,program,permission:1,live:true,indices:undefined,second:undefined});
    const {rpc,turnId}=begin(),list=await rpc('list');
    assert.equal(list.result.craftWrapper,turnId);
    const value=field==='text'?'🍐'.repeat(8000):'print(42)';
    const request={id:list.result.id,index:0,args:{[field]:value}};
    assert.ok((await rpc('execute',request)).result);
    assert.deepEqual(seen.at(-1),{turn:turnId,...request});
    assert.equal((await rpc('execute',{...request,index:1,args:{}})).result,null);
    const pending=begin(),listed=await pending.rpc('list');
    pending.stop();
    assert.equal((await pending.rpc('execute',{...request,id:listed.result.id,args:{[field]:'hello'}}))?.result,null);
  }
  assert.equal(seen.length,2);
});

test('an early editor list waits for this saved POST receipt, even when the agent starts first',async t=>{
  const {s,socket,target,seen}=await craftBridge(t);
  target.live=true;
  const receipt=Promise.withResolvers();
  const win={document:{baseURI:'https://desktop.invalid/ai-chat/'},fetch:async()=>({
    ok:true,headers:new Headers({'Content-Type':'application/json'}),clone:()=>({json:()=>receipt.promise})
  })};
  bindToolDraft(win,s.abort.signal,()=>undefined,s.bridge);
  await win.fetch('api/agents/chat/Qwen',{method:'POST'});
  const reviewGeneration=63;
  const list=socket.call({reviewGeneration});
  await turn();
  assert.equal(s.calls.length,0);
  assert.deepEqual(socket.responses,[]);
  receipt.resolve({conversationId:thread,streamId:thread,status:'started',generationCreatedAt:reviewGeneration});
  await list;
  const [reply]=socket.responses;
  assert.equal(reply.reviewGeneration,reviewGeneration);
  assert.equal(reply.result.craftWrapper,'a'.repeat(32));
  const request={turn:'a'.repeat(32),id:reply.result.id,index:1,args:{cell:'A1',input:'Orange'}};
  await socket.call({id:'2',action:'execute',reviewGeneration,request});
  assert.deepEqual(seen,[request]);
});

test('a list cannot gain editor access from a late, stopped or unrelated start receipt',async t=>{
  for(const cause of ['stop','next','navigate','revoke','wrong epoch','wrong thread','malformed','reselect','timeout']){
    const {s,socket,target,seen}=await craftBridge(t);
    target.live=true;
    s.captureEditor=()=>{
      const chosen=target.id;
      return ()=>target.id===chosen;
    };
    const review=s.review;
    s.review=(action,ctx)=>ctx.editorRequest?.()?review(action,ctx):null;
    const reviewGeneration=45;
    const began=s.bridge.starting();
    const list=socket.call({reviewGeneration});
    await turn();
    assert.equal(s.calls.length,0,cause);
    if(cause==='stop')s.bridge.withdraw({conversationId:thread,generationCreatedAt:reviewGeneration});
    if(cause==='next')s.bridge.starting();
    if(cause==='navigate'){s.thread=crypto.randomUUID();await s.bridge.refresh();}
    if(cause==='revoke')s.policy.revision='new';
    if(cause==='reselect')target.id='25';
    if(cause==='timeout')await list;
    began({conversationId:cause==='wrong thread'?crypto.randomUUID():thread,streamId:thread,
      status:cause==='malformed'?'invalid':'started',generationCreatedAt:reviewGeneration+(cause==='wrong epoch'?1:0)});
    await list;
    if(cause==='navigate')assert.deepEqual(socket.responses,[]);
    else assert.deepEqual(socket.responses,[{id:'1',result:null}],cause);
    if(cause!=='reselect')assert.equal(s.calls.length,0,cause);
    assert.deepEqual(seen,[]);
    s.abort.abort();
  }
});

test('AI Chat allows one exact Craft command per foreground generation even in a live editing session',async t=>{
  const {seen,target,begin}=await craftBridge(t);
  let previous;
  for(const live of [false,true,true]){
    target.live=live;
    const {rpc,generation,turnId}=begin();
    const list=await rpc('list');
    assert.equal(list.reviewGeneration,generation);
    assert.equal(list.result.craftWrapper,turnId);
    assert.deepEqual(list.result.craftLive,live?[1,3]:undefined);
    assert.equal(list.result.commands[1].windowId,'22');
    assert.equal(list.result.commands[1].id,'grid-set-cell');
    const request={id:list.result.id,index:1,args:{cell:'A1',input:'Orange'}};
    for(const changes of [{id:previous??'other'},{turn:'b'.repeat(32)},{index:2},{index:99}])
      assert.equal((await rpc('execute',{...request,...changes})).result,null);
    previous=request.id;
    assert.equal((await rpc('execute',request,{reviewGeneration:undefined})).result,null);
    assert.equal((await rpc('execute',request,{reviewGeneration:generation-1})).result,null);
    const answer=await rpc('execute',request);
    assert.equal(answer.reviewGeneration,generation);
    assert.deepEqual(answer.result,{status:'edited'});
    assert.deepEqual(seen.at(-1),{turn:turnId,...request});
    assert.equal((await rpc('execute',request)).result,null);
    assert.equal((await rpc('execute',{...request,index:3,args:{range:'A1'}})).result,null);
    assert.equal((await rpc('list')).result,null);
  }
  assert.equal(seen.length,3);
});

test('Craft handshake needs a current unwithdrawn generation, Desktop guard and consent before listing',async t=>{
  const {target,seen,begin}=await craftBridge(t);
  for(const cause of ['early','stop','missing','old','no-consent']){
    target.live=true;
    target.legacy=cause==='old';
    target.consent=cause==='no-consent'?0:1;
    const {rpc,stop}=begin(cause==='early');
    if(cause==='stop')stop();
    const extra=cause==='missing'?{reviewGeneration:undefined}:{};
    const response=await rpc('list',{},extra);
    assert.equal(response?.result?.craftWrapper,undefined,cause);
    const request={id:response?.result?.id??'missing',index:1,args:{cell:'B1',input:'Papaya'}};
    assert.equal((await rpc('execute',request))?.result,null,cause);
  }
  assert.deepEqual(seen,[]);
});

test('Craft reply cannot cross Stop, file replacement, revocation, navigation or a new generation',async t=>{
  for(const cause of ['stop','replacement','revoke','navigation','next','cancel']){
    const {s,socket,target,seen,begin}=await craftBridge(t);
    target.live=true;
    const {rpc,generation,stop}=begin();
    const list=await rpc('list');
    const request={index:1,id:list.result.id,args:{cell:'A1',input:'Orange'}};
    const pending=Promise.withResolvers();
    target.wait=pending.promise;
    const active=rpc('execute',request);
    await turn();
    assert.equal(seen.length,1);
    assert.equal((await rpc('execute',request)).result,null);
    if(cause==='stop')stop();
    if(cause==='next')begin();
    if(cause==='replacement')target.id='23';
    if(cause==='revoke')s.policy.revision='changed';
    if(cause==='navigation'){s.thread=crypto.randomUUID();await s.bridge.refresh();}
    if(cause==='cancel'){
      await socket.call({id:'2',type:'cancel-review',reviewGeneration:generation+1});
      assert.equal(target.signal.aborted,false);
      await socket.call({id:'2',type:'cancel-review',reviewGeneration:generation});
    }
    pending.resolve();
    const response=await active;
    if(cause==='navigation')assert.equal(response,undefined);
    else assert.equal(response?.result,null,cause);
    if(cause==='stop')assert.equal(response.reviewWithdrawn,true);
    if(!['replacement','revoke'].includes(cause))assert.equal(target.signal.aborted,true);
    assert.equal(seen.length,1);
    s.abort.abort();
  }
});
