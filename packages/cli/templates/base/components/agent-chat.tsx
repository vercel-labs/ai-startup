"use client";

import {
  activeTurn,
  failure,
  type InteractionRequest,
  openInteractions,
  signInEnding,
  turns,
} from "eve/events";
import { ClientError } from "eve/client";
import { QuotaNotice, StoppedReply } from "@/components/agent-notice";
import {
  replyFailure,
  requestFailure,
  sessionFailure,
} from "@/lib/agent/errors";
import {
  type EveInteractionPart,
  type EveMessagePart,
  useEveAgent,
} from "eve/react";
import {
  ArrowUp,
  CalendarClock,
  ChartNoAxesColumn,
  Globe,
  Plug,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  ApprovalDetails,
  type ApprovalCall,
} from "@/components/agent-approval";
import { integrationIds } from "@/lib/integrations";
import { scheduleExamples } from "@/lib/agent/schedule-display";
import {
  ActivityFeed,
  FileActivity,
  ScheduleReceipt,
  isActivityTool,
} from "@/components/agent-activity";
import { isWebTool } from "@/lib/agent/web";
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
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cutShort,
  appStopReason,
  transcriptMessages,
  unsentText,
} from "@/lib/agent/turn";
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
function drawn(message: { parts: readonly EveMessagePart[] }) {
  return message.parts.some((part) => {
    if (part.type === "text") return part.text.length > 0;
    if (part.type === "tool") return isActivityTool(part);
    // Only sign-ins render in the transcript; budget prompts and questions
    // render below it from the open interactions.
    if (part.type === "interaction") return part.request.kind === "sign-in";
    return part.type === "file";
  });
}

const starters = [
  {
    title: "Research a topic",
    icon: Globe,
    prompt:
      "Find the latest developments in AI agents this week. Summarize three highlights and link to the original sources.",
  },
  {
    title: "Analyze data",
    icon: ChartNoAxesColumn,
    prompt:
      "Calculate the month-over-month growth and flag any outliers in these numbers: ",
  },
  ...(integrationIds.length
    ? [
        {
          title: "Explore my apps",
          icon: Plug,
          prompt:
            "Which apps do I have connected, and what can you do with each one?",
        },
      ]
    : []),
];

const scheduleStarters = Object.values(scheduleExamples).map((example) => ({
  ...example,
  icon: CalendarClock,
}));
const suggestedPrompts = new Set(
  [...starters, ...scheduleStarters].map((item) => item.prompt),
);

export function AgentChat({
  initialDraft = "",
  scheduling = false,
  sessionId,
  expandable = false,
  className,
}: {
  // Start as a bare composer and grow into the full transcript on first send.
  initialDraft?: string;
  scheduling?: boolean;
  sessionId?: string;
  expandable?: boolean;
  className?: string;
}) {
  const agent = useEveAgent({
    initialSession: sessionId ? { sessionId, streamIndex: 0 } : undefined,
    resume: Boolean(sessionId),
    // The server has no other way to learn the user's clock.
    headers: () => ({
      "x-timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  const [draft, setDraft] = useState(initialDraft);
  const [scheduleMode, setScheduleMode] = useState(scheduling);
  const [responding, setResponding] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  // Latched rather than derived from the message list so the transcript opens
  // on the send itself.
  const [started, setStarted] = useState(false);
  const submitting = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const [resent, setResent] = useState<ReadonlySet<string>>(new Set());
  const messages = transcriptMessages(agent.messages, resent);
  // An outstanding sign-in holds the turn open, so the client keeps following
  // the stream and the status still reads as active. That is not a busy state
  // here: a steered message is what declines the sign-in, so the composer and
  // the prompt's own skip are the ways out of a sign-in the user does not want.
  const awaitingAuth = messages.some((message) =>
    message.parts.some(
      (part) =>
        part.type === "interaction" &&
        part.request.kind === "sign-in" &&
        part.status === "open",
    ),
  );
  // An unanswered input request blocks the turn, so the composer closes rather
  // than accepting a message that would settle as a no-op. The turn stays
  // open meanwhile, and eve accepts the answer while it is. Sign-ins are
  // drawn in the transcript, so they are left out here.
  const openInputs = openInteractions(agent.view).filter(
    (open) => open.request.kind !== "sign-in",
  );
  const awaitingInput = openInputs.length > 0;
  // `status` covers pending commands; an open turn is read from the view.
  const busy =
    !awaitingAuth &&
    !awaitingInput &&
    (agent.status !== "idle" || activeTurn(agent.view) !== undefined);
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
  const requestError = actionError ?? (failedTurn ? null : agent.error);
  const quotaDenied =
    ClientError.is(requestError) && requestError.code === "quota_exceeded";
  const acceptedWithoutHistory =
    ClientError.is(requestError) && requestError.code === "chat_index_failed";
  const expanded =
    Boolean(sessionId) || !expandable || started || messages.length > 0;
  const lastUserMessage = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const currentTurnHasActivity = messages
    .slice(lastUserMessage + 1)
    .some((message) => message.role === "assistant" && drawn(message));
  const showingInitialWait = busy && !currentTurnHasActivity;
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
  // `override` carries text sent without the composer: the sign-in prompt's
  // instruction, or a message that was not sent, which `retryOf` names.
  async function send(override?: string, retryOf?: string) {
    const value = draft.trim();
    const text =
      override ??
      (scheduleMode && value ? `Schedule this task: ${value}` : value);
    if (!text || busy || awaitingInput || submitting.current) return;
    submitting.current = true;
    setActionError(null);
    setStarted(true);
    if (!override) setDraft("");
    if (retryOf) setResent((ids) => new Set(ids).add(retryOf));
    try {
      // eve steers the held turn by default, which declines the sign-in. A
      // refused message stays in the transcript, marked not sent.
      const delivery = await agent.send(text);
      if (!override) setScheduleMode(false);
      // Keep the first stream attached. Only explicit navigation should
      // remount the hook and replay the conversation from the beginning.
      if (input.current && !agent.session && !sessionId) {
        const url = new URL(window.location.href);
        url.searchParams.delete("preset");
        url.searchParams.delete("skill");
        url.searchParams.set("chat", delivery.sessionId);
        window.history.replaceState(null, "", url);
      }
      window.dispatchEvent(new Event("chat-updated"));
    } catch (error) {
      setActionError(error);
    } finally {
      submitting.current = false;
      input.current?.focus();
    }
  }

  async function stop() {
    if (!busy) return;
    setActionError(null);
    try {
      await agent.cancel();
    } catch (error) {
      setActionError(error);
    }
  }

  async function respond(
    interactionId: string,
    answer: { optionId?: string; text?: string },
  ) {
    if (responding) return;
    setResponding(true);
    setActionError(null);
    try {
      await agent.respond([
        { interactionId, optionId: answer.optionId, text: answer.text },
      ]);
    } catch (error) {
      setActionError(error);
    } finally {
      setResponding(false);
    }
  }

  // Only replace an empty replay. Keep any visible messages and drafts intact.
  const unavailable = sessionFailure(requestError);
  if (sessionId && unavailable && !transcript.length && !draft && !started) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-4 text-center",
          className,
        )}
      >
        <p role="status" className="text-sm text-muted-foreground">
          {unavailable}
        </p>
        <Button asChild variant="outline">
          <Link href="/dashboard/agent">Start new chat</Link>
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-3",
        !expanded && "overflow-y-auto px-1",
        className,
      )}
    >
      {!expanded && (
        <h2 className="mb-3 flex-1 content-end text-center text-2xl font-semibold tracking-tight sm:text-3xl">
          {scheduleMode ? "What should I schedule?" : "What can I help with?"}
        </h2>
      )}
      {expanded && (
        <Conversation aria-label="Conversation" className="min-h-0 flex-1">
          <ConversationContent
            aria-label="Agent conversation"
            className="mx-auto w-full max-w-3xl gap-6 px-0"
          >
            {agent.status === "resuming" && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading conversation…
              </p>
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
                mine &&
                !(
                  acceptedWithoutHistory && groupIndex === transcript.length - 1
                )
                  ? unsentText(group.messages[0])
                  : undefined;
              return (
                <article
                  key={group.id}
                  aria-label={
                    mine
                      ? unsent === undefined
                        ? "Sent"
                        : "Not sent"
                      : "Reply"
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
                                <ScheduleReceipt
                                  key={part.callId}
                                  part={part}
                                />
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
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        disabled={
                          busy || agent.status === "resuming" || awaitingInput
                        }
                        onClick={() => void send(unsent, group.id)}
                      >
                        Retry
                      </Button>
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
                      disabled={responding || agent.status === "resuming"}
                      onRespond={(answer) =>
                        void respond(interactionId, answer)
                      }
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
                      <StoppedReply
                        key={lastTurn?.turnId}
                        reason={stopReason}
                      />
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
                      This reply was cut short because it reached the length
                      limit. Ask the assistant to continue.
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
      )}
      {/* A failed turn already has its own row above; `error` also carries
          turn failures in eve 1.0, so it only shows here for the rest. */}
      {requestError != null && !quotaDenied && (
        <p role="alert" className="text-sm text-destructive">
          {requestFailure(requestError)}
        </p>
      )}
      <PromptInput
        className="mx-auto w-full max-w-3xl shrink-0"
        onSubmit={() => void send()}
      >
        <PromptInputTextarea
          ref={input}
          aria-label="Message"
          value={draft}
          maxLength={scheduleMode ? 1980 : 2000}
          rows={1}
          className="min-h-11 px-4 pt-3 pb-2 md:text-base"
          autoFocus={scheduling}
          onChange={(event) => setDraft(event.target.value)}
          disabled={busy || agent.status === "resuming" || awaitingInput}
          placeholder={
            awaitingInput
              ? "Respond to the request above…"
              : scheduleMode
                ? "Mondays at 9 AM, brief me on…"
                : expanded
                  ? "Ask a follow-up…"
                  : "Ask a question or share a task…"
          }
          required
        />
        <PromptInputFooter className="px-2 pt-1">
          <Button
            type="button"
            size="sm"
            className="px-2"
            variant={scheduleMode ? "secondary" : "ghost"}
            aria-pressed={scheduleMode}
            disabled={
              busy || awaitingInput || (!scheduleMode && draft.length > 1980)
            }
            onClick={() => {
              if (suggestedPrompts.has(draft)) setDraft("");
              setScheduleMode(!scheduleMode);
              input.current?.focus();
            }}
          >
            <CalendarClock /> Schedule {scheduleMode && <X />}
          </Button>
          <PromptInputSubmit
            className="rounded-full"
            status={busy ? "streaming" : "ready"}
            type={busy ? "button" : "submit"}
            aria-label={
              agent.status === "resuming"
                ? "Loading conversation"
                : busy
                  ? "Stop response"
                  : "Send message"
            }
            onClick={busy ? () => void stop() : undefined}
            disabled={
              agent.status === "resuming" ||
              (!busy && (awaitingInput || !draft.trim()))
            }
          >
            {busy ? undefined : <ArrowUp />}
          </PromptInputSubmit>
        </PromptInputFooter>
      </PromptInput>
      <div className={cn("flex flex-col gap-3", !expanded && "flex-1")}>
        {!expanded && (
          <div className="flex flex-wrap justify-center gap-2 py-1">
            {(scheduleMode ? scheduleStarters : starters).map(
              ({ title, prompt, icon: Icon }) => (
                <Button
                  key={title}
                  type="button"
                  variant="outline"
                  className="rounded-full text-muted-foreground"
                  disabled={Boolean(draft && !suggestedPrompts.has(draft))}
                  onClick={() => {
                    setDraft(prompt);
                    input.current?.focus();
                  }}
                >
                  <Icon /> {title}
                </Button>
              ),
            )}
          </div>
        )}
        <div className="mx-auto flex w-full max-w-3xl flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="w-full text-center sm:w-auto">
            {!expanded && scheduleMode
              ? "You’ll review the schedule before it starts."
              : "Chats are saved to your account."}
          </span>
          <Link
            href="/dashboard/schedules"
            className="underline-offset-4 hover:underline"
          >
            View schedules
          </Link>
          {integrationIds.length > 0 && (
            <Link
              href="/dashboard/integrations"
              className="underline-offset-4 hover:underline"
            >
              Manage apps
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
