import { Constants } from 'librechat-data-provider';
import type { TMessage, TSubmission } from 'librechat-data-provider';
import { createHost } from '../__fixtures__/resumable';
import { recoverMissingStream } from '../resumable/missing';
import { ResumableRun } from '../resumable/run';
import { ResumableSubscription } from '../resumable/subscription';

const id = 'conversation';
const epoch = 1_000;
const stamp = new Date(epoch).toISOString();

function fixture() {
  const user = {
    messageId: 'user',
    parentMessageId: Constants.NO_PARENT,
    text: 'Hello',
    isCreatedByUser: true,
    conversationId: id,
  } as TMessage;
  const reply = {
    messageId: 'reply',
    parentMessageId: 'user',
    text: 'Hi',
    updatedAt: stamp,
    isCreatedByUser: false,
    conversationId: id,
  } as TMessage;
  const submission = {
    userMessage: { ...user },
    conversation: { conversationId: id },
    clientRequestId: 'request',
  } as TSubmission;
  const host = createHost();
  const restored = jest.fn();
  Object.assign(host.pane, { recoverFirstUrl: restored });
  const messages = [user, reply];
  const terminal = {
    createdAt: epoch,
    status: 'complete' as const,
    userMessageId: 'user',
    responseMessageId: 'reply',
    clientRequestId: 'request',
  };
  jest
    .mocked(host.fetchStatus)
    .mockResolvedValue({ active: false, generationProtocolVersion: 1, terminalOutcome: terminal });
  jest.mocked(host.cache.fetchMessages).mockResolvedValue(messages);
  jest.mocked(host.cache.fetchConversation).mockResolvedValue({
    conversationId: id,
    endpoint: null,
    title: null,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const run = new ResumableRun();
  run.optimisticStreamIds.add(id);
  run.submission = submission;
  const sub = new ResumableSubscription(run, host, {
    submission,
    streamId: id,
    generationCreatedAt: epoch,
    generationProtocolVersion: 1,
    isResume: false,
  });
  sub.claim();
  const reconcile = () => recoverMissingStream({ sub, host, applyPendingAction: jest.fn() });
  return { terminal, user, reply, messages, submission, host, run, sub, restored, reconcile };
}

it('adopts a persisted first response once without replaying the request or clearing drafts', async () => {
  const { reconcile, restored, submission, host } = fixture();
  await reconcile();
  await reconcile();
  expect(restored).toHaveBeenCalledTimes(1);
  expect(restored).toHaveBeenCalledWith(submission, true);
  expect(host.pane.clearComposerDrafts).not.toHaveBeenCalled();
  expect(host.start).not.toHaveBeenCalled();
});

it.each([
  ['different conversation', { conversationId: 'other' }],
  ['different parent', { parentMessageId: 'other' }],
  ['incomplete', { unfinished: true }],
  ['failed', { error: true }],
  ['earlier generation', { updatedAt: new Date(epoch - 1).toISOString() }],
  ['empty', { text: '' }],
  ['temporary', { isTemporary: true }],
  ['user-authored', { isUserSubmitted: true }],
])('refuses a %s response', async (_, change) => {
  const { reply, reconcile, restored, submission } = fixture();
  Object.assign(reply, change);
  await reconcile();
  expect(restored).toHaveBeenCalledWith(submission, false);
});

it.each([
  'absent',
  'wrong user message',
  'duplicate',
  'stopped',
  'deleted',
  'read failed',
  'different workspace',
])('keeps recovery manual when %s', async (condition) => {
  const { user, reply, messages, reconcile, restored, submission, host } = fixture();
  if (condition === 'absent') messages.pop();
  if (condition === 'wrong user message') user.text = 'Other';
  if (condition === 'duplicate') messages.push({ ...reply });
  if (condition === 'stopped') jest.mocked(host.queue.isStopped).mockReturnValue(true);
  if (condition === 'deleted')
    jest.mocked(host.cache.fetchConversation).mockResolvedValue(undefined);
  if (condition === 'read failed')
    jest.mocked(host.cache.fetchMessages).mockRejectedValue(Error('offline'));
  if (condition === 'different workspace') submission.conversation.chatProjectId = 'elsewhere';
  await reconcile();
  expect(restored).toHaveBeenCalledWith(submission, false);
});

it('refuses a stale final read after another submission takes ownership', async () => {
  const { run, reconcile, restored, host } = fixture();
  jest.mocked(host.cache.fetchConversation).mockImplementationOnce(async () => {
    run.submission = null;
    return undefined;
  });
  await reconcile();
  expect(restored).not.toHaveBeenCalled();
});

it.each([
  ['cancelled', { status: 'aborted' }],
  ['old epoch', { createdAt: 1 }],
  ['previous submission', { clientRequestId: 'other' }],
  ['different user ID', { userMessageId: 'other' }],
  ['different reply', { responseMessageId: 'other' }],
])('rejects a %s terminal record', async (_, change) => {
  const { terminal, reconcile, restored, submission } = fixture();
  Object.assign(terminal, change);
  await reconcile();
  expect(restored).toHaveBeenCalledWith(submission, false);
});

it('requires affirmative terminal evidence even with two persisted records', async () => {
  const { host, reconcile, restored, submission } = fixture();
  jest.mocked(host.fetchStatus).mockResolvedValue({ active: false });
  await reconcile();
  expect(restored).toHaveBeenCalledWith(submission, false);
});
