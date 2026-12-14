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
import {
  type EveInteractionPart,
  type EveMessagePart,
  useEveAgent,
} from "eve/react";
import { useRef, useState } from "react";
import {
  ActivityFeed,
  FileActivity,
  isActivityTool,
} from "@/components/agent-activity";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageResponse,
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
  stoppedByApp,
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
  disabled,
  onRespond,
}: {
  request: InteractionRequest;
  disabled: boolean;
  onRespond: (answer: { optionId?: string; text?: string }) => void;
}) {
  const [text, setText] = useState("");
  const options = request.options ?? [];

  return (
    <div className="flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm">
      <p>{request.prompt}</p>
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

// The channel refuses a message it will not run, such as one sent after the
// month's usage allowance is spent, with a reason written for the user. Any
// other failure keeps the generic notice, since its body is not meant for them.
function refusal(error: unknown): string | undefined {
  if (!ClientError.is(error) || error.status !== 403) return undefined;
  try {
    const body: unknown = JSON.parse(error.body);
    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
    )
      return body.error;
  } catch {}
  return undefined;
}

// Whether the transcript puts anything on screen for a message. Step
// boundaries, empty text, and eve's hidden discovery step all draw nothing, so
// a message made only of those has no row to occupy.
function drawn(message: { parts: readonly EveMessagePart[] }) {
  return message.parts.some((part) => {
    if (part.type === "text" || part.type === "reasoning")
      return part.text.length > 0;
    if (part.type === "tool") return isActivityTool(part);
    // Only sign-ins render in the transcript; budget prompts and questions
    // render below it from the open interactions.
    if (part.type === "interaction") return part.request.kind === "sign-in";
    return part.type === "file";
  });
}

export function AgentChat({
  expandable = false,
  className,
}: {
  // Start as a bare composer and grow into the full transcript on first send.
  expandable?: boolean;
  className?: string;
}) {
  const agent = useEveAgent({
    // The server has no other way to learn the user's clock.
    headers: () => ({
      "x-timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  const [draft, setDraft] = useState("");
  const [actionError, setActionError] = useState<string | boolean>(false);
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
  // An app hook cancels a turn it will not let continue, such as a reply that
  // uses up the month's allowance partway. eve does not say why, so the reason
  // reaches the user when the next message is refused.
  const stoppedTurn =
    !busy && lastTurn && stoppedByApp(agent.events, lastTurn.turnId)
      ? lastTurn.turnId
      : undefined;
  const truncatedTurn =
    !busy && !stoppedTurn && lastTurn && cutShort(agent.events, lastTurn.turnId)
      ? lastTurn.turnId
      : undefined;
  const refused =
    typeof actionError === "string" ? actionError : refusal(agent.error);
  const expanded = !expandable || started || messages.length > 0;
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
    const text = override ?? draft.trim();
    if (!text || busy || awaitingInput || submitting.current) return;
    submitting.current = true;
    setActionError(false);
    setStarted(true);
    if (!override) setDraft("");
    if (retryOf) setResent((ids) => new Set(ids).add(retryOf));
    try {
      // eve steers the held turn by default, which declines the sign-in. A
      // refused message stays in the transcript, marked not sent.
      await agent.send(text);
    } catch (error) {
      setActionError(refusal(error) ?? true);
    } finally {
      submitting.current = false;
      input.current?.focus();
    }
  }

  async function stop() {
    if (!busy) return;
    setActionError(false);
    try {
      await agent.cancel();
    } catch {
      setActionError(true);
    }
  }

  async function respond(
    interactionId: string,
    answer: { optionId?: string; text?: string },
  ) {
    setActionError(false);
    try {
      await agent.respond([
        { interactionId, optionId: answer.optionId, text: answer.text },
      ]);
    } catch {
      setActionError(true);
    }
  }

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-3",
        !expanded && "mx-auto w-full max-w-3xl justify-center",
        className,
      )}
    >
      {!expanded && (
        <div className="mb-1 text-center">
          <h2 className="text-2xl font-semibold tracking-tight">
            What can I explain?
          </h2>
        </div>
      )}
      {expanded && (
        <Conversation aria-label="Conversation" className="min-h-0 flex-1">
          <ConversationContent
            aria-label="Agent conversation"
            className="mx-auto w-full max-w-3xl gap-6 px-0"
          >
            {transcript.map((group, groupIndex) => {
              const mine = group.role === "user";
              const parts = group.messages.flatMap((message) => message.parts);
              const groupBusy =
                busy && !mine && groupIndex === transcript.length - 1;
              const unsent = mine ? unsentText(group.messages[0]) : undefined;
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
                            case "file":
                              return (
                                <FileActivity
                                  key={`file:${key}`}
                                  filename={part.filename}
                                  mediaType={part.mediaType}
                                />
                              );
                            default:
                              // Reasoning and tools live in the one expandable
                              // activity row above, and input requests below
                              // the transcript.
                              return null;
                          }
                        }),
                      )}
                    </MessageContent>
                  </Message>
                  {unsent !== undefined && (
                    <p className="mt-1 flex items-center justify-end gap-2 text-xs text-destructive">
                      Not sent.
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        disabled={busy || awaitingInput}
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
            {openInputs.map(({ interactionId, request }) => (
              <article key={interactionId} aria-label="Reply">
                <Message from="assistant">
                  <MessageContent>
                    <InputRequestPrompt
                      request={request}
                      disabled={agent.status === "resuming"}
                      onRespond={(answer) =>
                        void respond(interactionId, answer)
                      }
                    />
                  </MessageContent>
                </Message>
              </article>
            ))}
            {stoppedTurn && (
              <article aria-label="Reply">
                <Message from="assistant">
                  <MessageContent>
                    <p role="status" className="text-muted-foreground">
                      The app stopped this reply before it finished.
                    </p>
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
                      The assistant could not answer that message. Send it again
                      to retry.
                      {/* Provider errors can describe the operator's billing,
                          so only a local build shows them. */}
                      {process.env.NODE_ENV === "development" &&
                        ` (${failedTurn.code}: ${failedTurn.message})`}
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
      {refused ? (
        <p role="alert" className="text-sm text-destructive">
          {refused}
        </p>
      ) : (
        (actionError || (agent.error && !failedTurn)) && (
          <p role="alert" className="text-sm text-destructive">
            The agent request could not complete. Check your sign-in and usage
            limits, or start a new conversation. No automatic retry was made by
            this form.
          </p>
        )
      )}
      <PromptInput
        className="mx-auto w-full max-w-3xl"
        onSubmit={() => void send()}
      >
        <PromptInputTextarea
          ref={input}
          aria-label="Message"
          value={draft}
          maxLength={2_000}
          onChange={(event) => setDraft(event.target.value)}
          disabled={busy || awaitingInput}
          placeholder="What does the authentication feature support?"
          required
        />
        <PromptInputFooter className="justify-end">
          <PromptInputSubmit
            status={busy ? "streaming" : "ready"}
            type={busy ? "button" : "submit"}
            aria-label={busy ? "Stop response" : "Send message"}
            onClick={busy ? () => void stop() : undefined}
            disabled={!busy && (awaitingInput || !draft.trim())}
          />
        </PromptInputFooter>
      </PromptInput>
      <p
        className={cn(
          "mx-auto w-full max-w-3xl text-xs text-muted-foreground",
          !expanded && "text-center",
        )}
      >
        Connected tools can change your data when you ask. Conversations are not
        saved: reloading or leaving the page starts a new one, though a turn
        already running still finishes.
      </p>
    </div>
  );
}
