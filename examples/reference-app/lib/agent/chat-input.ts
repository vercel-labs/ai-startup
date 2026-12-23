import type { LanguageModelMiddleware } from "ai";
import type { MessageContent } from "eve/channels";
import { HttpError } from "eve/channels/auth";
import { chatModel, maxUploadBytes, uploadProblem } from "./chat-models.ts";

function invalidUpload(): never {
  throw new HttpError(415, { code: "invalid_upload" });
}

// Accept only inline files from the picker. In particular, never ask Eve to
// download a client-supplied URL. Check signatures before staging the message.
function decodeFile(mediaType: string, data: unknown) {
  const prefix = `data:${mediaType};base64,`;
  if (typeof data !== "string" || !data.startsWith(prefix)) invalidUpload();
  const encoded = data.slice(prefix.length);
  if (encoded.length > (maxUploadBytes * 4) / 3) invalidUpload();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) invalidUpload();
  const header = bytes.toString("latin1", 0, 12);
  const valid: Record<string, boolean> = {
    "image/png": header.startsWith("\x89PNG\r\n\x1a\n"),
    "image/jpeg": header.startsWith("\xff\xd8\xff"),
    "image/webp": header.startsWith("RIFF") && header.endsWith("WEBP"),
    "application/pdf": header.startsWith("%PDF-"),
  };
  if (!Object.hasOwn(valid, mediaType) || !valid[mediaType]) invalidUpload();
  return { type: mediaType, size: bytes.length };
}

export function chatInput(
  id: unknown,
  message: MessageContent,
  allowsAttachments = true,
) {
  const model = chatModel(id ?? "auto");
  if (!model) throw new HttpError(400, { code: "unknown_model" });
  if (typeof message === "string") return [];
  if (!allowsAttachments && message.some((part) => part.type === "file"))
    throw new HttpError(415, { code: "attachments_unavailable" });
  const files = message.flatMap((part) =>
    part.type === "file" ? [decodeFile(part.mediaType, part.data)] : [],
  );
  if (uploadProblem(files, model)) invalidUpload();
  return files;
}

export function inputMiddleware(
  id: string,
  allowsAttachments = true,
): LanguageModelMiddleware {
  const model = chatModel(id);
  if (!model) throw new Error("Chat model is no longer enabled.");
  return {
    async transformParams({ params }) {
      const prompt = params.prompt.map((message) => {
        if (message.role !== "user") return message;
        const content = message.content.map<(typeof message.content)[number]>(
          (part) => {
            if (part.type === "text") return part;
            // A follow-up can switch to a model that cannot read earlier files.
            if (
              !allowsAttachments ||
              !model.mediaTypes.includes(part.mediaType)
            )
              return {
                type: "text",
                text: `[Previous ${part.mediaType} omitted]`,
              };
            // Match Gateway's wire format before the subscription meter measures
            // the prompt. Stringifying a typed array would count every index.
            if (
              part.data.type === "data" &&
              part.data.data instanceof Uint8Array
            )
              return {
                ...part,
                data: {
                  type: "data",
                  data: Buffer.from(part.data.data).toString("base64"),
                },
              };
            return part;
          },
        );
        return { ...message, content };
      });
      return { ...params, prompt };
    },
  };
}
