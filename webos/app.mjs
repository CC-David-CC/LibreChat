const craftCommands = Object.freeze({
  wordcraft: ['read-document', 'insert-text', 'format-selection', 'select-text', 'move-cursor', 'word-history'],
  gridcraft: ['grid-read-cells', 'grid-set-cell', 'grid-set-cells', 'grid-format-cells', 'grid-select-cells', 'grid-history'],
  pdfcraft: ['pdf-inspect-pages', 'pdf-go-to-page', 'pdf-rotate-page', 'pdf-history'],
  notebook: ['notebook-read', 'notebook-write', 'notebook-run', 'notebook-output'],
  'terminal-arm64': ['terminal-send', 'terminal-read']
});
const isCraftCommand = item => Object.hasOwn(craftCommands,item?.appId) && craftCommands[item.appId].includes(item.id);
function scopedCraft(item, index, result) {
  if (result.craftConsent !== 1 || !isCraftCommand(item)) return false;
  if (item.appId !== 'notebook' && item.appId !== 'terminal-arm64') return true;
  const live = result.craftLive;
  return result.programConsent === 1 && Array.isArray(live) && live.includes(index) &&
    live.length <= craftCommands[item.appId].length && new Set(live).size === live.length &&
    live.every(i => Number.isInteger(i) && isCraftCommand(result.commands[i]) &&
      result.commands[i].appId === item.appId && result.commands[i].windowId === item.windowId);
}

function meterPanel(frame,host,current){
  const price=document.createElement('details');
  price.style.cssText='display:block;padding:5px 10px;background:var(--desktop-raised);font-size:13px;max-height:35vh;overflow:auto';
  const summary=document.createElement('summary');
  summary.style.cursor='pointer';
  const receipt=document.createElement('div'), rates=document.createElement('div');
  const line=(el,value)=>{const p=document.createElement('div');p.style.margin='6px 0';p.textContent=value;el.append(p)};
  price.append(summary,receipt,rates);
  summary.textContent='Metered in CC · Token prices and receipts';
  let last='',lastCheck=0,loading=false,available=false;
  const chat=()=>frame.contentWindow?.location.pathname.match(/^\/ai-chat\/c\/([a-f0-9-]{36})$/)?.[1]||'';
  const labels=items=>items.map(n=>(n??0).toLocaleString()).join(' / ');
  const get=async path=>{
    const r=await fetch('/ai-chat/webos-'+path,{cache:'no-store',signal:host.signal});
    if(!r.ok) throw Error();
    return r.json();
  };
  async function refresh(force=false){
    if(!current()||loading||!frame.isConnected)return;
    const id=chat();
    if(id!==last){
      last=id;lastCheck=0;receipt.replaceChildren();
      summary.textContent='Metered in CC · Token prices and receipts';
    }
    if(!force&&Date.now()-lastCheck<6000)return;
    lastCheck=Date.now();loading=true;
    try {
      if(!available) {
        const prices=await get('rates');
        rates.replaceChildren();
        line(rates,'CC per 1,000 tokens · Resident / RAM / disk / fresh input / output');
        for(const [group,r] of Object.entries(prices))line(rates,group+'  ·  '+labels([r.resident,r.ram,r.disk,r.input,r.output]));
        line(rates,'Auto uses the selected GPU rate. Credit is reserved for the token limit, then settled on actual usage. Compaction and partial work on cancellation can also cost CC.');
        available=true;
      }
      if(!id)return;
      const rows=await get('receipts?id='+id);
      if(!current()||id!==chat())return;
      receipt.replaceChildren();
      const total=rows.reduce((a,r)=>a+(r.pending?0:r.cc),0);
      const heading=rows.length===100?'Last 100 requests':'Chat';
      summary.textContent=rows.length?heading+' · '+total.toLocaleString()+' CC'+(rows.some(r=>r.pending)?' · Pending':'')+' · Receipts and rates':'Metered in CC · Token prices and receipts';
      if(rows.length)line(receipt,'Tokens · Resident / RAM / disk / fresh input / output');
      for(const r of rows)line(receipt,(r.pending?'Pending':r.cc.toLocaleString()+' CC · '+r.status)+' · '+r.grp+' · '+labels([r.resident,r.host_ram,r.local_disk,r.evaluated,r.accepted]));
    } catch {summary.textContent='Metered in CC · Pricing or receipts unavailable';}
    finally {loading=false;}
  }
  const timer=setInterval(()=>refresh(),1200);
  host.signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
  price.ontoggle=()=>{if(price.open)refresh(true)};
  return price;
}
const controlHeight = globalThis.matchMedia?.('(any-pointer: coarse)')?.matches ? '44px' : '28px';
const startPath = '/ai-chat/c/new';

// A slow or empty LibreChat shell is not evidence of failure. Only the
// gateway's plain-text error on the initial GET offers a manual retry.
function watchLaunch(frame, signal, valid, connect) {
  let observer, notice;
  let initial = true;
  function loaded() {
    if (!valid()) return;
    const doc = frame.contentDocument;
    if (doc?.URL === 'about:blank') return;
    observer?.disconnect();
    notice?.remove();
    notice = undefined;
    frame.hidden = false;
    const canRetry = initial;
    initial = false;
    if (!doc || new URL(doc.URL).origin !== location.origin) return;
    const unavailable = () => doc.URL === location.origin + startPath &&
      doc.contentType === 'text/plain' && doc.body?.textContent.trim() === 'AI Chat is unavailable.';
    if (canRetry && unavailable()) {
      notice = document.createElement('div');
      notice.style.cssText = 'padding:1rem';
      const message = document.createElement('p');
      message.setAttribute('role','status');
      message.textContent = 'AI Chat is unavailable. Retrying opens the chat without sending a message.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry';
      retry.style.minHeight = controlHeight;
      retry.onclick = () => {
        if (retry.disabled || !valid() || frame.contentDocument !== doc || !unavailable()) return;
        retry.disabled = true;
        message.textContent = 'Opening AI Chat…';
        initial = true;
        frame.src = startPath;
      };
      notice.append(message, retry);
      frame.hidden = true;
      frame.before(notice);
      return;
    }
    if (doc.contentType !== 'text/html' || !doc.documentElement) return;
    function checkComposer() {
      if (!valid() || frame.contentDocument !== doc) return;
      const input = doc.querySelector('[data-testid="text-input"]');
      if (!input || input.disabled || input.readOnly || input.getAttribute('aria-disabled') === 'true') return;
      observer.disconnect();
      frame.removeEventListener('load', loaded);
      connect();
    }
    observer = new MutationObserver(checkComposer);
    observer.observe(doc.documentElement, {childList:true, subtree:true, attributes:true,
      attributeFilter:['data-testid','disabled','readonly','aria-disabled']});
    checkComposer();
  }
  frame.addEventListener('load',loaded,{signal});
  signal.addEventListener('abort',()=>observer?.disconnect(),{once:true});
}

// The file broker lists only the user's chosen notebook. The person selects
// explicit pages before any page text is shared with the chat.
export async function selectNotePages(host, pages, signal) {
  if (!Array.isArray(pages) || !pages.length) throw Error('This notebook has no shareable pages.');
  if (pages.length > 1000 || pages.some(p => typeof p !== 'string' || p.length > 2048))
    throw Error('This notebook has too many pages to display here.');
  const listing = pages.map((page, index) => `${index + 1}. ${page.replace(/^NoteCraft\//, '').replace(/\/index\.(md|html)$/, '')}`).join('\n');
  const answer = await host.ui.prompt('Choose up to 12 page numbers, separated by commas. Only these pages will be shared.\n\n' + listing,
    {title:'Share NoteCraft pages', signal});
  if (answer == null) return null;
  const input = answer.trim();
  if (!/^\d+(\s*,\s*\d+)*$/.test(input)) throw Error('Enter page numbers separated by commas.');
  const indices = input.split(',').map(value => Number(value.trim()));
  if (indices.length > 12 || new Set(indices).size !== indices.length ||
      indices.some(index => !Number.isSafeInteger(index) || index < 1 || index > pages.length))
    throw Error('Choose up to 12 distinct page numbers from the list.');
  return indices.map(index => pages[index-1]);
}

function conversationFiles(host, frame, ctx, owner, valid, status, clearContext, bar) {
  const sidebar = bar?.sources;
  const panel = document.createElement(sidebar ? 'div' : 'details');
  const summary = document.createElement('summary');
  const rows = document.createElement('div');
  const add = document.createElement('button');
  summary.textContent = 'Files in this chat';
  add.textContent = 'Add from My Files';
  summary.style.lineHeight = controlHeight;
  add.type = 'button';
  if (sidebar) {
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Files in this chat');
    panel.style.cssText = 'min-width:0;overflow-wrap:anywhere';
    add.style.cssText = 'width:100%;box-sizing:border-box;color:var(--chat-accent);background:var(--chat-tint);font-weight:600';
    panel.append(add, rows);
    sidebar.append(panel);
  } else {
    panel.append(summary, add, rows);
    panel.style.cssText = 'padding:0.4rem 0.75rem;max-height:32vh;overflow:auto';
  }
  add.style.minHeight = controlHeight;
  let thread;
  let draft;
  let displayedPath;
  let serial = 0;
  let writing = 0, listing = 0, fileError;
  let excerpt, viewGeneration = 0, scope = 0, attached;
  let view = new AbortController();
  const viewSignal = () => AbortSignal.any([host.signal,view.signal]);
  function leaveScope(promote=false) {
    ++scope;
    view.abort();
    view = new AbortController();
    dismiss();
    clearContext?.(promote);
  }
  function dismiss() {
    ++viewGeneration;
    excerpt?.remove();
    excerpt = undefined;
  }
  const request = (operation, data = {}) => ctx.files.request(operation, {resource:'ai-chat',thread,...data});
  function route() {
    return frame.contentWindow?.location.pathname.match(/^\/ai-chat\/c\/(new|[a-f0-9-]{36})\/?$/i)?.[1];
  }
  function active(key) {
    return !!key && valid() && !!attached?.documentElement && attached === frame.contentDocument &&
      key === thread && route() === displayedPath;
  }
  function hint(text) {
    const note = document.createElement('p');
    note.style.cssText = 'color:var(--chat-muted);margin:.5rem 0 0;line-height:1.4';
    note.textContent = text;
    rows.replaceChildren(note);
  }
  // A route change retires the UI, but cannot withdraw an already submitted
  // grant. Revisiting that chat must wait for the write and read its own list.
  const pendingWrites = new Set();
  function pendingFor(key, exceptPause=false) {
    for (const write of pendingWrites) {
      if (write.target === key.toLowerCase() && !(exceptPause && write.pause)) return true;
    }
    return false;
  }
  async function change(operation, data, generation) {
    const write = {target:thread.toLowerCase(), pause:operation === 'pause-chat-files'};
    pendingWrites.add(write);
    try {
      return await request(operation,data);
    } finally {
      pendingWrites.delete(write);
      if (generation !== serial && active(thread) && thread.toLowerCase() === write.target &&
          !pendingFor(thread) && !writing) {
        void update();
      }
    }
  }
  function waitForChanges() {
    add.disabled = true;
    bar?.setSourceCount?.(null,'checking');
    rows.setAttribute('aria-busy','true');
    hint('Waiting for file access to update…');
  }
  function show(files) {
    const shown = scope;
    const readable = files.filter(file => file.mode === 'read' || file.mode === 'edit').length;
    bar?.setSourceCount?.(readable, readable < files.length ? 'shared' : undefined);
    summary.textContent = 'Files in this chat ('+files.length+')';
    const focused = rows.contains(document.activeElement) ? document.activeElement.dataset : null;
    rows.replaceChildren();
    if (sidebar && !files.length) hint('No files shared. Add a document or select pages from a NoteCraft notebook.');
    for (const file of files) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;padding:.25rem 0';
      const title = document.createElement('span');
      title.textContent = file.path;
      title.style.overflowWrap = 'anywhere';
      row.setAttribute('role','group');
      row.setAttribute('aria-label',file.path);
      row.append(title);
      if (file.notePages?.length) {
        const pages = document.createElement('span');
        pages.textContent = 'Selected notebook pages: ' + file.notePages.map(p => p.replace(/^NoteCraft\//, '').replace(/\/index\.(md|html)$/, '')).join(', ');
        pages.style.cssText = 'width:100%;overflow-wrap:anywhere';
        row.append(pages);
      }
      if (sidebar) {
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:.3rem;border-top:1px solid var(--chat-line);margin-top:.65rem;padding-top:.65rem';
        title.style.cssText = 'width:100%;min-width:0;overflow-wrap:anywhere;font-weight:600';
        title.setAttribute('dir', 'auto');
        const permission = document.createElement('span');
        permission.style.cssText = 'width:100%;color:var(--chat-muted);margin-bottom:.25rem';
        permission.textContent = file.mode === 'edit' ? 'Read and edit' : file.mode === 'read' ? 'Read only' : 'Paused';
        row.append(permission);
      }
      for (const [label,mode,on] of [
        ['Read',file.mode==='off'?'read':'off',file.mode!=='off'],
        ['Edit',file.mode==='edit'?'read':'edit',file.mode==='edit'],
        ['Remove from chat','remove',null],
      ]) {
        if (label === 'Edit' && file.notePages?.length) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        if (sidebar) {
          button.style.cssText = 'flex:1 1 auto;min-width:0;padding:.3rem .45rem;white-space:normal';
          if (label === 'Read') {
            button.textContent = on ? 'Pause' : 'Resume';
            button.title = on ? 'Pause reading and editing' : 'Resume read-only access';
          } else if (label === 'Edit') {
            button.setAttribute('aria-pressed', String(on));
            button.title = on ? 'Switch to read only' : 'Allow reading and editing';
            if (on) button.style.background = 'var(--chat-tint)';
          } else {
            button.textContent = 'Remove';
            button.title = 'Remove from this chat only';
          }
        } else if (on !== null) {
          button.setAttribute('aria-pressed',String(on));
          const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
          svg.setAttribute('viewBox','0 0 24 24');
          svg.setAttribute('width','16'); svg.setAttribute('height','16');
          svg.setAttribute('aria-hidden','true');
          const icon = document.createElementNS(svg.namespaceURI,'path');
          icon.setAttribute('d', label === 'Read'
            ? 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm13 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0z'
            : 'M3 17.5V21h3.5L20 7.5 16.5 4 3 17.5zm11-11 3.5 3.5');
          icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');
          icon.setAttribute('stroke-width','2');
          svg.append(icon);
          button.prepend(svg);
          button.style.cssText = 'display:inline-flex;align-items:center;gap:.3rem;padding:.35rem .6rem';
          if (on) {
            button.style.background = '#254a60';
            button.style.color = 'white';
          } else {
            button.style.background = '#414449';
            button.style.color = '#dedede';
          }
        }
        button.dataset.fileId = file.fileId;
        button.dataset.permission = label;
        button.style.minHeight = controlHeight;
        button.onclick = async () => {
          const key = thread;
          if (!active(key) || writing || shown !== scope || !rows.contains(row)) return;
          if (mode === 'remove' && !await host.ui.confirm(
            'Your file stays in My Files. Earlier messages may still contain text from it.',
            {title:'Remove from chat?',confirmLabel:'Remove from chat',signal:viewSignal()})) return;
          if (!active(key) || shown !== scope || !rows.contains(row)) return;
          await update('change-chat-access',{fileId:file.fileId,mode}, {
            remove:'File removed from this chat.',off:'Read and edit are off.',read:'Chat can read this file. Editing is off.',edit:'Chat can read and edit this file.'
          }[mode]);
        };
        row.append(button);
      }
      rows.append(row);
    }
    if (focused) {
      const next = [...rows.querySelectorAll('button')].find(b =>
        b.dataset.fileId === focused.fileId && b.dataset.permission === focused.permission);
      (next || add).focus();
    }
  }
  async function update(operation='list-chat-files',data={},notice='') {
    const key = thread;
    if (!key || !active(key)) return;
    // Opening a panel also requests its list. A list started before a
    // share completes can be empty and must not supersede the grant.
    const mutation = operation !== 'list-chat-files';
    if (writing) return;
    if (pendingFor(key)) return waitForChanges();
    add.disabled = false;
    if (mutation) dismiss();
    const generation = ++serial;
    listing = mutation ? 0 : generation;
    if (mutation) writing = generation;
    bar?.setSourceCount?.(null,'checking');
    if (sidebar) {
      rows.setAttribute('aria-busy', 'true');
      if (!rows.textContent) hint('Checking file access…');
    }
    try {
      const result = await (mutation ? change(operation,data,generation) : request(operation,data));
      if (active(key) && generation === serial) {
        show(result.files);
        if (draft && operation === 'share-chat-file') {
          frame.contentDocument.documentElement.dataset.webosFileDraft = draft;
        }
        if (notice || status.textContent === fileError) status.textContent = notice;
        fileError = undefined;
      }
    } catch (error) {
      if (active(key) && generation === serial) {
        bar?.setSourceCount?.(null);
        status.textContent = error.message || 'Your files could not be loaded.';
        if (sidebar) {
          fileError = status.textContent;
          hint('File access could not be confirmed.');
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.textContent = 'Check files again';
          retry.style.minHeight = controlHeight;
          retry.onclick = () => {
            if (generation !== serial || !active(key)) return;
            status.textContent = '';
            rows.replaceChildren();
            return update();
          };
          rows.append(retry);
        }
      }
    } finally {
      if (listing === generation) listing = 0;
      if (generation === serial) rows.setAttribute('aria-busy', 'false');
      if (writing === generation) writing = 0;
    }
  }
  function sync() {
    const available = valid() && !!attached?.documentElement && attached === frame.contentDocument;
    const path = available ? route() : undefined;
    if (path === displayedPath && panel.hidden === !available) return;
    // A same-document save is only an opportunity to ask the broker. Reload,
    // branch changes and subsequent navigation always start empty.
    leaveScope(available && displayedPath === 'new' && !!path && path !== 'new');
    panel.hidden = !available;
    ++serial;
    writing = listing = 0;
    fileError = undefined;
    displayedPath = path;
    rows.replaceChildren();
    status.textContent = '';
    summary.textContent = 'Files in this chat';
    draft = path === 'new' ? crypto.randomUUID() : undefined;
    thread = draft ? 'draft/'+draft : path;
    // A reload can expose a provisional Document before it has an HTML root.
    delete frame.contentDocument?.documentElement?.dataset.webosFileDraft;
    add.disabled = !thread;
    if (sidebar) rows.setAttribute('aria-busy', 'false');
    const pending = host.w?.recordContext?.askAIChat;
    if (draft && pending?.owner === owner && active(thread)) {
      delete host.w.recordContext.askAIChat;
      if (!sidebar) panel.open = true;
      void update('share-chat-file', {path:pending.path.slice(1), expectedDigest:pending.digest},
        'Read only. Enter a question to send.');
      bar?.contextReady?.();
      if (sidebar) bar.openMenu?.();
      return;
    }
    if (draft && sidebar) show([]);
    if (thread && !draft) void update();
    if (active(thread)) bar?.contextReady?.();
  }
  add.onclick = async () => {
    sync();
    const key = thread;
    if (!active(key) || writing || pendingFor(key)) return;
    const picked = scope;
    try {
      const path = await host.storage.pickAccountFile({extensions:['.docx','.txt','.md','.notecraft'],signal:viewSignal()});
      if (!path || !active(key) || picked !== scope) return;
      if (path.toLowerCase().endsWith('.notecraft')) {
        const offered = await request('list-chat-note-pages',{path:path.slice(1)});
        if (!active(key) || picked !== scope) return;
        const notePages = await selectNotePages(host,offered.pages,viewSignal());
        if (!notePages || !active(key) || picked !== scope) return;
        await update('share-chat-file',{path:path.slice(1),expectedDigest:offered.digest,notePages},'Selected notebook pages added to this chat.');
      } else {
        await update('share-chat-file',{path:path.slice(1)},'File added to this chat.');
      }
    } catch (error) { if (picked === scope && active(key)) status.textContent = error.message; }
  };
  function attach() {
    const doc = frame.contentDocument;
    if (doc === attached) return;
    attached = doc;
    displayedPath = null;
    sync();
    if (!doc) return;
    // Observe same-document route changes synchronously, including A to B to A.
    const win = frame.contentWindow;
    win.navigation?.addEventListener('currententrychange',sync,{signal:host.signal});
    win.addEventListener?.('popstate',sync,{signal:host.signal});
    doc.addEventListener('webos:change-branch', async event => {
      event.preventDefault();
      if (doc !== frame.contentDocument) return;
      sync();
      const key = thread;
      // Two branch requests both pause access. Never cross an unresolved grant.
      if (!active(key) || writing || pendingFor(key,true)) return;
      leaveScope();
      const pausedScope = scope;
      const generation = ++serial;
      writing = generation;
      listing = 0;
      bar?.setSourceCount?.(null,'checking');
      if (sidebar) {
        rows.setAttribute('aria-busy', 'false');
        hint('Pausing file access…');
      }
      try {
        const result = await change('pause-chat-files',{},generation);
        if (!active(key) || generation !== serial) return;
        if (result.files.some(file => file.mode !== 'off')) throw Error('File access still active.');
        if (pendingFor(key)) waitForChanges();
        else show(result.files);
        status.textContent = 'File access paused after switching branches. Review files before sharing again.';
        event.detail.resume();
      } catch {
        if (active(key) && generation === serial) {
          writing = 0;
          rows.replaceChildren();
          summary.textContent = 'Files in this chat';
          status.textContent = 'Could not pause file access. Review the files and try switching again.';
          await update();
        }
      } finally {
        if (writing === generation) writing = 0;
        if (pausedScope === scope && active(key) && !writing) bar?.contextReady?.();
      }
    },{signal:host.signal});
    doc.addEventListener('click',async event => {
      if (doc !== frame.contentDocument) return;
      const link = event.target.closest?.('a[href]');
      if (!link) return;
      const url = new URL(link.href);
      const citation = url.origin === location.origin && url.pathname.match(/^\/ai-chat\/webos-source\/([a-f0-9]{24})$/);
      if (citation) {
        event.preventDefault();
        event.stopImmediatePropagation();
        sync();
        const key = thread;
        if (!active(key) || writing || pendingFor(key)) return;
        dismiss();
        const generation = viewGeneration;
        try {
          const source = await request('open-chat-source',{label:citation[1]});
          if (!active(key) || viewGeneration !== generation || !link.isConnected ||
              frame.contentDocument !== doc || link.href !== url.href) return;
          const dialog = document.createElement('dialog');
          const close = document.createElement('button');
          close.textContent = 'Close';
          close.onclick = () => dialog.close();
          dialog.style.cssText='max-width:min(36rem,90vw);white-space:pre-wrap;overflow-wrap:anywhere';
          dialog.textContent = source.name+' · line '+source.line+'\n\n'+source.text+'\n\n';
          dialog.append(close);
          excerpt = dialog;
          dialog.onclose = () => {
            if (excerpt === dialog) excerpt = undefined;
            dialog.remove();
          };
          document.body.append(dialog);
          dialog.showModal();
        } catch { if (generation === viewGeneration && active(key)) status.textContent = 'This source changed or is no longer shared.'; }
        return;
      }
      const match = url.origin === location.origin && url.pathname.match(/^\/ai-chat\/webos-report\/([a-f0-9-]{36})$/i);
      if (!match) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      sync();
      const key = thread;
      if (!active(key) || writing || pendingFor(key)) return;
      const opened = scope;
      try {
        const file = await request('open-chat-report',{turn:match[1]});
        if (opened === scope && active(key)) host.desktop.openAccountFile('wordcraft',{...file,owner},{matchAppOnly:true});
      } catch { if (opened === scope && active(key)) status.textContent = 'This report could not be opened. Check My Files.'; }
    },{capture:true,signal:host.signal});
    const style = doc.createElement('style');
    style.textContent = 'a[href*="/ai-chat/webos-report/"]{display:inline-flex;padding:.55rem .9rem;border:1px solid currentColor;border-radius:.6rem;font-weight:600}';
    doc.head.append(style);
  }
  frame.addEventListener('load',attach,{signal:host.signal});
  if (frame.contentDocument?.readyState === 'complete') attach();
  const timer = setInterval(sync,100);
  host.signal.addEventListener('abort',dismiss,{once:true});
  host.signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
  function refresh(coalesce=false) {
    const before = scope;
    sync();
    if (scope === before && !(coalesce && listing)) return update();
  }
  if (sidebar) {
    sidebar.addEventListener('webos:sources-refresh', () => void refresh(true), {signal:host.signal});
  } else {
    panel.addEventListener('toggle',()=>{if(panel.open) void update();});
  }
  return {panel,refresh};
}

// Correlate just the initiating new-chat POST with its originating desktop.
// The file draft and session cookie are independent and never copied here.
export function bindToolDraft(win, signal, begin, reviews) {
  const header='X-WebOS-Tool-Draft';
  function eligible(method, input) {
    if (signal.aborted || method?.toUpperCase()!=='POST') return false;
    try {
      const url=new URL(input,win.document.baseURI);
      return url.origin===location.origin && /^\/ai-chat\/api\/agents\/chat(?:\/Qwen)?\/?$/i.test(url.pathname);
    } catch { return false; }
  }
  const xhr=win.XMLHttpRequest?.prototype;
  if(xhr) {
    const open=xhr.open, send=xhr.send, candidates=new WeakSet();
    xhr.open=function(method,url,...args){
      candidates.delete(this);
      const result=open.call(this,method,url,...args);
      if(eligible(method,url)) candidates.add(this);
      return result;
    };
    xhr.send=function(...args){
      const id=candidates.delete(this) && !signal.aborted && begin();
      if(id) this.setRequestHeader(header,id);
      return send.apply(this,args);
    };
    signal.addEventListener('abort',()=>{xhr.open=open;xhr.send=send;},{once:true});
  }
  if(win.fetch) {
    const fetch=win.fetch;
    win.fetch=function(input,options){
      const method=options?.method ?? input?.method, url=input?.url ?? input;
      const start=eligible(method,url), id=start && begin();
      const accept=start&&!id&&reviews?.starting();
      // LibreChat Stop is scoped to the saved conversation AND the generation.
      // Do not cancel a later turn if a previous Stop arrives out of order.
      if(reviews&&!start&&!signal.aborted&&method?.toUpperCase()==='POST') {
        try {
          const endpoint=new URL(url,win.document.baseURI);
          if(endpoint.origin===location.origin&&endpoint.pathname==='/ai-chat/api/agents/chat/abort')
            reviews.withdraw(JSON.parse(options?.body));
        } catch { /* No recognized generation. */ }
      }
      if(id) {
        const headers=new Headers(options?.headers ?? input?.headers);
        headers.set(header,id);
        options={...options,headers};
      }
      const response=fetch.call(win,input,options);
      // Subscribe on the iframe's own promise before its reader consumes the body.
      // Wrapping a cross-realm promise first can schedule the clone too late.
      if(accept)void response.then(r=>
        r.ok&&r.headers.get('content-type')?.includes('application/json')?r.clone().json():null
      ).then(accept,()=>accept(null)).catch(()=>{});
      return response;
    };
    signal.addEventListener('abort',()=>{win.fetch=fetch;},{once:true});
  }
}

// Bound to one saved conversation in the signed-in desktop. The session cookie
// stays in the browser and the iframe never receives an executable command.
export function browserToolBridge(host, ctx, current, route, notice=()=>{}, captureEditor=()=>null) {
  let connection, timer, backoff = 1000;
  const active = c => c === connection && !c.signal.aborted && current() &&
    ctx.valid() && route() === c.thread;
  // Only this socket's observed, saved generation may receive guarded
  // commands. The provider turn is opaque and never reused for a later list.
  function forgetModel(c) {
    const receipt=c?.model;
    if(!receipt)return;
    c.model=undefined;
    clearTimeout(receipt.timer);
    receipt.clear();
  }
  function starting() {
    const c=connection;
    if(!c||c.draft||!active(c)||c.socket?.readyState!==1||!AbortSignal.any||!AbortSignal.timeout)return;
    c.review?.controller.abort();
    const run=c.review={controller:new AbortController(),editorRequest:captureEditor()};
    run.signal=AbortSignal.any([run.controller.signal,c.signal,AbortSignal.timeout(90000)]);
    let release;
    run.receipt=new Promise(resolve=>{release=resolve;});
    run.signal.addEventListener('abort',release,{once:true});
    return receipt=>{
      if(!run.receipt)return;
      run.receipt=undefined;
      run.signal.removeEventListener('abort',release);
      release();
      if(c.review!==run||!active(c)||run.signal.aborted||receipt?.status!=='started'||
         receipt.conversationId!==c.thread||receipt.streamId!==c.thread||
         !Number.isSafeInteger(receipt.generationCreatedAt)||receipt.generationCreatedAt<=0)return;
      if(receipt.generationCreatedAt<=(c.lastReviewEpoch??0))return;
      c.lastReviewEpoch=run.epoch=receipt.generationCreatedAt;
      if(run.stopped?.has(run.epoch)){forgetModel(c);run.controller.abort();}
    };
  }
  function withdraw({conversationId,generationCreatedAt}={}) {
    const c=connection,run=c?.review;
    if(!run||!active(c)||conversationId!==c.thread||!Number.isSafeInteger(generationCreatedAt))return;
    if(run.epoch===generationCreatedAt){run.withdrawn=true;forgetModel(c);run.controller.abort();}
    else if(!run.epoch){
      run.stopped??=new Set();
      if(run.stopped.size>=16)run.controller.abort();
      else run.stopped.add(generationCreatedAt);
    }
  }
  // A return control can focus an existing window only. No socket, command
  // signal, listing or permission is reused across the first save.
  function retainReturn(c) {
    const match = c?.returnMatch;
    if (!match || !c.draft || c.socket?.readyState !== 1 || c.signal.aborted ||
        !current() || !ctx.valid() || host.signal.aborted || route() !== match.destination ||
        performance.now() >= match.until) return;
    const desktop = host.desktop, chat = host.w;
    const editor = desktop?.windows.find(w => String(w.id) === match.windowId && w.app === match.app);
    if (!chat || !editor || !desktop.windows.includes(chat) || editor.ownerSub !== chat.ownerSub ||
        chat.workspace !== desktop.current || editor.workspace !== desktop.current ||
        ![chat.id,editor.id].includes(desktop.active) || chat.minimized || chat.rolled) return;
    const navigation = c.navigation;
    c.navigation = undefined;
    return {navigation, revision:match.revision};
  }
  function stop() {
    clearTimeout(timer);
    const old = connection;
    connection = undefined;
    forgetModel(old);
    old?.navigation?.abort();
    clearTimeout(old?.returnExpiry);
    if (old) old.returnMatch = undefined;
    old?.controller.abort();
    old?.socket?.close();
  }
  function retry(c) {
    if (!active(c)) return;
    stop();
    timer = setTimeout(refresh, backoff);
    backoff = Math.min(backoff * 2, 60000);
  }
  async function permissions(c) {
    if (!active(c)) return null;
    const policy = await ctx.files.request('assistant-tools',{resource:'ai-chat',thread:c.draft?'default':c.thread});
    if (!active(c) || typeof policy?.revision !== 'string' || !policy.revision ||
        (policy.calculator !== true && policy.applications !== true)) return null;
    return policy;
  }
  async function refresh(promote=false) {
    // Never claim on a reconnect, a settings event, or after the old transport failed.
    const transfer = promote === true && connection?.draft && !connection.signal.aborted &&
      connection.socket?.readyState === 1 ? connection.listing : null;
    const retained = promote === true ? retainReturn(connection) : null;
    stop();
    if (!current() || !ctx.valid() || host.signal.aborted) return retained?.navigation.abort();
    const thread = route();
    const draft=thread?.startsWith('draft/');
    const id=draft?thread.slice(6):thread;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ||
        id === '00000000-0000-0000-0000-000000000000') return retained?.navigation.abort();
    const url = new URL('/ai-chat/webos-tools',location.origin);
    if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) url.protocol = 'ws:';
    else return retained?.navigation.abort();
    url.searchParams.set(draft?'draft':'thread',id);
    const controller = new AbortController();
    const c = connection = {controller,thread,draft,signal:controller.signal,
      navigation:retained?.navigation ?? new AbortController()};
    const listAgain = () => {
      if (active(c)) notice('Ask to list the file again in this conversation before opening it.');
    };
    try {
      const initial = await permissions(c);
      if (retained && (!initial?.applications || initial.revision !== retained.revision || !active(c))) {
        retained.navigation.abort();
        c.navigation = new AbortController();
      }
      if (!active(c)) return;
      if (!initial) {
        if (transfer) listAgain();
        // A desktop settings change wakes the bridge immediately. Check less
        // often for grants made in a separate window or browser.
        timer = setTimeout(refresh,60000);
        return;
      }
      const revision = initial.revision;
      // A reconnect or a navigation gets a fresh inspection scope, even on a return to this thread.
      const fileScopeKey = JSON.stringify([thread, revision, crypto.randomUUID()]);
      const pendingBlanks = new Map();
      const conversions = new Map(), pendingConversions = new Map();
      const scopedSignals = new WeakSet();
      const scope = async context => {
        const signal = context.signal;
        if ((signal !== c.signal && !scopedSignals.has(signal)) || signal.aborted || !active(c)) return null;
        const policy = await permissions(c);
        if (!policy || policy.revision !== revision || signal.aborted || !active(c)) return null;
        return {key:JSON.stringify([thread,revision,context.turn]), revision, fileScopeKey, calculator:policy.calculator===true,
          applications:policy.applications===true};
      };
      // A new dispatcher discards all old list IDs, including on A to B to A.
      const commands = host.assistantCommands(scope);
      const socket = c.socket = new WebSocket(url.href);
      let claimReady, acceptClaim, finish;
      if (transfer && !draft && transfer.ticket && transfer.revision === revision &&
          initial.applications === true && commands.claimListing) {
        // Only a finished Files listing can cross the save. Wait for the first
        // authenticated response before answering a possibly concurrent list.
        claimReady = new Promise(resolve=>{
          let live = true, sent = false;
          const timeout = setTimeout(()=>finish(false),1800);
          finish = ok => {
            if (!live) return;
            live = false;
            clearTimeout(timeout);
            c.signal.removeEventListener('abort',cancel);
            socket.onopen = null;
            acceptClaim = undefined;
            if (!ok) listAgain();
            resolve();
          };
          const cancel = () => finish(false);
          c.signal.addEventListener('abort',cancel,{once:true});
          socket.onopen = () => {
            if (!live || !active(c) || sent) return;
            sent = true;
            try {
              socket.send(JSON.stringify({type:'claim-listing',id:transfer.id,draft:transfer.draft}));
            } catch { finish(false); }
          };
          acceptClaim = async data => {
            acceptClaim = undefined;
            if (!sent || data.id !== transfer.id || data.accepted !== true ||
                data.thread !== thread || data.revision !== revision) return finish(false);
            const claimLive = () => live && active(c) && socket.readyState === 1;
            try {
              finish(await commands.claimListing(transfer.ticket,{signal:c.signal,claimLive}) === true);
            } catch { finish(false); }
          };
        });
      } else if (transfer) listAgain();
      socket.onclose = () => { finish?.(false); retry(c); };
      const seen = new Set();
      socket.onmessage = async event => {
        if (!active(c) || typeof event.data !== 'string' || event.data.length > 98304) return;
        // JSON can use a surrogate pair of escapes for one typed character.
        // Keep the ordinary socket limit outside this one reviewed native input.
        const large=event.data.length>16384;
        if(large&&(!c.review?.commands||c.review.signal.aborted||c.review.used))return;
        let data;
        try { data = JSON.parse(event.data); } catch { return; }
        if(large&&(data?.action!=='execute'||data.thread!==thread||data.revision!==revision||
            c.review.epoch!==data.reviewGeneration||c.review.turn!==data.request?.turn||
            data.request?.id!==c.review.snapshot||!Number.isSafeInteger(data.request?.index)||
            !['terminal-send','notebook-write'].includes(c.review.commands[data.request.index]?.id)))return;
        if (data?.type === 'listing-claim') return acceptClaim?.(data);
        const id = data?.id;
        if (typeof id !== 'string' || !id || id.length > 128) return;
        if(data.type==='cancel-review'){
          if(data.thread===thread&&data.revision===revision&&c.review?.pending===id&&
             c.review.epoch===data.reviewGeneration){
            forgetModel(c);
            c.review.controller.abort();
          }
          return;
        }
        if (data.type === 'cancel-blank' || data.type === 'cancel-convert') {
          if (data.thread === thread && data.revision === revision) {
            if (data.type === 'cancel-blank') pendingBlanks.get(id)?.abort();
            else {
              const pending = pendingConversions.get(id);
              if (pending && pending.epoch === data.conversionGeneration) pending.controller.abort();
            }
          }
          return;
        }
        if (seen.has(id)) return;
        if (seen.size >= 1024) return retry(c);
        seen.add(id);
        let result = null, withdrawn = false;
        const context={signal:c.signal,thread,draft,turn:data.request?.turn};
        const run=c.review;
        // The socket can deliver a list while the initiating POST's cloned
        // JSON is still being parsed. Wait only for that in-flight receipt,
        // leaving time for Desktop within the broker's three-second limit.
        const epoch=data.reviewGeneration??data.conversionGeneration;
        if(run?.receipt&&!run.signal.aborted&&data.action==='list'&&
           Number.isSafeInteger(epoch)&&epoch>(c.lastReviewEpoch??0)&&
           data.thread===thread&&data.revision===revision&&/^[a-f0-9]{32}$/.test(context.turn)){
          let timer;
          try {
            await Promise.race([run.receipt,new Promise(done=>{timer=setTimeout(done,1200);})]);
          } finally { clearTimeout(timer); }
          if(!active(c)||socket.readyState!==1)return;
          if(c.review!==run||run.signal.aborted||run.epoch!==epoch){
            socket.send(JSON.stringify({id,result:null}));
            return;
          }
        }
        // Reserve before a potentially slow policy read. A cancellation
        // arriving during that read must prevent the dialog from opening.
        const guarded=data.action==='execute'&&run?.epoch&&run.epoch===data.reviewGeneration&&
          data.thread===thread&&data.revision===revision&&run.turn===context.turn&&
          run.snapshot===data.request?.id&&Number.isSafeInteger(data.request?.index)&&
          run.commands?.[data.request.index];
        if(guarded&&!run.pending&&!run.used)run.pending=id;
        let reviewed;
        const blank = ['document-editor','spreadsheet'].includes(data.request?.explicitBlank);
        const canConvert = !draft && !blank && typeof AbortSignal.any === 'function';
        // Files review belongs to the saved generation observed by this iframe.
        // A generic catalog or a second tab cannot enable its conversion action.
        const converting = canConvert && run?.epoch && run.epoch === data.conversionGeneration &&
          !run.signal.aborted && data.thread === thread && data.revision === revision;
        if (data.conversionGeneration !== undefined && (!converting || data.reviewGeneration !== undefined)) {
          if (data.thread !== thread || data.revision !== revision) return;
          socket.send(JSON.stringify({id,result:null}));
          return;
        }
        if (converting && data.action === 'list') {
          if (run.turn) return;
          run.turn = context.turn;
        }
        const offer = data.action === 'execute' && conversions.get(data.request?.id);
        const conversion = offer && offer.index === data.request?.index;
        if (converting && data.action === 'execute' && !conversion) {
          socket.send(JSON.stringify({id,result:null}));
          return;
        }
        let timer;
        if (canConvert && data.action === 'list') context.conversionConsent = 1;
        if (conversion) {
          if (!converting || offer.run !== run || offer.used || context.turn !== offer.turn ||
              context.turn !== run.turn || performance.now() >= offer.expires ||
              data.thread !== thread || data.revision !== revision) return;
          offer.used = true;
          const controller = new AbortController();
          pendingConversions.set(id,{controller,epoch:run.epoch});
          context.signal = AbortSignal.any([run.signal,controller.signal]);
          scopedSignals.add(context.signal);
          timer = setTimeout(() => controller.abort(),28000);
        }
        if (blank && data.action === 'execute') {
          if (typeof AbortSignal.any !== 'function') return;
          const controller = new AbortController();
          context.signal = AbortSignal.any([c.signal,controller.signal]);
          context.navigationSignal = c.navigation.signal;
          pendingBlanks.set(id,controller);
          scopedSignals.add(context.signal);
          if (draft) {
            if (c.blankAttempted) c.ambiguousReturn = true;
            c.blankAttempted = true;
            c.returnMatch = undefined;
          }
        }
        try {
          if (claimReady) await claimReady;
          if (!active(c) || context.signal.aborted) return;
          if (/^[a-f0-9]{32}$/.test(context.turn) && data.thread === thread && data.revision === revision &&
              ['list','execute'].includes(data.action) && await scope(context)) {
            if (conversion) {
              const {args} = data.request;
              if (Object.keys(data.request).length !== 4 || !args || typeof args !== 'object' || Array.isArray(args) ||
                  Object.keys(args).length !== 3 || typeof args.path !== 'string' || args.path.length > 2048 ||
                  !Number.isSafeInteger(args.revision) || args.revision < 0 ||
                  !(args.format === 'wav' && /\.flac$/i.test(args.path) ||
                    args.format === 'flac' && /\.wav$/i.test(args.path))) throw Error('Invalid recording.');
              const bytes = new TextEncoder().encode(data.request.id+'\0'+args.path);
              const hash = await crypto.subtle.digest('SHA-256',bytes);
              const digest = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
              if (context.signal.aborted || !active(c) || performance.now() >= offer.expires ||
                  offer.rows.filter(row=>row.digest===digest && row.revision===args.revision).length !== 1)
                throw Error('List this recording in Files again.');
              context.conversionConsent = 1;
            }
            if (draft && data.action==='execute' && data.listingProof===true && /^[a-f0-9]{32}$/.test(id))
              context.listingTicket=Object.freeze({});
            if(!blank&&!conversion&&run?.epoch&&run.epoch===data.reviewGeneration&&
               !run.signal.aborted&&c.review===run) {
              if(data.action==='list'&&!run.turn) {
                run.turn=context.turn;
                context.guardSignal=run.signal;
                context.editorRequest=run.editorRequest;
              } else if(guarded&&run.pending===id&&!run.used){
                reviewed=run.commands?.[data.request.index];
                if(reviewed){
                  run.used=true;
                  if(reviewed.id==='set-parameters-v2'){
                    if(!c.model||data.reviewInspection!==c.model.id||c.model.window!==reviewed.windowId||
                       performance.now()>=c.model.until||c.model.revision!==data.request.args?.revision){
                      forgetModel(c);
                      throw Error('Inspect the model again.');
                    }
                    clearTimeout(c.model.timer);
                    c.model=undefined; // Desktop consumes the inspection before its approval.
                  }else if(reviewed.id==='inspect-model-v2')forgetModel(c);
                  run.until=performance.now()+28000;
                  context.guardSignal=run.signal;
                }
              }
            }
            const reply = await commands(data.action,data.request,context);
            if (await scope(context)) {
              if (data.action === 'list' && Array.isArray(reply?.commands) &&
                  reply.commands.some(cmd=>cmd.id==='review-convert')) {
                const indexes = reply.commands.flatMap((cmd,i)=>cmd.id==='review-convert'?[i]:[]);
                const index = indexes[0], command = reply.commands[index];
                if (!canConvert || !active(c) || indexes.length !== 1 || command.appId !== 'files' ||
                    !command.windowId || command.windowId === 'new' || typeof reply.id !== 'string' ||
                    !reply.id || conversions.has(reply.id) || reply.conversionConsent !== 1 ||
                    !Array.isArray(reply.convertOffers) || !reply.convertOffers.length || reply.convertOffers.length > 50 ||
                    !reply.convertOffers.every(row=>row?.index===index)) throw Error('Invalid conversion offer.');
                if (converting && c.review === run && !run.signal.aborted) {
                  conversions.clear();
                  conversions.set(reply.id,{index,run,turn:context.turn,expires:performance.now()+90000,used:false,
                    rows:reply.convertOffers.map(({revision,digest})=>({revision,digest}))});
                  result = {...reply,conversionWrapper:1};
                } else result = reply;
              } else result = reply ?? null;
            }
          }
        } catch { /* Deny on transport, permission or command errors. */ }
        finally {
          withdrawn = context.signal.aborted;
          clearTimeout(timer);
          pendingConversions.get(id)?.controller.abort();
          pendingConversions.delete(id);
          pendingBlanks.get(id)?.abort();
          pendingBlanks.delete(id);
          scopedSignals.delete(context.signal);
        }
        if(run?.pending===id)run.pending=undefined;
        if (converting && run.withdrawn && active(c) && socket.readyState === 1) {
          socket.send(JSON.stringify({id,result:null,conversionGeneration:run.epoch,reviewWithdrawn:true}));
          return;
        }
        if (!active(c) || withdrawn || socket.readyState !== 1) {
          context.clearModelReview?.();
          return;
        }
        backoff = 1000;
        try { if(context.guardReady&&!context.guardReady())result=null; }
        catch { result=null; }
        if(guarded&&(!context.guardSignal||context.guardSignal.aborted||!context.guardReady))result=null;
        if(!result)context.clearModelReview?.();
        const reply = {id,result};
        if (converting && c.review === run && !run.signal.aborted)
          reply.conversionGeneration = run.epoch;
        // The socket can beat the authenticated Stop POST back to the gateway.
        if(guarded&&run.withdrawn)Object.assign(reply,{result:null,reviewGeneration:run.epoch,reviewWithdrawn:true});
        if(context.guardSignal&&context.guardReady&&result&&c.review===run&&!run.signal.aborted){
          reply.reviewGeneration=run.epoch;
          if(data.action==='list'&&Array.isArray(result.commands)&&result.documentConsent===1){
            run.snapshot=result.id;
            run.commands=result.commands.map((cmd,index)=>
              scopedCraft(cmd,index,result)||
              (cmd.appId==='image-editor'&&cmd.id==='inspect-size-v1')||
              (cmd.appId==='replicad'&&['inspect-model-v2','set-parameters-v2'].includes(cmd.id))?
              {id:cmd.id,windowId:cmd.windowId}:null);
            if(result.commands.some((cmd,index)=>scopedCraft(cmd,index,result)))
              reply.result={...result,craftWrapper:context.turn};
            if(c.model&&performance.now()<c.model.until&&Array.isArray(context.modelOffers)){
              const index=run.commands.findIndex((cmd,i)=>cmd?.id==='set-parameters-v2'&&
                cmd.windowId===c.model.window&&context.modelOffers.includes(i));
              if(index>=0)reply.reviewSet={index,inspection:c.model.id};
              else forgetModel(c);
            }
          }else if(reviewed?.id==='inspect-model-v2'&&typeof context.clearModelReview==='function'&&
                   Number.isSafeInteger(result.revision)&&performance.now()<run.until){
            const model=c.model={id,revision:result.revision,window:reviewed.windowId,
              clear:context.clearModelReview,until:run.until};
            model.timer=setTimeout(()=>{if(c.model===model)forgetModel(c);},run.until-performance.now());
          }
        }
        if (blank && data.action === 'list' && typeof AbortSignal.any === 'function') reply.blankCancel=1;
        socket.send(JSON.stringify(reply));
        if (draft && blank && data.action === 'execute' && !c.ambiguousReturn && active(c) &&
            result?.status === 'opened' && typeof result === 'object' && !Array.isArray(result) &&
            Object.keys(result).length === 3 && result.appId === data.request.explicitBlank &&
            typeof result.windowId === 'string' && /^[1-9][0-9]{0,15}$/.test(result.windowId) &&
            typeof data.blankDestination === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.blankDestination) &&
            data.blankDestination !== '00000000-0000-0000-0000-000000000000') {
          c.returnMatch = {destination:data.blankDestination, revision, app:result.appId,
            windowId:result.windowId, until:performance.now()+30000};
          c.returnExpiry = setTimeout(()=>{ c.returnMatch = undefined; },30000);
        }
        if (draft && data.action==='execute' && Array.isArray(result?.entries) &&
            result.entries.some(row=>row.directory===false && /\.txt$/i.test(row.path))) {
          c.listing={id,draft:thread,revision,ticket:context.listingTicket};
        }
      };
    } catch { if (transfer) listAgain(); retry(c); }
  }
  host.signal.addEventListener('abort',stop,{once:true});
  window.addEventListener('webos:assistant-tools-changed',refresh,{signal:host.signal});
  return {refresh,stop,starting,withdraw};
}

export function mount(host) {
  const session = host.session();
  const owner = host.storage.signedInSubject();
  if (!owner || owner !== host.w.ownerSub) throw Error('Sign in to WebOS to use AI Chat.');
  const element = document.createElement('div');
  element.className = 'window-content';
  element.style.cssText = 'display:flex;flex-direction:column;padding:0;overflow:hidden';
  element.textContent = 'Opening AI Chat…';
  const current = () => !host.signal.aborted && session === host.session() && owner === host.storage.signedInSubject();
  let bridge;
  const ready = (async () => {
    const ctx = await host.storage.accountFileContext();
    if (!current() || !ctx.valid()) return;
    const {ticket} = await ctx.files.request('launch', {resource: 'ai-chat', username: session.public.name});
    if (!current() || !ctx.valid()) return;
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket ?? '')) throw Error('Invalid AI Chat launch.');
    const response = await fetch('/ai-chat/webos-session', {
      method: 'POST', headers:{'X-Chat-Pricing':'metered-v1'}, body: ticket, credentials: 'same-origin', cache: 'no-store', signal: host.signal,
    });
    if (!current() || !ctx.valid()) return;
    if (!response.ok) throw Error('AI Chat could not open this WebOS session.');
    const frame = document.createElement('iframe');
    frame.title = 'AI Chat';
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'width:100%;height:100%;min-height:0;border:0;flex:1';
    frame.src = startPath;
    const price = meterPanel(frame,host,current);
    const version = response.headers.get('X-WebOS-WordCraft');
    watchLaunch(frame, host.signal, () => current() && ctx.valid() && element.contains(frame), connectFiles);
    element.replaceChildren(price, frame);
    let bar;
    if (host.chatAssistantBar) {
      bar = host.chatAssistantBar(host,ctx,()=>current() && ctx.valid(),'ai-chat',options=>{
        const route=frame.contentWindow.location.pathname.match(/^\/ai-chat\/c\/(new|[a-f0-9-]{36})\/?$/i);
        if (!route || !current() || !ctx.valid()) throw Error('Open a conversation first.');
        const thread = route[1] === 'new' ? undefined : route[1];
        if (options?.settingsOnly === true) return {thread};
        return {selection:frame.contentWindow.getSelection()?.toString(),thread};
      });
      element.prepend(bar);
      bar.attachLayout?.(element,frame);
      window.addEventListener('message',event=>{
        if (event.source!==frame.contentWindow || event.origin!==location.origin || !current() || !ctx.valid()) return;
        if (event.data?.type==='webos:launcher-apps' && Object.keys(event.data).length===1 && event.ports.length===1) {
          const [port]=event.ports;
          try { port.postMessage(bar.launchApps?.() ?? []); } finally { port.close(); }
        } else if (event.data?.type==='webos:direct-command') void bar.runCommand(event.data.text);
      },{signal:host.signal});
    }
    function connectFiles() {
      if (version !== '2' && /^\/ai-chat\/c\/(new|[a-f0-9-]{36})\/?$/i.test(frame.contentWindow.location.pathname)) {
        bar?.contextReady?.();
      }
      if (version !== '1' && version !== '2') return;
      const toolbar = document.createElement('div');
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      const choose = async mode => {
        const threadPath = frame.contentWindow.location.pathname;
        const thread = /^\/ai-chat\/c\/(new|[a-f0-9-]{36})\/?$/i.exec(threadPath)?.[1];
        if (!thread) throw Error('Open a conversation first.');
        const active = () => current() && ctx.valid() && frame.contentWindow.location.pathname === threadPath;
        const picked = await host.storage.pickAccountFile({extensions:['.docx','.txt','.md'],signal:host.signal});
        if (!picked || !active()) return;
        const selected = await ctx.files.request('select-wordcraft-file',
          {resource:'ai-chat', path:picked.slice(1), mode, thread});
        if (!active()) return;
        const child = frame.contentWindow;
        const input = child.document.querySelector('textarea[data-testid="text-input"]');
        if (!input || input.disabled) throw Error('Open the chat composer and select the file again.');
        // Use the native control setter and input event so LibreChat records the selection in its draft.
        const set = Object.getOwnPropertyDescriptor(child.HTMLTextAreaElement.prototype, 'value').set;
        const selection = selected.selection ? '\n[webos-edit-selection]: urn:webos:selection:'+selected.selection : '';
        const block = 'Reference from WebOS Files ('+(mode==='edit'?'edit original':'read only')+'): '+
          selected.path+'\n<webos-file-content>\n'+selected.text+'\n</webos-file-content>'+selection;
        set.call(input, [input.value, block].filter(Boolean).join('\n\n')+'\n\n');
        input.dispatchEvent(new child.Event('input',{bubbles:true}));
        input.focus();
        status.textContent = 'Selected '+selected.path;
      };
      let draftKey;
      if (version === '2' && host.assistantCommands) {
        const path=()=>frame.contentDocument && frame.contentWindow.location.pathname;
        const isNew=()=>/^\/ai-chat\/c\/new\/?$/.test(path());
        bridge = browserToolBridge(host,ctx,current,()=>isNew()?draftKey:
          path()?.match(/^\/ai-chat\/c\/([a-f0-9-]{36})\/?$/i)?.[1],
          message=>{status.textContent=message;},()=>bar?.captureEditor?.());
        let bound;
        const bind=()=>{
          const doc=frame.contentDocument;
          if(!doc || doc===bound)return;
          bound=doc;
          bindToolDraft(frame.contentWindow,host.signal,()=>{
            if (!current() || !ctx.valid() || frame.contentDocument!==doc || !isNew()) return;
            const id=crypto.randomUUID();
            draftKey='draft/'+id;
            void bridge.refresh();
            return id;
          },{
            starting:()=>frame.contentDocument===doc&&bridge.starting(),
            withdraw:receipt=>{if(frame.contentDocument===doc)bridge.withdraw(receipt);}
          });
        };
        frame.addEventListener('load',bind,{signal:host.signal});
        bind();
      }
      const files = version === '2' ? conversationFiles(host,frame,ctx,owner,()=>current() && ctx.valid(),status,promote=>{
        bar?.clearContext?.();
        draftKey=undefined;
        void bridge?.refresh(promote===true);
      },bar) : null;
      if (files) {
        if (!bar?.sources) toolbar.append(files.panel);
        else status.style.cssText = 'display:block;padding-inline:.75rem;overflow-wrap:anywhere';
      } else for (const [label,mode] of [['Reference WebOS File','reference'],['Edit WebOS File','edit']]) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = label;
        button.style.minHeight = controlHeight;
        button.onclick = async () => {
          button.disabled = true;
          try { await choose(mode); } catch (error) { if (current()) status.textContent = error.message; }
          finally { button.disabled = false; }
        };
        toolbar.append(button);
      }
      toolbar.append(status);
      element.insertBefore(toolbar, frame);
      const listen = async () => {
        while (current() && ctx.valid()) {
          try {
            const reply = await fetch('/ai-chat/webos-document-ticket', {
              signal: host.signal, cache: 'no-store', credentials: 'same-origin',
            });
            if (!current() || !ctx.valid() || reply.status === 401) return;
            if (reply.status === 204) continue;
            if (!reply.ok) throw Error('WordCraft save listener unavailable.');
            const {ticket,thread} = await reply.json();
            if (!/^[A-Za-z0-9_-]{43}$/.test(ticket) || !current() || !ctx.valid()) return;
            const visible = () => thread && frame.contentWindow.location.pathname === '/ai-chat/c/'+thread;
            if (visible()) status.textContent = 'Saving…';
            let saved;
            try {
              saved = await ctx.files.request('save-wordcraft', {resource:'ai-chat',ticket});
            } catch (error) {
              if (current() && visible()) status.textContent = 'Save could not be confirmed. Check My Files for the latest version.';
              throw error;
            }
            if (saved.retryable && visible()) status.textContent = 'Trying to save again…';
            if (saved.accepted && visible()) status.textContent = 'Changes saved to My Files.';
            if (saved.accepted && current() && ctx.valid()) void files?.refresh();
            if (saved.accepted && current() && ctx.valid() && typeof BroadcastChannel !== 'undefined') {
              const channel = new BroadcastChannel('webos-wordcraft-saves');
              channel.postMessage({owner, path: saved.path, sha256: saved.sha256});
              channel.close();
            }
          } catch {
            if (!current()) return;
            await new Promise(resolve => setTimeout(resolve, 1500));
          }
        }
      };
      void listen();
    }
  })();
  return {element, ready, dispose() { bridge?.stop(); element.replaceChildren(); }};
}
