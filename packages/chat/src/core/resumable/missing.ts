import { Constants } from 'librechat-data-provider';
import type { TMessage, TSubmission } from 'librechat-data-provider';
import type { StreamStatusResponse } from './host';
import type { TerminalContext } from './terminal';
import {
  restoreLiveStatus,
  handoffToReplacement,
  settleOptimisticConversation,
  clearPendingApprovalForTerminal,
  clearAttachedGenerationCreatedAt,
} from './terminal';
import { GENERATION_PROTOCOL_VERSION, supportsGenerationProtocolV2 } from '../protocol';
import { isInitialNewConversation } from './messages';
import { getRecoverySteerId } from './start';

// A host may defer first-chat URL adoption until the first terminal
// response. Its route and account guards remain local to that host.
type RecoveryPane = TerminalContext['host']['pane'] & {
  recoverFirstUrl?: (submission: TSubmission, verified: boolean) => void;
};

function persistedFirstReply(
  { sub, host }: TerminalContext,
  status: StreamStatusResponse | undefined,
  messages: TMessage[] | undefined,
): boolean {
  const { submission, streamId, generationCreatedAt: epoch } = sub;
  const terminal = status?.terminalOutcome;
  if (
    status?.active !== false ||
    status.isTemporary ||
    (status.status != null && status.status !== 'complete') ||
    status.pendingAction != null ||
    status.resumeState?.pendingAction != null ||
    (status.streamId != null && status.streamId !== streamId) ||
    (status.createdAt != null && status.createdAt !== epoch) ||
    epoch == null ||
    host.queue.isStopped(streamId, epoch) ||
    host.queue.isStopped(Constants.NEW_CONVO, epoch) ||
    submission.isTemporary ||
    submission.isEdited ||
    submission.isRegenerate ||
    submission.isContinued ||
    submission.compact ||
    messages?.length !== 2 ||
    messages.some(
      (m) =>
        m.conversationId !== streamId ||
        !m.messageId ||
        m.error ||
        m.unfinished ||
        m.isTemporary ||
        m.expiredAt,
    )
  )
    return false;

  const user = messages.find((m) => m.isCreatedByUser === true);
  const reply = messages.find((m) => m.isCreatedByUser === false);
  // Custom endpoints allocate the stored user id server-side. The pane
  // independently verifies the user + clientRequestId derived stream id.
  return (
    user != null &&
    reply != null &&
    user.parentMessageId === Constants.NO_PARENT &&
    user.text === submission.userMessage.text &&
    reply.parentMessageId === user.messageId &&
    reply.messageId !== user.messageId &&
    !reply.isUserSubmitted &&
    Date.parse(reply.updatedAt ?? reply.createdAt ?? '') >= epoch &&
    (!!reply.text?.trim() ||
      !!reply.content?.some(
        (part) => part?.type === 'text' && typeof part.text === 'string' && part.text.trim(),
      )) &&
    terminal?.status === 'complete' &&
    terminal.createdAt === epoch &&
    terminal.responseMessageId === reply.messageId &&
    terminal.userMessageId === user.messageId &&
    terminal.clientRequestId != null &&
    terminal.clientRequestId === submission.clientRequestId
  );
}

/**
 * A 404 from the stream route: the job completed and was cleaned up, and its messages are
 * persisted. Refetches and reconciles them before recovering local steers (the final response
 * may contain an applied steer whose live event was missed), unless a status read shows the
 * generation, or a newer one, still running.
 */
export async function recoverMissingStream(ctx: TerminalContext): Promise<void> {
  const { sub, host } = ctx;
  const { run, generationCreatedAt, generationProtocolVersion } = sub;
  const currentStreamId = sub.streamId;
  const convoId = sub.submission.conversation?.conversationId;
  host.logger.log('ResumableSSE', 'Stream 404, invalidating messages for:', convoId);
  // Keep the UI non-idle while the status read decides whether this is
  // terminal cleanup or a handoff to a newer generation epoch.
  run.reconnectAttempt = Math.max(run.reconnectAttempt, 1);
  run.cancelSteerRetryFrames();
  sub.close();
  /** Terminal: drop any in-flight live estimate so the gauge doesn't
   *  keep counting stale streamed output after the stream ends */
  host.events.resetLive(sub.liveSubmission());
  const recoverUrl =
    sub.startedAsNewConversation && convoId === currentStreamId
      ? (host.pane as RecoveryPane).recoverFirstUrl
      : undefined;
  // Preserve unsent follow-up text and attachments while recovering.
  if (!recoverUrl)
    host.pane.clearComposerDrafts(convoId, {
      includeNewChatDraft:
        !convoId ||
        convoId === Constants.NEW_CONVO ||
        run.optimisticStreamIds.has(currentStreamId) ||
        isInitialNewConversation(sub.submission),
    });
  host.events.clearStepMaps();
  if (convoId) host.cache.removeStreamStatus(convoId);
  const recoveryConvoId = convoId ?? currentStreamId;
  // The status replay is owner-gated and non-destructive; creating a
  // recovered follow-up consumes its exact source. Prefer these
  // authoritative leftovers over guessing from local chips.
  let status: StreamStatusResponse | undefined;
  let confirmedV2Terminal = false;
  try {
    status = await host.fetchStatus(recoveryConvoId);
    if (!sub.isCurrent()) {
      return;
    }
    if (
      generationProtocolVersion === GENERATION_PROTOCOL_VERSION &&
      !supportsGenerationProtocolV2(status)
    ) {
      sub.scheduleReattach(1_000);
      return;
    }
    if (
      status.active === true &&
      status.createdAt != null &&
      (generationCreatedAt == null || status.createdAt !== generationCreatedAt)
    ) {
      const handedOff = await handoffToReplacement(ctx, recoveryConvoId, status);
      if (!sub.isCurrent()) {
        return;
      }
      if (handedOff) {
        return;
      }
      /** Legacy generations have no replacement-handoff contract.
       * Never attach this submission to a different epoch. */
      sub.scheduleReattach(1_000);
      return;
    }
    if (status.active === true) {
      /** A stream lookup can briefly lose its routing record while the
       * authoritative job status still proves the same generation is
       * alive. Preserve ownership and retry the attachment instead of
       * publishing a terminal run-end (which could auto-drain queued
       * text into a still-running generation). */
      const activeStreamId = status.streamId ?? currentStreamId;
      host.cache.setStreamStatus(recoveryConvoId, status);
      if (status.createdAt != null) {
        host.pane.setGenerationEpoch(
          recoveryConvoId,
          status.createdAt,
          undefined,
          generationProtocolVersion,
        );
      }
      host.cache.addActiveJob(activeStreamId);
      restoreLiveStatus(ctx, recoveryConvoId, status, status.createdAt, generationProtocolVersion);
      host.pane.setIsSubmitting(true);
      host.pane.setShowStopButton(status.createdAt != null);
      run.reconnectAttempt = Math.max(run.reconnectAttempt, 1);
      sub.scheduleReattach(1_000, activeStreamId, status.createdAt);
      return;
    }
    confirmedV2Terminal =
      generationProtocolVersion === GENERATION_PROTOCOL_VERSION &&
      supportsGenerationProtocolV2(status);
  } catch (error) {
    if (!sub.isCurrent()) {
      return;
    }
    host.logger.warn('ResumableSSE', 'Could not recover parked steers after 404', {
      conversationId: recoveryConvoId,
      error,
    });
  }

  let persistedMessages: TMessage[] | undefined;
  if (convoId) {
    try {
      await host.cache.invalidateMessages(convoId, 'none');
      if (!sub.isCurrent()) {
        return;
      }
      // The first stream can finish before CREATED mounts the saved-chat query.
      const fetched = await host.cache.fetchMessages(convoId, true);
      if (!sub.isCurrent()) {
        return;
      }
      if (Array.isArray(fetched)) {
        persistedMessages = fetched;
      }
    } catch (error) {
      if (!sub.isCurrent()) {
        return;
      }
      host.logger.warn('ResumableSSE', 'Could not reconcile persisted messages after 404', {
        conversationId: convoId,
        error,
      });
    }
  }
  const reconciledIds = new Set(persistedMessages ? host.steers.appliedIds(persistedMessages) : []);
  if (persistedMessages) {
    host.steers.settleApplied(recoveryConvoId, persistedMessages);
  }

  if (status != null) {
    const canRecoverTerminalSteers = generationProtocolVersion === 1 || confirmedV2Terminal;
    const unrecovered = canRecoverTerminalSteers ? (status.unrecoveredSteers ?? []) : [];
    if (unrecovered.length > 0) {
      const recoverySteerId = getRecoverySteerId(sub.submission);
      host.steers.convertToQueued(recoveryConvoId, unrecovered, {
        generationProtocolVersion,
        ...(recoverySteerId != null && {
          allowPreviouslyConvertedIds: [recoverySteerId],
        }),
      });
      for (const steer of unrecovered) {
        reconciledIds.add(steer.steerId);
        if (steer.clientSteerId) {
          reconciledIds.add(steer.clientSteerId);
        }
      }
    }
  }

  host.cache.removeActiveJob(currentStreamId);
  clearAttachedGenerationCreatedAt(ctx);
  clearPendingApprovalForTerminal(ctx, recoveryConvoId);
  if (!(await settleOptimisticConversation(ctx, recoveryConvoId))) {
    return;
  }
  if (persistedMessages) {
    host.messages.set(persistedMessages);
  }
  if (recoverUrl && sub.isCurrent() && !sub.retired) {
    let verified = false;
    if (persistedFirstReply(ctx, status, persistedMessages)) {
      try {
        const saved = await host.cache.fetchConversation(currentStreamId);
        verified =
          saved?.conversationId === currentStreamId &&
          !saved.isTemporary &&
          !saved.expiredAt &&
          (saved.chatProjectId ?? null) === (sub.submission.conversation.chatProjectId ?? null);
      } catch {
        // A missing or inaccessible record cannot grant a new route.
      }
    }
    if (!sub.isCurrent() || sub.retired) return;
    recoverUrl(sub.submission, verified && persistedFirstReply(ctx, status, persistedMessages));
  }
  sub.retired = true;
  host.pane.setIsSubmitting(false);
  host.pane.setShowStopButton(false);

  // Only infer recovery from local accepted chips after the persisted
  // final was successfully inspected. If that fetch failed, their
  // applied-vs-leftover outcome is unknown and converting could send
  // already-applied words twice.
  if (persistedMessages && (generationProtocolVersion === 1 || confirmedV2Terminal)) {
    host.steers.convertLocalToQueued(recoveryConvoId, {
      excludeSteerIds: reconciledIds,
      generationProtocolVersion,
    });
  }
  // The true outcome is unknown here (job record already cleaned up):
  // a non-'completed' outcome releases parked interrupt flags without
  // auto-sending queued messages the user may not want fired. A run this
  // pane left and came back to is the exception: the history just read
  // names its response by epoch, which is the outcome it would have had.
  // History read before the job finished may not hold that response yet, or
  // may hold only the unfinished snapshot saved when the pane left, so a
  // marker that read leaves unresolved or stopped outlives this end for the
  // next visit, which reads history after the job is known to be done.
  const detached =
    status?.active === false
      ? host.pane.resolveDetachedEnd(recoveryConvoId, persistedMessages, status.terminalOutcome)
      : { resolvable: true, end: null };
  const detachedResolvable = detached.resolvable;
  const detachedEnd = detached.end;
  host.pane.publishRunEnd(
    {
      conversationId: recoveryConvoId,
      outcome: 'aborted',
      endedAt: run.scheduler.now(),
      ...detachedEnd,
      startedAsNewConvo: run.optimisticStreamIds.has(currentStreamId),
    },
    {
      retainDetached:
        detachedResolvable && (detachedEnd == null || detachedEnd.outcome === 'aborted'),
    },
  );
  host.pane.setStreamId(null);
  run.releaseStream(currentStreamId);
  run.reconnectAttempt = 0;
}
