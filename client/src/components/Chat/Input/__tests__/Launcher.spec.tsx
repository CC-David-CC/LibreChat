import { useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ChatFormValues } from '~/common';
import Launcher, { directCommand, routeLocally } from '../Launcher';
import { ChatFormProvider } from '~/Providers/ChatFormContext';

const mockAuth = { isAuthenticated: true, user: { id: 'user', provider: 'webos' } };
jest.mock('~/hooks/AuthContext', () => ({ useAuthContext: () => mockAuth }));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

const post = jest.fn();
const originalParent = window.parent;
const originalChannel = window.MessageChannel;
const apps = [
  { name: 'Web Tools', id: 'web' },
  { name: 'Work Calendar', id: 'calendar' },
  { name: 'WordCraft', id: 'wordcraft', hint: 'Live document editing' },
  { name: 'My Word List', id: 'vocabulary' },
  { name: 'Text', id: 'text' },
  { name: 'PDF', id: 'pdfcraft' },
  { name: 'Editor', id: 'text-editor' },
];

class Channel {
  port1 = { onmessage: (_event: { data: unknown }) => {}, close: jest.fn() };
  port2 = { close: jest.fn() };
  constructor() {
    channels.push(this);
  }

  reply(data: unknown = apps) {
    act(() => this.port1.onmessage({ data }));
  }
}

const channels: Channel[] = [];

function Fixture({ thread = 'new' }: { thread?: string }) {
  const methods = useForm<ChatFormValues>({ defaultValues: { text: '' } });
  const input = useRef<HTMLTextAreaElement | null>(null);
  // Match the draft field's callback ref cycle on every keystroke.
  useWatch({ control: methods.control, name: 'text' });
  const { ref, ...props } = methods.register('text');
  return (
    <ChatFormProvider {...methods}>
      <Launcher key={thread} input={input} thread={thread} />
      <textarea
        {...props}
        ref={(node) => {
          input.current = node;
          ref(node);
        }}
      />
    </ChatFormProvider>
  );
}

function type(value: string) {
  const input = screen.getByRole('textbox');
  input.focus();
  fireEvent.change(input, { target: { value } });
  return input;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/ai-chat/c/new');
  Object.defineProperty(window, 'parent', { configurable: true, value: { postMessage: post } });
  Object.defineProperty(window, 'MessageChannel', { configurable: true, value: Channel });
  mockAuth.isAuthenticated = true;
  mockAuth.user.provider = 'webos';
  channels.length = 0;
});

afterEach(() => {
  jest.useRealTimers();
  window.history.replaceState(null, '', '/');
  Object.defineProperty(window, 'parent', { configurable: true, value: originalParent });
  Object.defineProperty(window, 'MessageChannel', { configurable: true, value: originalChannel });
});

test('requests only the app list, ranks names and ids locally, and sends one confirmed choice', () => {
  render(<Fixture />);
  const input = type('/open');
  expect(post).toHaveBeenCalledWith({ type: 'webos:launcher-apps' }, location.origin, [
    channels[0].port2,
  ]);
  channels[0].reply();
  expect(screen.getAllByRole('option')).toHaveLength(6);
  type('/open text');
  expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual(['Text', 'Editor']);
  type('/OPEN wor');
  expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual([
    'WordCraftLive document editing',
    'Work Calendar',
    'My Word List',
  ]);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('My Word List');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input).toHaveAttribute(
    'aria-activedescendant',
    screen.getByRole('option', { name: 'WordCraft Live document editing' }).id,
  );
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
  fireEvent.keyDown(input, { key: 'Enter', repeat: true });
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(
    { type: 'webos:direct-command', text: '/open WordCraft' },
    location.origin,
  );
  expect(input).toHaveValue('');
  expect(input).not.toHaveAttribute('aria-activedescendant');
  expect(screen.queryByRole('listbox')).toBeNull();
});

test('tap picks the displayed name for an id match without committing a different draft', () => {
  render(<Fixture />);
  const input = type('/open voca');
  channels[0].reply([{}, null, { id: 'bogus', name: 'A\ncommand' }, ...apps]);
  const button = screen.getByRole('option');
  expect(button).toHaveTextContent('My Word List');
  fireEvent.pointerDown(button, { pointerType: 'touch' });
  fireEvent.click(button);
  expect(input).toHaveValue('');
  expect(post).toHaveBeenLastCalledWith(
    { type: 'webos:direct-command', text: '/open My Word List' },
    location.origin,
  );
  expect(post).toHaveBeenCalledTimes(2);
});

test('Escape and thread changes discard replies; no action is taken during composition or multiline input', () => {
  const view = render(<Fixture />);
  const input = type('/open tex');
  fireEvent.keyDown(input, { key: 'Escape' });
  channels[0].reply();
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(input).toHaveValue('/open tex');
  type('/open text');
  window.history.replaceState(null, '', '/ai-chat/c/next');
  view.rerender(<Fixture thread="next" />);
  expect(channels[1].port1.close).toHaveBeenCalled();
  channels[1].reply();
  expect(screen.queryByRole('listbox')).toBeNull();
  channels[2].reply();
  fireEvent.compositionStart(input);
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  fireEvent.compositionEnd(input);
  expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(true);
  expect(fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })).toBe(true);
  type('/open tex');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(input).toHaveValue('/open tex');
  type('/open text\nand explain');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(directCommand('/open text\nand explain')).toBe(false);
  expect(post).toHaveBeenCalledTimes(3);
});

test('a silent parent or no matches leave exact direct commands to the existing submit route', () => {
  jest.useFakeTimers();
  render(<Fixture />);
  const input = type('/open Text');
  act(() => {
    jest.advanceTimersByTime(2000);
  });
  channels[0].reply();
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  expect(directCommand('/open Text')).toBe(true);
  type('Other text');
  type('/open Full Name');
  channels[1].reply();
  expect(screen.queryByRole('option')).toBeNull();
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  expect(directCommand('/open Full Name')).toBe(true);
  expect(directCommand('/weather Portland')).toBe(true);
  expect(directCommand('/calculate 2+2')).toBe(true);
  expect(directCommand('/files')).toBe(true);
  expect(directCommand('/opening')).toBe(false);
  expect(post).toHaveBeenCalledTimes(7);
});

test('signed-out, external, unrelated and unrouted composers never request suggestions', () => {
  mockAuth.isAuthenticated = false;
  const view = render(<Fixture />);
  type('/open');
  mockAuth.isAuthenticated = true;
  mockAuth.user.provider = 'local';
  view.rerender(<Fixture />);
  mockAuth.user.provider = 'webos';
  window.history.replaceState(null, '', '/ai-chat/c/other');
  view.rerender(<Fixture />);
  window.history.replaceState(null, '', '/ai-chat/c/new');
  type('/weather');
  type('/opening');
  Object.defineProperty(window, 'parent', { configurable: true, value: window });
  type('/open Text');
  expect(directCommand('/open Text')).toBe(false);
  expect(post).not.toHaveBeenCalled();
});

test('during-run command gestures cannot queue a local command or dispatch a search term', () => {
  const callback = jest.fn(() => true);
  const submit = routeLocally(callback);
  expect(submit('/open Calendar')).toBe(true);
  expect(callback).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith(
    { type: 'webos:direct-command', text: '/open Calendar' },
    location.origin,
  );
  expect(submit('A normal question')).toBe(true);
  expect(callback).toHaveBeenCalledWith('A normal question');
  expect(post).toHaveBeenCalledTimes(1);
});
