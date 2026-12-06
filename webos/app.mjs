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
  })();
  return {element, ready, dispose() { element.replaceChildren(); }};
}
