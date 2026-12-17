import { useId, useRef, useMemo, useState, useEffect, useLayoutEffect } from 'react';
import { useWatch } from 'react-hook-form';
import type { RefObject } from 'react';
import { useChatFormContext } from '~/Providers/ChatFormContext';
import { useAuthContext } from '~/hooks/AuthContext';
import { useLocalize } from '~/hooks';

type App = { id: string; name: string; hint?: string };
type Input = RefObject<HTMLTextAreaElement>;

export function embedded() {
  return window.parent !== window && location.pathname.startsWith('/ai-chat/');
}

export function directCommand(text: string) {
  if (!embedded() || !/^\/(open|weather|files|calculate)(?:[ \t]+[^\r\n]+)?$/i.test(text.trim())) {
    return false;
  }
  window.parent.postMessage({ type: 'webos:direct-command', text }, location.origin);
  return true;
}

// The queue and interrupt shortcuts can bypass the composer's form submit.
export function routeLocally<Args extends unknown[]>(
  send: (text: string, ...args: Args) => boolean,
) {
  return (text: string, ...args: Args) => directCommand(text) || send(text, ...args);
}

function valid(app: unknown): app is App {
  return (
    app != null &&
    typeof app === 'object' &&
    'id' in app &&
    'name' in app &&
    typeof app.id === 'string' &&
    typeof app.name === 'string' &&
    app.id.length > 0 &&
    app.name.trim().length > 0 &&
    !/[\r\n]/.test(app.name) &&
    (!('hint' in app) || typeof app.hint === 'string')
  );
}

function search(apps: App[], query: string) {
  const exact: App[] = [];
  const live: App[] = [];
  const prefix: App[] = [];
  const other: App[] = [];
  for (const app of apps) {
    const fields = [app.name.toLowerCase(), app.id.toLowerCase()];
    if (fields.includes(query)) {
      exact.push(app);
    } else if (fields.some((field) => field.startsWith(query))) {
      (app.hint ? live : prefix).push(app);
    } else if (fields.some((field) => field.includes(query))) {
      other.push(app);
    }
  }
  return [...exact, ...live, ...prefix, ...other].slice(0, 6);
}

/** The composer keeps focus. The parent receives no draft or search terms. */
function Suggestions({
  input,
  text,
  dismiss,
}: {
  input: Input;
  text: string;
  dismiss: () => void;
}) {
  const localize = useLocalize();
  const { setValue } = useChatFormContext();
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [apps, setApps] = useState<App[] | null>(null);
  const [index, setIndex] = useState(0);
  const query = text.trim().slice(5).trim().toLowerCase();
  const choices = useMemo(() => search(apps ?? [], query), [apps, query]);
  const path = location.pathname;

  useLayoutEffect(() => {
    const channel = new MessageChannel();
    let active = true;
    const close = () => {
      active = false;
      clearTimeout(timer);
      channel.port1.close();
    };
    const receive = (data: unknown) => {
      if (!active || location.pathname !== path) return;
      close();
      setApps(Array.isArray(data) ? data.filter(valid) : []);
    };
    const timer = window.setTimeout(() => receive(null), 1500);
    channel.port1.onmessage = (event) => receive(event.data);
    try {
      window.parent.postMessage({ type: 'webos:launcher-apps' }, location.origin, [channel.port2]);
    } catch {
      channel.port2.close();
      receive(null);
    }
    return close;
  }, [path]);

  useLayoutEffect(() => setIndex(0), [query]);

  const select = (app: App) => {
    const field = input.current;
    if (
      !field ||
      field.disabled ||
      field.value !== text ||
      location.pathname !== path ||
      document.activeElement !== field ||
      composing.current
    )
      return;
    if (directCommand('/open ' + app.name)) {
      setValue('text', '', { shouldValidate: true });
      // Notify the text draft listener, keeping any staged files untouched.
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  // DraftField reattaches its callback ref after sibling layout effects.
  // Listen only once the current textarea has been attached.
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const start = () => {
      composing.current = true;
    };
    const end = () => {
      composing.current = false;
    };
    const handle = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        composing.current ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      if (e.key === 'Escape') {
        dismiss();
      } else if (!choices.length) {
        return;
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const offset = e.key === 'ArrowDown' ? 1 : -1;
        setIndex((index + offset + choices.length) % choices.length);
      } else if (e.key === 'Enter' && choices[index]) {
        if (!e.repeat) select(choices[index]);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    if (choices[index]) {
      field.setAttribute('aria-autocomplete', 'list');
      field.setAttribute('aria-controls', id);
      field.setAttribute('aria-activedescendant', id + '-' + index);
      list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
    }
    field.addEventListener('keydown', handle);
    field.addEventListener('compositionstart', start);
    field.addEventListener('compositionend', end);
    return () => {
      field.removeEventListener('keydown', handle);
      field.removeEventListener('compositionstart', start);
      field.removeEventListener('compositionend', end);
      field.removeAttribute('aria-autocomplete');
      field.removeAttribute('aria-controls');
      field.removeAttribute('aria-activedescendant');
    };
  });

  let status = localize('com_ui_webos_choose_app');
  if (apps === null) {
    status = localize('com_ui_loading');
  } else if (!choices.length) {
    status = apps.length ? localize('com_ui_webos_no_matches') : localize('com_ui_webos_type_app');
  }
  return (
    <div className="border-border-light bg-surface-primary text-text-primary absolute inset-x-0 bottom-full z-20 mb-1 rounded-xl border p-1 shadow-lg">
      <div className="text-text-secondary px-3 py-1.5 text-sm" role="status">
        {status}
      </div>
      {choices.length > 0 && (
        <div
          id={id}
          ref={list}
          role="listbox"
          aria-label={localize('com_ui_webos_choose_app')}
          className="max-h-[min(36dvh,16.5rem)] overflow-y-auto overscroll-contain"
        >
          {choices.map((app, i) => (
            <button
              key={app.id}
              type="button"
              tabIndex={-1}
              role="option"
              id={id + '-' + i}
              className="hover:bg-surface-hover aria-selected:bg-surface-tertiary flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 rounded-lg px-3 py-1.5 text-start aria-selected:font-semibold"
              aria-selected={i === index}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(app)}
            >
              <span className="truncate">{app.name}</span>
              {app.hint && (
                <span className="text-text-secondary text-sm font-normal">{app.hint}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Launcher({ input, thread }: { input: Input; thread: string }) {
  const { isAuthenticated, user } = useAuthContext();
  const { control } = useChatFormContext();
  const text = useWatch({ control, name: 'text' }) ?? '';
  const [dismissed, setDismissed] = useState(false);
  useLayoutEffect(() => setDismissed(false), [text]);
  if (
    !isAuthenticated ||
    user?.provider !== 'webos' ||
    !embedded() ||
    dismissed ||
    typeof MessageChannel === 'undefined' ||
    location.pathname.replace(/\/$/, '') !== '/ai-chat/c/' + thread ||
    !/^[ \t]*\/open(?:[ \t]+[^\r\n]*)?$/i.test(text)
  ) {
    return null;
  }
  return <Suggestions key={user.id} input={input} text={text} dismiss={() => setDismissed(true)} />;
}
