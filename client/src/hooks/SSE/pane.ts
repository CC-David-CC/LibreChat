import { useMemo, useCallback, useLayoutEffect, useRef } from 'react';
import { v4, v5 } from 'uuid';
import { useToastContext } from '@librechat/client';
import type { TSubmission } from 'librechat-data-provider';
import { useChatSettings } from '~/Providers/ChatSettingsContext';
import { useStore, useSetAtom } from 'jotai';
import { Constants } from 'librechat-data-provider';
import { isStoppedRun, resolveDetachedRunEnd, clearMatchingDrainAfterAbort } from '@librechat/chat';
import {
  abortScrollFamily,
  detachFirstQueue,
  settleFirstQueue,
  requestDetachedResume,
  showStopButtonByIndex,
  submissionByIndex,
  runEndByIndex,
  settleDetachedRun,
  isDetachedRunManual,
  clearSupersededRunMarkers,
  detachedRunByConvoId,
  drainAfterAbortByIndex,
  stopRequestedByConvoId,
  pendingApprovalActionFamily,
} from '@librechat/chat/react';
import type { ResumableRun, ResumablePane, ResumableQueue, RunEnd } from '@librechat/chat';
import type { EventHandlerParams } from '@librechat/chat/react';
import { clearComposerDrafts, resolveRunEndTarget } from '~/utils';
import { activeRunFamily } from './atoms';

type NavigationEvents = EventTarget & { currentEntry?: object | null };

function routeEvents(): NavigationEvents | undefined {
  const nav = (window as Window & { navigation?: NavigationEvents }).navigation;
  if (
    nav &&
    'oncurrententrychange' in nav &&
    typeof nav.addEventListener === 'function' &&
    typeof nav.removeEventListener === 'function'
  )
    return nav;
}

const replaceNewConversationUrl = (conversationId: string) => {
  if (window.location.pathname !== `/c/${Constants.NEW_CONVO}`) {
    return;
  }

  window.history.replaceState(
    window.history.state,
    '',
    `/c/${conversationId}${window.location.search}`,
  );
};

/**
 * The pane's controls and run bookkeeping as a resumable run drives them, and the run markers
 * the queue drain reads for a conversation the pane may leave mid-run.
 */
export default function useResumablePane({
  run,
  runIndex,
  isAddedRequest,
  setStreamId,
  refreshBalance,
  setIsSubmitting,
  setConversation,
  newConversation,
  setGenerationEpoch,
}: Pick<EventHandlerParams, 'setIsSubmitting' | 'setConversation' | 'newConversation'> & {
  run: ResumableRun;
  runIndex: number;
  isAddedRequest: boolean;
  setStreamId: (streamId: string | null) => void;
  refreshBalance: () => void;
  setGenerationEpoch: ResumablePane['setGenerationEpoch'];
}): { pane: ResumablePane; queue: ResumableQueue } {
  const jotaiStore = useStore();
  const setActiveRunId = useSetAtom(activeRunFamily(runIndex));
  const setAbortScroll = useSetAtom(abortScrollFamily(runIndex));
  const setSubmission = useSetAtom(submissionByIndex(runIndex));
  const setShowStopButton = useSetAtom(showStopButtonByIndex(runIndex));

  const publishRunEnd = useSetAtom(runEndByIndex(runIndex));
  const setRunEnd = useCallback(
    (end: RunEnd, options?: { retainDetached?: boolean }) => {
      run.runEndPublished = true;
      /** The run's end reached the drain here, so a marker this pane left for the same run is
       *  settled and must not be resolved a second time on a later visit. A provisional end that
       *  cannot drain the queue keeps the marker, so a later read of history can still settle it. */
      if (options?.retainDetached !== true) {
        settleDetachedRun(jotaiStore, end);
      }
      publishRunEnd(end);
    },
    [jotaiStore, publishRunEnd, run],
  );
  const setDrainAfterAbort = useSetAtom(drainAfterAbortByIndex(runIndex));
  const clearDrainAfterAbort = useCallback(
    (conversationId: string, generationCreatedAt?: number) => {
      if (generationCreatedAt == null) {
        return;
      }
      /**
       * Reconciliation often crosses async query boundaries. By the time an old generation
       * settles, this pane may have armed "interrupt & send" for a new conversation or
       * generation. A functional setter applies against the latest value, so only the exact
       * intent owned by this terminal path is consumed.
       */
      setDrainAfterAbort((armed) =>
        clearMatchingDrainAfterAbort(armed, conversationId, generationCreatedAt),
      );
    },
    [setDrainAfterAbort],
  );

  const { auth, getPaneConversations } = useChatSettings();
  const { showToast } = useToastContext();
  const draft = useRef<{
    id: string;
    submission: TSubmission;
    href: string;
    entry?: object | null;
  } | null>(null);
  const owner = auth.user?.id;
  const embedded = runIndex === 0 && !isAddedRequest && auth.user?.provider === 'webos';
  const session = useMemo(
    () => ({ active: false, navigation: undefined as NavigationEvents | undefined }),
    [owner, auth.token, auth.user?.tenantId, auth.isAuthenticated],
  );
  useLayoutEffect(() => {
    if (!embedded) return;
    session.active = true;
    const retire = () => {
      draft.current = null;
    };
    const nav = routeEvents();
    session.navigation = nav;
    const frame = window.frameElement;
    const resize =
      frame && typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            if (!frame.getClientRects().length) retire();
          })
        : undefined;
    if (frame) resize?.observe(frame);
    nav?.addEventListener('currententrychange', retire);
    window.addEventListener('popstate', retire);
    window.addEventListener('pagehide', retire);
    document.addEventListener('visibilitychange', retire);
    return () => {
      session.active = false;
      session.navigation = undefined;
      resize?.disconnect();
      retire();
      nav?.removeEventListener('currententrychange', retire);
      window.removeEventListener('popstate', retire);
      window.removeEventListener('pagehide', retire);
      document.removeEventListener('visibilitychange', retire);
    };
  }, [embedded, session]);

  const webosFirst = useMemo(() => {
    if (!embedded || !owner || !auth.isAuthenticated || !auth.token) return {};
    const newPath = '/ai-chat/c/new';
    const current = () => jotaiStore.get(submissionByIndex(runIndex));
    return {
      replaceNewConversationUrl(id: string) {
        if (window.location.pathname !== newPath) return replaceNewConversationUrl(id);
        const submission = current();
        if (session.active && submission?.clientRequestId) {
          draft.current = {
            id,
            submission,
            href: window.location.href,
            entry: session.navigation?.currentEntry,
          };
        }
      },
      recoverFirstUrl(submission: TSubmission, verified: boolean) {
        const pending = draft.current;
        const id = submission.conversation.conversationId;
        if (
          !session.active ||
          !pending ||
          pending.id !== id ||
          !id ||
          current() !== pending.submission ||
          run.submission !== submission ||
          !submission.clientRequestId ||
          submission.clientRequestId !== pending.submission.clientRequestId ||
          submission.userMessage.messageId !== pending.submission.userMessage.messageId ||
          window.location.pathname !== newPath ||
          document.visibilityState !== 'visible' ||
          (window.frameElement && !window.frameElement.getClientRects().length)
        )
          return;
        draft.current = null;
        const primary = getPaneConversations().find((p) => String(p.index) === '0');
        if (
          !primary ||
          (primary.conversationId !== Constants.NEW_CONVO && primary.conversationId !== id)
        )
          return;
        // Same derivation as ResumableAgentController for authenticated new chats.
        const expected = v5(
          owner + ':' + submission.clientRequestId,
          'd7f2518c-94b8-4fe8-97ad-2d4bdb2c9f43',
        );
        // popstate misses history.replaceState, including a round trip to
        // another chat. An unchanged address alone cannot prove ownership.
        if (
          verified &&
          id === expected &&
          pending.entry &&
          pending.href === window.location.href &&
          session.navigation === routeEvents() &&
          pending.entry === session.navigation?.currentEntry
        ) {
          try {
            const url = new URL(pending.href);
            url.pathname = '/ai-chat/c/' + id;
            window.history.replaceState(window.history.state, '', url);
            return;
          } catch {
            // A denied history write must not interrupt terminal cleanup.
          }
        }
        showToast({
          status: 'warning',
          message: 'Open the saved conversation from Chats to reconnect its tools.',
        });
      },
    };
  }, [
    auth.isAuthenticated,
    auth.token,
    embedded,
    getPaneConversations,
    jotaiStore,
    owner,
    run,
    runIndex,
    session,
    showToast,
  ]);

  const pane = useMemo<ResumablePane>(
    () => ({
      setIsSubmitting,
      setShowStopButton,
      setSubmission,
      setStreamId,
      setGenerationEpoch,
      setPendingAction: (conversationId, action) =>
        jotaiStore.set(pendingApprovalActionFamily(conversationId), action),
      clearComposerDrafts: (conversationId, options) =>
        clearComposerDrafts(runIndex, conversationId, options),
      publishRunEnd: setRunEnd,
      setAbortScroll,
      setConversation,
      ownsSubmission: (submission) => jotaiStore.get(submissionByIndex(runIndex)) === submission,
      startNewConversation: newConversation
        ? () => newConversation({ template: { conversationId: String(Constants.NEW_CONVO) } })
        : undefined,
      replaceNewConversationUrl,
      ...webosFirst,
      renewActiveRun: () => setActiveRunId(v4()),
      runEndTarget: resolveRunEndTarget,
      clearDrainAfterAbort,
      refreshBalance,
      updateConversation: isAddedRequest ? undefined : setConversation,
      resolveDetachedEnd: (conversationId, messages, terminal) => {
        const detachedRun = jotaiStore.get(detachedRunByConvoId(conversationId));
        const resolvable =
          detachedRun != null && !isDetachedRunManual(jotaiStore.get, conversationId, detachedRun);
        return {
          resolvable,
          end:
            resolvable && (messages != null || terminal != null)
              ? resolveDetachedRunEnd(conversationId, detachedRun, messages, terminal)
              : null,
        };
      },
    }),
    [
      webosFirst,
      jotaiStore,
      runIndex,
      isAddedRequest,
      setStreamId,
      refreshBalance,
      setIsSubmitting,
      setConversation,
      newConversation,
      setActiveRunId,
      setAbortScroll,
      setSubmission,
      setShowStopButton,
      setGenerationEpoch,
      setRunEnd,
      clearDrainAfterAbort,
    ],
  );
  const queue = useMemo<ResumableQueue>(
    () => ({
      clearSupersededMarkers: (conversationId, isSameGeneration) =>
        clearSupersededRunMarkers(jotaiStore, conversationId, isSameGeneration),
      detachFirstQueue: (submission, conversationId) =>
        detachFirstQueue(
          jotaiStore,
          submission.clientRequestId ?? submission.userMessage.messageId,
          conversationId,
        ),
      settleFirstQueue: (submission, conversationId, generationCreatedAt, responseMessageId) => {
        const request = submission.clientRequestId ?? submission.userMessage.messageId;
        if (settleFirstQueue(jotaiStore, request, conversationId) && conversationId) {
          jotaiStore.set(detachedRunByConvoId(conversationId), {
            generationCreatedAt,
            clientRequestId: submission.clientRequestId,
            userMessageId: submission.userMessage.messageId,
            confirmedResponseMessageId: responseMessageId,
          });
          requestDetachedResume(jotaiStore, conversationId);
        }
      },
      isStopped: (conversationId, generationCreatedAt) =>
        isStoppedRun(jotaiStore.get(stopRequestedByConvoId(conversationId)), generationCreatedAt),
      rememberDetachedRun: (conversationId, detachedRun) =>
        jotaiStore.set(detachedRunByConvoId(conversationId), detachedRun),
    }),
    [jotaiStore],
  );
  return { pane, queue };
}
