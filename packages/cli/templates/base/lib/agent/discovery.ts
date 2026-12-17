import type { LanguageModelMiddleware } from "ai";

export function connectionDescription(id: string, description: string) {
  return id === "notion"
    ? description +
        ' For a known page or database ID or URL, skip discovery and call eve__tool({ name: "notion__notion-fetch", input: { id } }) directly.'
    : description;
}

const SEARCH = "eve__search";
const MAX_MATCHES = 3;

type Params = Parameters<
  NonNullable<LanguageModelMiddleware["transformParams"]>
>[0]["params"];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Some MCP servers repeat their own name, e.g. a search for notion__fetch
// ranks notion__notion-fetch first, followed by unrelated tools.
function exactMatch(query: string | undefined, first: unknown) {
  if (!query || !record(first) || typeof first.tool !== "string") return false;
  const name = first.tool.toLowerCase();
  const [connection, action] = name.split("__");
  return (
    query === name ||
    (action?.startsWith(connection + "-") &&
      query === connection + "__" + action.slice(connection.length + 1))
  );
}

// Eve's default search advertises prefix-only queries and returns ten full
// schemas. Scope the model's request and keep repeated schemas out of the
// next prompt. The original results, approvals and transcript stay with Eve.
export function focusDiscovery(params: Params): Params {
  if (!params.tools?.some((tool) => tool.name === SEARCH)) return params;

  const queries = new Map<string, string>();
  const seen = new Map<string, string>();
  let useMatch = false;
  const prompt = params.prompt.map((message) => {
    if (message.role === "user") {
      seen.clear();
      queries.clear();
      useMatch = false;
    }
    if (message.role === "assistant") {
      useMatch = false;
      for (const part of message.content) {
        if (part.type !== "tool-call" || part.toolName !== SEARCH) continue;
        if (record(part.input) && typeof part.input.query === "string") {
          queries.set(part.toolCallId, part.input.query.trim().toLowerCase());
        }
      }
    }
    if (message.role !== "tool") return message;
    const content = message.content.map((part) => {
      if (
        part.type !== "tool-result" ||
        part.toolName !== SEARCH ||
        part.output.type !== "json"
      )
        return part;
      const value = part.output.value;
      if (!record(value) || !Array.isArray(value.results)) return part;
      const exact = exactMatch(queries.get(part.toolCallId), value.results[0]);
      const matches = value.results.slice(0, exact ? 1 : MAX_MATCHES);
      let repeated = matches.length > 0;
      const results = matches.map((match) => {
        if (
          !record(match) ||
          typeof match.tool !== "string" ||
          typeof match.signature !== "string"
        ) {
          repeated = false;
          return match;
        }
        const { tool, signature } = match;
        if (seen.get(tool) === signature) return { tool, alreadyListed: true };
        repeated = false;
        seen.set(tool, signature);
        return match;
      });
      // Break a discovery loop for one step. A different operation, tool
      // failure or new message can still use discovery on the next step.
      if (exact || repeated) useMatch = true;
      const remaining =
        (typeof value.remaining === "number" ? value.remaining : 0) +
        value.results.length -
        results.length;
      return {
        ...part,
        output: { ...part.output, value: { ...value, results, remaining } },
      };
    });
    return { ...message, content };
  });

  const tools: Params["tools"] = params.tools
    .filter((tool) => !useMatch || tool.name !== SEARCH)
    .map((tool) =>
      tool.type !== "function" || tool.name !== SEARCH
        ? tool
        : {
            ...tool,
            description:
              "Discover an unknown tool, skill or event. Reuse known names and signatures with eve__tool. Search once per missing capability, never by connection alone.",
            inputSchema: {
              type: "object",
              properties: {
                query: {
                  type: "string",
                  description:
                    "Exact name or connection__ plus action and object, e.g. github__ list issues.",
                },
                limit: {
                  type: "integer",
                  minimum: 1,
                  maximum: MAX_MATCHES,
                  description: "Use 1 for an exact name, otherwise up to 3.",
                },
              },
              required: ["query", "limit"],
              additionalProperties: false,
            },
          },
    );
  return { ...params, prompt, tools };
}

export const discoveryMiddleware: LanguageModelMiddleware = {
  transformParams: async ({ params }) => focusDiscovery(params),
};
