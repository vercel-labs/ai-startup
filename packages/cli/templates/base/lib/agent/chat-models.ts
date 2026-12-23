import { parseChatConfig } from "./chat-config.ts";
import modelConfig from "./chat-models.json" with { type: "json" };
import { attachmentByteLimit } from "./upload-budget.ts";

const formats = {
  image: ["image/jpeg", "image/png", "image/webp"],
  pdf: ["application/pdf"],
};
const config = parseChatConfig(modelConfig);

export const maxUploadBytes = 3 * 1024 * 1024;
export const maxFiles = 4;
export const automaticModels = config.automatic;
export const uploadPolicy = {
  allowedMediaTypes: Object.values(formats).flat(),
  maxBytes: maxUploadBytes,
};

function choice({
  id,
  name,
  inputs,
}: {
  id: string;
  name: string;
  inputs: string[];
}) {
  const mediaTypes = Object.entries(formats)
    .filter(([kind]) => inputs.includes(kind))
    .flatMap(([, types]) => types);
  return { id, name, mediaTypes };
}

// Auto may fail over mid-turn. Offer only formats every route accepts.
export const chatModels = [
  choice({
    id: "auto",
    name: "Auto",
    inputs: Object.keys(formats).filter((kind) =>
      config.automatic.every((model) => model.inputs.includes(kind)),
    ),
  }),
  ...config.automatic.map(choice),
  ...config.additional.map(choice),
];

export function chatModel(id: unknown) {
  return chatModels.find((model) => model.id === id);
}

export const defaultChatModel = chatModel(config.default) ?? chatModels[0];

export function uploadProblem(
  files: readonly { type: string; size: number }[],
  model: typeof defaultChatModel,
  remainingTokens?: number,
) {
  if (files.length > maxFiles) return "Attach up to four files per message.";
  if (files.some((file) => !model.mediaTypes.includes(file.type)))
    return "Choose a model that accepts these files or remove them.";
  if (files.some((file) => file.size === 0)) return "Choose a nonempty file.";
  const size = files.reduce((sum, file) => sum + file.size, 0);
  if (size > maxUploadBytes) return "Keep attachments under 3 MiB in total.";
  if (
    remainingTokens !== undefined &&
    size > attachmentByteLimit(remainingTokens)
  )
    return "These attachments need more tokens than you have left this month. Remove files or check Billing.";
}
