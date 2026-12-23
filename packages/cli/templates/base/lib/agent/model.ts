import { gateway, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import type { AgentModelOptionsDefinition } from "eve";
import { type DynamicModelContext, defineDynamic } from "eve/models";
import { inputMiddleware } from "@/lib/agent/chat-input";
import { automaticModels } from "@/lib/agent/chat-models";
import { discoveryMiddleware } from "@/lib/agent/discovery";

export type ModelSelection = {
  model: string;
  modelOptions?: AgentModelOptionsDefinition;
  meter?: (session: DynamicModelContext["session"]) => LanguageModelMiddleware;
};

export function configuredModels(): ModelSelection {
  const [primary, ...fallbacks] = automaticModels;
  if (!primary) throw new Error("Configure a primary chat model.");
  return {
    model: primary.id,
    modelOptions: fallbacks.length
      ? {
          providerOptions: {
            gateway: { models: fallbacks.map(({ id }) => id) },
          },
        }
      : undefined,
  };
}

export function assistantModel(selection: ModelSelection) {
  return {
    model: defineDynamic(({ session }) => {
      // Apply discovery before metering, so reservations cover the actual
      // prompt sent through Gateway, including any fallback model.
      const id = session.auth.current?.attributes.chatModel ?? "auto";
      if (typeof id !== "string") throw new Error("Invalid chat model.");
      const middleware = [
        inputMiddleware(id, !selection.meter),
        discoveryMiddleware,
      ];
      if (selection.meter) middleware.push(selection.meter(session));
      return {
        model: wrapLanguageModel({
          model: gateway(id === "auto" ? selection.model : id),
          middleware,
        }),
        modelOptions: id === "auto" ? selection.modelOptions : undefined,
      };
    }),
  };
}
