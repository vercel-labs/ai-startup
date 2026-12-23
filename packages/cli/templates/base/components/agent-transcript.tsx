"use client";

import {
  failure,
  type InteractionRequest,
  openInteractions,
  signInEnding,
  turns,
} from "eve/events";
import type {
  EveInteractionPart,
  EveMessagePart,
  UseEveAgentReturn,
} from "eve/react";
import { memo, useState } from "react";
import {
  ActivityFeed,
  FileActivity,
  isActivityTool,
  ScheduleReceipt,
} from "@/components/agent-activity";
import {
  type ApprovalCall,
  ApprovalDetails,
} from "@/components/agent-approval";
import { QuotaNotice, StoppedReply } from "@/components/agent-notice";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageResponse,
  webResponseComponents,
} from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { replyFailure } from "@/lib/agent/errors";
import { appStopReason, cutShort, unsentText } from "@/lib/agent/turn";
import { isWebTool } from "@/lib/agent/web";
import { cn } from "@/lib/utils";

// A connection that needs the user's own account holds the turn until they
// authorize, so the sign-in link has to be rendered for the turn to continue.
// eve runs the held call once the callback lands. Declining is a steered
// message rather than a cancel: steering ends the held sign-in, and the turn
// carries on without that service.
function signInName(part: EveInteractionPart) {
  const challenge = part.request.signIn;
  return challenge?.displayName ?? challenge?.name ?? "the service";
}

function SignInPrompt({
  part,
  onSkip,
}: {
  part: EveInteractionPart;
  onSkip: () => void;
}) {
  const name = signInName(part);
  if (part.status === "settled") {
    // Later eve releases can add outcomes, so anything but a person's
    // acceptance reads through eve's own wording.
    const ending = part.outcome ? signInEnding(part.outcome) : "cancelled";
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {ending === "connected"
          ? `${name} connected.`
          : `${name} sign-in ${ending}.`}
      </p>
    );
  }
  const url = part.request.signIn?.url;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-sm">
      <span>{part.request.prompt}</span>
      {url && (
        <Button asChild size="sm">
          <a href={url} target="_blank" rel="noreferrer">
            Sign in with {name}
          </a>
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={onSkip}>
        Not now
      </Button>
    </div>
  );
}

// eve also parks a turn when it needs a plain answer: a tool approval, or a
// continuation prompt once a session reaches its usage limit. Nothing resumes
// the turn until one is submitted, so an unrendered request looks like a hang.
// The usage prompt belongs to no tool call, which is why requests are read
// from the session view's open interactions rather than from tool parts.
function InputRequestPrompt({
  request,
  call,
  disabled,
  onRespond,
}: {
  request: InteractionRequest;
  call?: ApprovalCall;
  disabled: boolean;
  onRespond: (answer: { optionId?: string; text?: string }) => void;
}) {
  const [text, setText] = useState("");
  const options = request.options ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border p-4 text-sm">
      <p className="font-medium wrap-anywhere">
        {call?.name === "schedule__tasks__create"
          ? "Create this schedule?"
          : request.prompt}
      </p>
      {request.kind === "approval" && call && <ApprovalDetails call={call} />}
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant={
                option.style === "danger"
                  ? "destructive"
                  : option.style === "primary"
                    ? "default"
                    : "outline"
              }
              title={option.description}
              disabled={disabled}
              onClick={() => onRespond({ optionId: option.id })}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}
      {(request.allowFreeform || options.length === 0) && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = text.trim();
            if (!value) return;
            setText("");
            onRespond({ text: value });
          }}
        >
          <Input
            aria-label="Response"
            value={text}
            maxLength={2_000}
            onChange={(event) => setText(event.target.value)}
            disabled={disabled}
          />
          <Button type="submit" size="sm" disabled={disabled || !text.trim()}>
            Submit
          </Button>
        </form>
      )}
    </div>
  );
}

// Whether the transcript puts anything on screen for a message. Step
// boundaries, empty text, and eve's hidden discovery step all draw nothing, so
// a message made only of those has no row to occupy.
export function drawn(message: { parts: readonly EveMessagePart[] }) {
  return message.parts.some((part) => {
    if (part.type === "text") return part.text.length > 0;
    if (part.type === "tool") return isActivityTool(part);
    // Only sign-ins render in the transcript; budget prompts and questions
    // render below it from the open interactions.
    if (part.type === "interaction") return part.request.kind === "sign-in";
    return part.type === "file";
  });
}

type TranscriptProps = {
  agent: UseEveAgentReturn;
  messages: UseEveAgentReturn["messages"];
  busy: boolean;
  pendingFirst: boolean;
  quotaDenied: boolean;
  responding: boolean;
  send: (override?: string, retryOf?: string) => void;
  respond: (id: string, response: { optionId?: string; text?: string }) => void;
};

export const AgentTranscript = memo(function AgentTranscript({
  agent,
  messages,
  busy,
  pendingFirst,
  quotaDenied,
  responding,
  send,
  respond,
}: TranscriptProps) {
  const openInputs = openInteractions(agent.view).filter(
    (open) => open.request.kind !== "sign-in",
  );
  // A failed model call, such as an AI Gateway plan without access to the
  // model, ends the turn with nothing to show and leaves the session waiting
  // for the next message, so the failure is read from the view.
  const lastTurn = turns(agent.view).at(-1);
  const lastFailure =
    !busy && lastTurn ? failure(agent.view, lastTurn.turnId) : undefined;
  const failedTurn =
    lastTurn && lastFailure
      ? { turnId: lastTurn.turnId, ...lastFailure }
      : undefined;
  const stopReason =
    !busy && lastTurn
      ? appStopReason(agent.events, lastTurn.turnId)
      : undefined;
  const truncatedTurn =
    !busy && !stopReason && lastTurn && cutShort(agent.events, lastTurn.turnId)
      ? lastTurn.turnId
      : undefined;
  const lastUserMessage = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const currentTurnHasActivity = messages
    .slice(lastUserMessage + 1)
    .some((message) => message.role === "assistant" && drawn(message));
  const resuming = agent.status === "resuming";
  const showingInitialWait = busy && !resuming && !currentTurnHasActivity;
  // eve opens an assistant message as soon as the turn starts, before any text
  // or tool call is on it. Rendering that empty message would still claim a row
  // and the gap above it, which is what shoved the waiting indicator down a
  // line mid-wait. It joins the transcript once it has something to show.
  const visible = messages.filter(drawn);
  type VisibleMessage = (typeof visible)[number];
  const transcript: Array<{
    id: string;
    role: VisibleMessage["role"];
    messages: VisibleMessage[];
  }> = [];
  for (const message of visible) {
    const previous = transcript.at(-1);
    if (message.role === "assistant" && previous?.role === "assistant") {
      previous.messages.push(message);
    } else {
      transcript.push({
        id: message.id,
        role: message.role,
        messages: [message],
      });
    }
  }
  return (
    <Conversation aria-label="Conversation" className="min-h-0 flex-1">
      <ConversationContent
        aria-label="Agent conversation"
        scrollClassName="overscroll-none"
        className="mx-auto w-full max-w-3xl gap-6 px-0"
      >
        {resuming && !transcript.length && (
          <Spinner
            aria-label="Loading conversation"
            className="mx-auto text-muted-foreground"
          />
        )}
        {transcript.map((group, groupIndex) => {
          const mine = group.role === "user";
          const parts = group.messages.flatMap((message) => message.parts);
          const hasWebActivity = parts.some(
            (part) => isActivityTool(part) && isWebTool(part),
          );
          const groupBusy =
            busy && !mine && groupIndex === transcript.length - 1;
          const unsent =
            mine && !(pendingFirst && groupIndex === transcript.length - 1)
              ? unsentText(group.messages[0])
              : undefined;
          return (
            <article
              key={group.id}
              aria-label={
                mine ? (unsent === undefined ? "Sent" : "Not sent") : "Reply"
              }
            >
              <Message from={group.role}>
                <MessageContent className={cn(!mine && "w-full")}>
                  {!mine && <ActivityFeed busy={groupBusy} parts={parts} />}
                  {group.messages.map((message, messageIndex) =>
                    message.parts.map((part, partIndex) => {
                      const key = `${messageIndex}:${partIndex}`;
                      switch (part.type) {
                        case "text":
                          if (!part.text) return null;
                          // Only the agent writes markdown. A user's own
                          // text stays literal so it is never reinterpreted.
                          return mine ? (
                            <p
                              key={`text:${key}`}
                              className="whitespace-pre-wrap"
                            >
                              {part.text}
                            </p>
                          ) : (
                            <MessageResponse
                              key={`text:${key}`}
                              components={
                                hasWebActivity
                                  ? webResponseComponents
                                  : undefined
                              }
                              className="sd-prose space-y-0"
                              mode={
                                part.state === "streaming"
                                  ? "streaming"
                                  : "static"
                              }
                            >
                              {part.text}
                            </MessageResponse>
                          );
                        case "interaction":
                          return part.request.kind === "sign-in" ? (
                            <SignInPrompt
                              key={part.interactionId}
                              part={part}
                              onSkip={() =>
                                void send(
                                  `Skip signing in to ${signInName(part)}. Answer without it, and do not start that sign-in again unless I ask.`,
                                )
                              }
                            />
                          ) : null;
                        case "tool":
                          return (
                            <ScheduleReceipt key={part.callId} part={part} />
                          );
                        case "file":
                          return (
                            <FileActivity
                              key={`file:${key}`}
                              filename={part.filename}
                              mediaType={part.mediaType}
                            />
                          );
                        default:
                          // Tools and open requests render separately.
                          return null;
                      }
                    }),
                  )}
                </MessageContent>
              </Message>
              {unsent !== undefined && (
                <p className="mt-1 flex items-center justify-end gap-1 text-xs text-muted-foreground">
                  Not sent.
                  {parts.some((part) => part.type === "file") ||
                  /(^|\n)\[file: /.test(unsent) ? (
                    "Check the attachments before resending."
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={busy || resuming || openInputs.length > 0}
                      onClick={() => void send(unsent, group.id)}
                    >
                      Retry
                    </Button>
                  )}
                </p>
              )}
            </article>
          );
        })}
        {showingInitialWait && (
          <article aria-label="Reply">
            <Message from="assistant">
              <MessageContent className="w-full">
                <ActivityFeed busy parts={[]} />
              </MessageContent>
            </Message>
          </article>
        )}
        {openInputs.map(({ interactionId, request, call }) => (
          <article key={interactionId} aria-label="Reply">
            <Message from="assistant">
              <MessageContent>
                <InputRequestPrompt
                  request={request}
                  call={call}
                  disabled={responding || resuming}
                  onRespond={(answer) => void respond(interactionId, answer)}
                />
              </MessageContent>
            </Message>
          </article>
        ))}
        {(quotaDenied || stopReason) && (
          <article aria-label="Reply">
            <Message from="assistant">
              <MessageContent>
                {stopReason && !quotaDenied ? (
                  <StoppedReply key={lastTurn?.turnId} reason={stopReason} />
                ) : (
                  <QuotaNotice />
                )}
              </MessageContent>
            </Message>
          </article>
        )}
        {truncatedTurn && (
          <article aria-label="Reply">
            <Message from="assistant">
              <MessageContent>
                <p role="status" className="text-muted-foreground">
                  This reply was cut short because it reached the length limit.
                  Ask the assistant to continue.
                </p>
              </MessageContent>
            </Message>
          </article>
        )}
        {failedTurn && (
          <article aria-label="Reply">
            <Message from="assistant">
              <MessageContent>
                <p role="alert" className="text-destructive">
                  {replyFailure(failedTurn.message)}
                </p>
              </MessageContent>
            </Message>
          </article>
        )}
      </ConversationContent>
      <ConversationScrollButton aria-label="Scroll to end" />
    </Conversation>
  );
});
