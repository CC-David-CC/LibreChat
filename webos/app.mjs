export function mount(host) {
  const session = host.session();
  const owner = host.storage.signedInSubject();
  if (!owner || owner !== host.w.ownerSub) throw Error('Sign in to WebOS to use AI Chat.');
  const element = document.createElement('div');
  element.className = 'window-content';
  element.style.cssText = 'display:flex;flex-direction:column;padding:0;overflow:hidden';
  element.textContent = 'Opening AI Chat…';
  const current = () => !host.signal.aborted && session === host.session() && owner === host.storage.signedInSubject();
  const ready = (async () => {
    const ctx = await host.storage.accountFileContext();
    if (!current() || !ctx.valid()) return;
    const {ticket} = await ctx.files.request('launch', {resource: 'ai-chat', username: session.public.name});
    if (!current() || !ctx.valid()) return;
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket ?? '')) throw Error('Invalid AI Chat launch.');
    const response = await fetch('/ai-chat/webos-session', {
      method: 'POST', body: ticket, credentials: 'same-origin', cache: 'no-store', signal: host.signal,
    });
    if (!current() || !ctx.valid()) return;
    if (!response.ok) throw Error('AI Chat could not open this WebOS session.');
    const frame = document.createElement('iframe');
    frame.title = 'AI Chat';
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'width:100%;height:100%;min-height:0;border:0;flex:1';
    frame.src = '/ai-chat/c/new';
    const price = document.createElement('small');
    price.textContent = '1 CC per completed reply';
    price.style.cssText = 'display:block;padding:3px 8px;background:var(--desktop-raised)';
    element.replaceChildren(price, frame);
    if (response.headers.get('X-WebOS-WordCraft') === '1') {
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
      for (const [label,mode] of [['Reference WebOS File','reference'],['Edit WebOS File','edit']]) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = label;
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
            const {ticket} = await reply.json();
            if (!/^[A-Za-z0-9_-]{43}$/.test(ticket) || !current() || !ctx.valid()) return;
            const saved = await ctx.files.request('save-wordcraft', {resource: 'ai-chat', ticket});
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
  return {element, ready, dispose() { element.replaceChildren(); }};
}
