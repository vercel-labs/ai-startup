export const MAX_OUTPUT_TOKENS = 8_192;

// An inline attachment is encoded as four bytes per three input bytes. This
// is the maximum that could fit; the model meter also counts the whole prompt,
// tool schemas and earlier attachments before admitting the actual call.
export function attachmentByteLimit(remainingTokens: number) {
  return Math.max(0, Math.floor((remainingTokens - MAX_OUTPUT_TOKENS) / 4) * 3);
}
