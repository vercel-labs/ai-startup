export type ChatModel = { id: string; name: string; inputs: string[] };
export type ChatConfig = {
  default: string;
  automatic: ChatModel[];
  additional: ChatModel[];
};

export function parseChatConfig(value: unknown): ChatConfig {
  const config = value as Partial<ChatConfig> | null;
  if (
    !Array.isArray(config?.automatic) ||
    !config.automatic.length ||
    !Array.isArray(config.additional) ||
    typeof config.default !== "string" ||
    ![...config.automatic, ...config.additional].every(
      (entry) =>
        typeof entry?.id === "string" &&
        entry.id.trim() === entry.id &&
        entry.id.length > 0 &&
        entry.id !== "auto" &&
        typeof entry.name === "string" &&
        entry.name.trim().length > 0 &&
        Array.isArray(entry.inputs) &&
        entry.inputs.every((kind) => kind === "image" || kind === "pdf"),
    )
  )
    throw new Error(
      "Invalid lib/agent/chat-models.json: check the model IDs, names and input types.",
    );
  const ids = [...config.automatic, ...config.additional].map(({ id }) => id);
  if (
    new Set(ids).size !== ids.length ||
    (config.default !== "auto" && !ids.includes(config.default))
  )
    throw new Error(
      "Invalid lib/agent/chat-models.json: duplicate models or unknown default.",
    );
  return {
    default: config.default,
    automatic: config.automatic,
    additional: config.additional,
  };
}
