"use client";

import { ClientError, type SessionSnapshot } from "eve/client";
import { activeTurn, failure, openInteractions, turns } from "eve/events";
import { type UseEveAgentReturn, useEveAgent } from "eve/react";
import {
  ArrowUp,
  CalendarClock,
  ChartNoAxesColumn,
  FileTextIcon,
  Globe,
  ImageIcon,
  Paperclip,
  Plug,
  Plus,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import useSWR from "swr";
import { AgentTranscript, drawn } from "@/components/agent-transcript";
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import {
  Attachment,
  AttachmentAction,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroupAddon } from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  chatModel,
  chatModels,
  defaultChatModel,
  uploadProblem,
} from "@/lib/agent/chat-models";
import { requestFailure, sessionFailure } from "@/lib/agent/errors";
import { scheduleExamples } from "@/lib/agent/schedule-display";
import { transcriptMessages, unsentText } from "@/lib/agent/turn";
import { integrationIds } from "@/lib/integrations";
import { cn } from "@/lib/utils";

const composerControlClass =
  "rounded-lg bg-transparent bg-clip-padding hover:bg-muted hover:text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:hover:bg-muted";
const composerMenuClass = "rounded-xl border p-1 shadow-lg ring-0";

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

function fileKey(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function LocalAttachmentImage({
  file,
  className,
  alt = file.name,
}: {
  file: File;
  className: string;
  alt?: string;
}) {
  const previewRef = useCallback(
    (element: HTMLImageElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(file);
      element.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );

  // eslint-disable-next-line @next/next/no-img-element -- The preview is a local file URL.
  return <img ref={previewRef} alt={alt} className={className} />;
}

const attachmentCloseClass =
  "bg-transparent hover:bg-transparent focus-visible:border-transparent dark:hover:bg-transparent";

function AttachmentPreview({
  file,
  disabled,
  onRemove,
}: {
  file: File;
  disabled: boolean;
  onRemove: () => void;
}) {
  if (file.type.startsWith("image/")) {
    return (
      <Attachment
        orientation="vertical"
        className="h-20 w-28 overflow-hidden rounded-lg bg-muted/25 focus-within:ring-0 has-[>a,>button]:hover:bg-muted/25"
        title={file.name}
      >
        <Dialog>
          <DialogTrigger asChild>
            <button
              type="button"
              aria-label={`Preview ${file.name}`}
              className="size-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <LocalAttachmentImage
                file={file}
                className="size-full object-contain"
              />
            </button>
          </DialogTrigger>
          <DialogContent
            className="grid-cols-[minmax(0,1fr)] gap-3 sm:max-w-5xl"
            showCloseButton={false}
          >
            <DialogHeader className="pr-8">
              <DialogTitle className="truncate" title={file.name}>
                {file.name}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Image attached to your draft.
              </DialogDescription>
            </DialogHeader>
            <LocalAttachmentImage
              file={file}
              alt=""
              className="mx-auto max-h-[75dvh] max-w-full rounded-lg object-contain"
            />
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close"
                className={cn(attachmentCloseClass, "absolute top-2 right-2")}
              >
                <X />
              </Button>
            </DialogClose>
          </DialogContent>
        </Dialog>
        <AttachmentAction
          type="button"
          aria-label={`Remove ${file.name}`}
          disabled={disabled}
          onClick={onRemove}
          className={cn(
            attachmentCloseClass,
            "absolute top-1.5 right-1.5 z-10 transition-opacity pointer-fine:opacity-0 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100",
          )}
        >
          <X className="text-white drop-shadow-[0_1px_1px_rgb(0_0_0_/_0.9)]" />
        </AttachmentAction>
      </Attachment>
    );
  }

  return (
    <Attachment
      size="sm"
      className="h-16 w-48 flex-nowrap gap-2 focus-within:ring-0 has-[>a,>button]:hover:bg-card"
      title={file.name}
    >
      <AttachmentMedia>
        <FileTextIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{file.name}</AttachmentTitle>
        <AttachmentDescription>
          {file.type === "application/pdf" ? "PDF" : "File"}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentAction
        type="button"
        aria-label={`Remove ${file.name}`}
        disabled={disabled}
        onClick={onRemove}
        className={attachmentCloseClass}
      >
        <X />
      </AttachmentAction>
    </Attachment>
  );
}

async function filePart(file: File) {
  return {
    type: "file" as const,
    filename: file.name,
    mediaType: file.type,
    data: await file.arrayBuffer(),
  };
}

type AgentChatProps = {
  // Start as a bare composer and grow into the full transcript on first send.
  initialDraft?: string;
  scheduling?: boolean;
  sessionId?: string;
  accountId?: string;
  billing?: boolean;
  expandable?: boolean;
  className?: string;
};

// Reopening a recent chat can resume at a committed cursor. Keep only a few
// short-lived prefixes in memory, keyed to the authenticated account.
const recentSnapshots = new Map<
  string,
  SessionSnapshot & { expiresAt: number }
>();
const snapshotKey = (account: string, id: string) =>
  JSON.stringify([account, id]);
const quotaPath = "/api/billing/quota";

export function AgentChat(props: AgentChatProps) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    // A first send updates the URL in place, so navigating back to the
    // blank composer can reuse the same page key and Eve session.
    if (props.sessionId || props.initialDraft || props.scheduling) return;
    function reset() {
      setRevision((value) => value + 1);
    }
    window.addEventListener("start-chat", reset);
    return () => window.removeEventListener("start-chat", reset);
  }, [props.sessionId, props.initialDraft, props.scheduling]);

  return <ChatSession key={revision} {...props} />;
}

function ChatUnavailable({
  className,
  message,
}: {
  className?: string;
  message: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-4 text-center",
        className,
      )}
    >
      <p role="status" className="text-sm text-muted-foreground">
        {message}
      </p>
      <div className="flex gap-2">
        <Button asChild variant="outline">
          <Link href="/dashboard/agent">Start new chat</Link>
        </Button>
      </div>
    </div>
  );
}

function ChatSession({
  initialDraft = "",
  scheduling = false,
  sessionId,
  accountId,
  billing = false,
  expandable = false,
  className,
}: AgentChatProps) {
  const [cached] = useState(() => {
    if (!accountId || !sessionId) return;
    const snapshot = recentSnapshots.get(snapshotKey(accountId, sessionId));
    if (snapshot && snapshot.expiresAt > Date.now()) return snapshot;
  });
  const agent = useEveAgent({
    initialEvents: cached?.events,
    initialSession:
      cached?.session ??
      (sessionId ? { sessionId, streamIndex: 0 } : undefined),
    resume: Boolean(sessionId),
    // The server has no other way to learn the user's clock.
    headers: () => ({
      "x-timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  const [model, setModel] = useState(defaultChatModel);
  const [files, setFiles] = useState<File[]>([]);
  const {
    data: quota,
    isLoading: checkingBudget,
    mutate: refreshQuota,
  } = useSWR<{ remaining: number }>(
    billing && files.length ? quotaPath : null,
    async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok)
        throw new Error("Could not check the attachment budget.");
      return response.json();
    },
    { shouldRetryOnError: false },
  );
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileDragDepth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const fileProblem = uploadProblem(files, model, quota?.remaining);
  const modelOptions = { headers: { "x-chat-model": model.id } };
  const [draft, setDraft] = useState(initialDraft);
  const [scheduleMode, setScheduleMode] = useState(scheduling);
  const [responding, setResponding] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [pendingFirst, setPendingFirst] = useState<{
    operation: string;
    message: Parameters<UseEveAgentReturn["send"]>[0];
    modelId: string;
  }>();
  const [recovering, setRecovering] = useState(false);
  // Latched rather than derived from the message list so the transcript opens
  // on the send itself.
  const [started, setStarted] = useState(false);
  const submitting = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const [resent, setResent] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!accountId || !agent.session || agent.status !== "idle" || agent.error)
      return;
    const key = snapshotKey(accountId, agent.session.sessionId);
    recentSnapshots.delete(key);
    if (agent.events.length && agent.events.length <= 2_000) {
      recentSnapshots.set(key, {
        events: agent.events,
        session: agent.session,
        expiresAt: Date.now() + 120_000,
      });
      if (recentSnapshots.size > 4) {
        const oldest = recentSnapshots.keys().next().value;
        if (oldest !== undefined) recentSnapshots.delete(oldest);
      }
    }
  }, [accountId, agent.error, agent.events, agent.session, agent.status]);
  const messages = useMemo(
    () => transcriptMessages(agent.messages, resent),
    [agent.messages, resent],
  );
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
  const canAttach =
    model.mediaTypes.length > 0 &&
    !busy &&
    !reading &&
    !awaitingInput &&
    !pendingFirst;
  const attachmentChoices = [
    {
      label: "Add photos",
      icon: ImageIcon,
      types: model.mediaTypes.filter((type) => type.startsWith("image/")),
    },
    {
      label: "Add files",
      icon: Paperclip,
      types: model.mediaTypes.filter((type) => !type.startsWith("image/")),
    },
  ];

  function addAttachments(selected: FileList | null) {
    if (!canAttach || !selected?.length) return;
    const incoming = Array.from(selected);
    const next = Array.from(
      new Map(
        [...files, ...incoming].map((file) => [fileKey(file), file]),
      ).values(),
    );
    const problem = uploadProblem(next, model, quota?.remaining);
    setFileError(problem ?? "");
    if (!problem) setFiles(next);
  }

  function openAttachmentPicker(types: string[]) {
    const input = picker.current;
    if (!input || !canAttach) return;
    input.accept = types.join(",");
    input.click();
  }

  const lastTurn = turns(agent.view).at(-1);
  const failedTurn = !busy && lastTurn && failure(agent.view, lastTurn.turnId);
  const requestError = actionError ?? (failedTurn ? null : agent.error);
  const resuming = agent.status === "resuming";
  const emptyReplay =
    Boolean(sessionId) && !messages.some(drawn) && !draft && !started;
  const quotaDenied =
    ClientError.is(requestError) && requestError.code === "quota_exceeded";
  const expanded =
    Boolean(sessionId) || !expandable || started || messages.length > 0;
  // `override` carries text sent without the composer: the sign-in prompt's
  // instruction, or a message that was not sent, which `retryOf` names.
  async function send(override?: string, retryOf?: string, retryFirst = false) {
    const pending = retryFirst ? pendingFirst : undefined;
    const value = draft.trim();
    const text =
      override ??
      (scheduleMode && value ? `Schedule this task: ${value}` : value);
    const attachments = override === undefined && !pending ? files : [];
    if (
      (!pending && !text && !attachments.length) ||
      busy ||
      awaitingInput ||
      submitting.current ||
      (pendingFirst && !pending) ||
      (attachments.length && (fileProblem || checkingBudget))
    )
      return;
    submitting.current = true;
    setActionError(null);
    setFileError("");
    let parts: Awaited<ReturnType<typeof filePart>>[] | undefined;
    if (attachments.length) {
      setReading(true);
      try {
        parts = await Promise.all(attachments.map(filePart));
      } catch {
        setFileError("Couldn’t read the attachment. Remove it and try again.");
        submitting.current = false;
        return;
      } finally {
        setReading(false);
      }
    }
    setStarted(true);
    const starting = !agent.session && !sessionId;
    const message =
      pending?.message ??
      (parts
        ? [...(text ? [{ type: "text" as const, text }] : []), ...parts]
        : text);
    const operation =
      pending?.operation ?? (starting ? crypto.randomUUID() : undefined);
    const modelId = pending?.modelId ?? model.id;
    if (!starting && !override && !parts) setDraft("");
    if (retryOf) setResent((ids) => new Set(ids).add(retryOf));
    if (pending) setRecovering(true);
    try {
      // eve steers the held turn by default, which declines the sign-in. A
      // refused message stays in the transcript, marked not sent.
      const delivery = await agent.send(message, {
        headers: {
          "x-chat-model": modelId,
          ...(operation ? { "x-chat-operation": operation } : {}),
        },
      });
      if (pending) {
        const failed = agent.messages.filter(
          (item) => unsentText(item) !== undefined,
        );
        setResent((ids) => new Set([...ids, ...failed.map(({ id }) => id)]));
        setPendingFirst(undefined);
      }
      if (!override) {
        setScheduleMode(false);
        if (starting || parts) {
          setDraft("");
          setFiles([]);
        }
      }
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
      if (
        operation &&
        (pending || !ClientError.is(error) || error.status >= 500)
      )
        setPendingFirst({ operation, message, modelId });
      if (ClientError.is(error) && error.code === "attachment_budget")
        void refreshQuota();
    } finally {
      if (pending) setRecovering(false);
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
      await agent.respond(
        [{ interactionId, optionId: answer.optionId, text: answer.text }],
        modelOptions,
      );
    } catch (error) {
      setActionError(error);
    } finally {
      setResponding(false);
    }
  }

  const transcriptActions = useRef({ send, respond });
  useLayoutEffect(() => {
    transcriptActions.current = { send, respond };
  });
  const onTranscriptSend = useCallback(
    (override?: string, retryOf?: string) => {
      void transcriptActions.current.send(override, retryOf);
    },
    [],
  );
  const onTranscriptRespond = useCallback(
    (id: string, answer: { optionId?: string; text?: string }) => {
      void transcriptActions.current.respond(id, answer);
    },
    [],
  );

  // Only replace an empty replay. Keep any visible messages and drafts intact.
  const unavailable = sessionFailure(requestError);
  if (emptyReplay && unavailable)
    return <ChatUnavailable className={className} message={unavailable} />;

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-3",
        !expanded && "overflow-y-auto overscroll-none px-1",
        className,
      )}
    >
      {!expanded && (
        <h2 className="mb-3 flex-1 content-end text-center text-2xl font-semibold tracking-tight sm:text-3xl">
          {scheduleMode ? "What should I schedule?" : "What can I help with?"}
        </h2>
      )}
      {expanded && (
        <AgentTranscript
          agent={agent}
          messages={messages}
          busy={busy}
          pendingFirst={Boolean(pendingFirst)}
          quotaDenied={quotaDenied}
          responding={responding}
          send={onTranscriptSend}
          respond={onTranscriptRespond}
        />
      )}
      {/* A failed turn already has its own row above; `error` also carries
          turn failures in eve 1.0, so it only shows here for the rest. */}
      {requestError != null && !quotaDenied && (
        <p role="alert" className="text-sm text-destructive">
          {requestFailure(requestError)}
        </p>
      )}
      {pendingFirst && (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={recovering || busy}
          onClick={() => void send(undefined, undefined, true)}
        >
          {recovering ? "Recovering chat…" : "Recover chat"}
        </Button>
      )}
      <PromptInput
        className="mx-auto w-full max-w-3xl shrink-0"
        onSubmit={() => void send()}
        onDragEnter={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          fileDragDepth.current += 1;
          setDraggingFiles(true);
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = canAttach ? "copy" : "none";
        }}
        onDragLeave={() => {
          if (fileDragDepth.current === 0) return;
          fileDragDepth.current -= 1;
          if (fileDragDepth.current === 0) setDraggingFiles(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          fileDragDepth.current = 0;
          setDraggingFiles(false);
          addAttachments(event.dataTransfer.files);
        }}
      >
        {draggingFiles && canAttach && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-2xl border border-dashed border-ring bg-popover/95 text-sm font-medium text-popover-foreground"
          >
            <Paperclip className="size-4" />
            Drop files to attach
          </div>
        )}
        {files.length > 0 && (
          <InputGroupAddon align="block-start" className="px-4 pt-3 pb-0">
            <AttachmentGroup className="items-start gap-2 py-0">
              {files.map((file, index) => (
                <AttachmentPreview
                  key={fileKey(file)}
                  file={file}
                  disabled={busy || reading}
                  onRemove={() => {
                    setFiles(files.filter((_, i) => i !== index));
                    setFileError("");
                  }}
                />
              ))}
            </AttachmentGroup>
          </InputGroupAddon>
        )}
        {(fileProblem || fileError) && (
          <p role="alert" className="w-full px-4 pt-2 text-xs text-destructive">
            {fileProblem || fileError}
          </p>
        )}
        <PromptInputTextarea
          ref={input}
          aria-label="Message"
          value={draft}
          maxLength={scheduleMode ? 1980 : 2000}
          rows={1}
          className={cn(
            "min-h-11 px-4 pb-2 md:text-base",
            files.length ? "pt-1" : "pt-3",
          )}
          autoFocus={scheduling}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          disabled={
            busy ||
            resuming ||
            awaitingInput ||
            reading ||
            Boolean(pendingFirst)
          }
          placeholder={
            awaitingInput
              ? "Respond to the request above…"
              : scheduleMode
                ? "Mondays at 9 AM, brief me on…"
                : expanded
                  ? "Ask a follow-up…"
                  : "Ask a question or share a task…"
          }
          required={!files.length}
        />
        <PromptInputFooter className="px-2 pt-1">
          {model.mediaTypes.length > 0 && (
            <>
              <input
                ref={picker}
                type="file"
                aria-label="Attachments"
                hidden
                multiple
                onChange={(event) => {
                  addAttachments(event.target.files);
                  event.target.value = "";
                }}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={!canAttach}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Add attachments"
                    className={composerControlClass}
                  >
                    <Plus />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  className={cn(composerMenuClass, "w-auto min-w-40")}
                >
                  {attachmentChoices.map(
                    ({ label, icon: Icon, types }) =>
                      types.length > 0 && (
                        <DropdownMenuItem
                          key={label}
                          className="rounded-lg px-2 py-1.5 text-muted-foreground focus:bg-muted"
                          onSelect={() => openAttachmentPicker(types)}
                        >
                          <Icon />
                          {label}
                        </DropdownMenuItem>
                      ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
          <Select
            value={model.id}
            disabled={
              busy ||
              reading ||
              awaitingInput ||
              awaitingAuth ||
              Boolean(pendingFirst)
            }
            onValueChange={(value) => {
              setModel(chatModel(value) ?? defaultChatModel);
              setFileError("");
            }}
          >
            <SelectTrigger
              aria-label="Chat model"
              title={
                model.id === "auto"
                  ? "Use the default model and fallback"
                  : model.id
              }
              className={cn(
                composerControlClass,
                "min-w-0 max-w-44 justify-start border-transparent px-2 aria-expanded:text-foreground dark:bg-transparent",
              )}
            >
              <SelectValue>
                <span className="truncate">{model.name}</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent
              position="popper"
              align="start"
              sideOffset={4}
              className={cn(
                composerMenuClass,
                "data-[side=bottom]:translate-y-0",
              )}
            >
              {chatModels.map((item) => (
                <SelectItem
                  key={item.id}
                  value={item.id}
                  className="rounded-lg py-1.5 pl-2 text-muted-foreground focus:bg-muted data-[state=checked]:text-foreground"
                >
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            className={cn(
              composerControlClass,
              "mr-auto px-2 aria-pressed:text-foreground",
            )}
            aria-label="Schedule"
            variant="ghost"
            aria-pressed={scheduleMode}
            disabled={
              busy ||
              reading ||
              awaitingInput ||
              (!scheduleMode && draft.length > 1980)
            }
            onClick={() => {
              if (suggestedPrompts.has(draft)) setDraft("");
              setScheduleMode(!scheduleMode);
              input.current?.focus();
            }}
          >
            <CalendarClock /> <span className="hidden sm:inline">Schedule</span>{" "}
            {scheduleMode && <X />}
          </Button>
          <PromptInputSubmit
            className="rounded-full"
            status={busy ? "streaming" : "ready"}
            type={busy ? "button" : "submit"}
            aria-label={
              resuming
                ? "Loading conversation"
                : busy
                  ? "Stop response"
                  : "Send message"
            }
            onClick={busy ? () => void stop() : undefined}
            disabled={
              resuming ||
              reading ||
              (!busy &&
                (awaitingInput ||
                  Boolean(pendingFirst) ||
                  (files.length > 0 && checkingBudget) ||
                  Boolean(fileProblem) ||
                  (!draft.trim() && !files.length)))
            }
          >
            {busy ? undefined : <ArrowUp />}
          </PromptInputSubmit>
        </PromptInputFooter>
      </PromptInput>
      {!expanded && (
        <div className="flex flex-1 flex-wrap content-start justify-center gap-2 py-1">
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
    </div>
  );
}
