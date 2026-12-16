import { renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { v5 } from 'uuid';
import { ResumableRun } from '@librechat/chat';
import { submissionByIndex } from '@librechat/chat/react';
import type { TSubmission } from 'librechat-data-provider';
import useResumablePane from '../pane';

const mockWarning = jest.fn();
const mockSettings = {
  getPaneConversations: jest.fn(),
  auth: {
    isAuthenticated: true,
    token: 'session',
    user: { id: 'user', provider: 'webos', tenantId: 'tenant' },
  },
};
jest.mock('~/Providers/ChatSettingsContext', () => ({ useChatSettings: () => mockSettings }));
jest.mock('@librechat/client', () => ({ useToastContext: () => ({ showToast: mockWarning }) }));
jest.mock('~/utils', () => ({ clearComposerDrafts: jest.fn(), resolveRunEndTarget: jest.fn() }));

function mockNavigation(value: unknown) {
  Object.defineProperty(window, 'navigation', { configurable: true, value });
}

beforeEach(() => {
  mockWarning.mockClear();
  mockNavigation(
    Object.assign(new EventTarget(), { oncurrententrychange: null, currentEntry: {} }),
  );
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(window, 'navigation');
});

const draft = '/ai-chat/c/new';
const id = v5('user:request', 'd7f2518c-94b8-4fe8-97ad-2d4bdb2c9f43');

function begin(index = 0, target = id) {
  window.history.replaceState({ key: 'entry' }, '', draft + '?keep=true#draft');
  mockSettings.auth = {
    isAuthenticated: true,
    token: 'session',
    user: { id: 'user', provider: 'webos', tenantId: 'tenant' },
  };
  mockSettings.getPaneConversations.mockReturnValue([{ index: 0, conversationId: 'new' }]);
  const run = new ResumableRun();
  const original = {
    clientRequestId: 'request',
    userMessage: { messageId: 'user-message' },
    conversation: { conversationId: 'new' },
  } as TSubmission;
  const active = { ...original, conversation: { conversationId: target } };
  run.submission = active;
  const store = getDefaultStore();
  store.set(submissionByIndex(index), original);
  const { result, rerender } = renderHook(() =>
    useResumablePane({
      run,
      runIndex: index,
      isAddedRequest: index !== 0,
      setStreamId: jest.fn(),
      refreshBalance: jest.fn(),
      setIsSubmitting: jest.fn(),
      setConversation: jest.fn(),
      newConversation: jest.fn(),
      setGenerationEpoch: jest.fn(),
    }),
  );
  const pane = result.current.pane as typeof result.current.pane & {
    recoverFirstUrl?: (submission: TSubmission, verified: boolean) => void;
  };
  pane.replaceNewConversationUrl(target);
  expect(location.pathname).toBe(draft);
  return {
    finish: (verified = true) => pane.recoverFirstUrl?.(active, verified),
    replace: () => store.set(submissionByIndex(index), { ...original }),
    rerender,
  };
}

it('keeps mount on the draft and replaces exactly one terminal route without another history entry', () => {
  const { finish } = begin();
  const before = history.length;
  const input = document.createElement('textarea');
  document.body.append(input);
  input.value = 'unsent';
  input.focus();
  finish();
  expect(location.pathname).toBe('/ai-chat/c/' + id);
  expect(location.search + location.hash).toBe('?keep=true#draft');
  expect(history.length).toBe(before);
  expect(history.state.key).toBe('entry');
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('unsent');
  input.remove();
  window.history.replaceState(null, '', draft);
  finish();
  expect(location.pathname).toBe(draft);
});

it.each([
  'second pane',
  'new chat',
  'other chat',
  'away and back',
  'sign-out',
  'session',
  'workspace',
  'user',
])('discards delayed adoption after %s', (reason) => {
  const { finish, replace, rerender } = begin(reason === 'second pane' ? 1 : 0);
  if (reason === 'new chat') replace();
  if (reason === 'other chat')
    mockSettings.getPaneConversations.mockReturnValue([{ index: 0, conversationId: 'another' }]);
  if (reason === 'away and back') window.dispatchEvent(new PopStateEvent('popstate'));
  if (reason === 'session') mockSettings.auth.token = 'other';
  if (reason === 'sign-out') mockSettings.auth.isAuthenticated = false;
  if (reason === 'user') mockSettings.auth.user.id = 'other';
  if (reason === 'workspace') mockSettings.auth.user.tenantId = 'other';
  rerender();
  finish();
  expect(location.pathname).toBe(draft);
});

it('offers manual recovery without guessing at an uncertain record or different conversation', () => {
  mockWarning.mockClear();
  begin().finish(false);
  begin(0, 'different').finish();
  expect(location.pathname).toBe(draft);
  expect(mockWarning).toHaveBeenCalledTimes(2);
});

it.each(['missing', 'partial', 'query', 'hash', 'away-back', 'replaced navigation', 'fault'])(
  'leaves recovery manual once when route observation is uncertain (%s)',
  (mode) => {
    if (mode === 'partial') mockNavigation(new EventTarget());
    else if (mode !== 'replaced navigation' && mode !== 'fault') mockNavigation(undefined);
    const { finish } = begin();
    if (mode === 'query') history.replaceState({}, '', draft + '?project=other');
    if (mode === 'hash') history.replaceState({}, '', draft + '?keep=true#changed');
    if (mode === 'away-back') {
      const initial = location.href;
      history.replaceState({}, '', '/ai-chat/c/another');
      history.replaceState({}, '', initial);
    }
    if (mode === 'replaced navigation') mockNavigation(undefined);
    const before = location.href;
    if (mode === 'fault')
      jest.spyOn(history, 'replaceState').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });
    expect(() => finish()).not.toThrow();
    finish();
    expect(location.href).toBe(before);
    expect(mockWarning).toHaveBeenCalledTimes(1);
  },
);

it('retires a pending draft on any intervening Navigation API event', () => {
  const nav = Object.assign(new EventTarget(), { oncurrententrychange: null, currentEntry: {} });
  mockNavigation(nav);
  const { finish } = begin();
  nav.dispatchEvent(new Event('currententrychange'));
  finish();
  expect(location.pathname).toBe(draft);
  expect(mockWarning).not.toHaveBeenCalled();
});
