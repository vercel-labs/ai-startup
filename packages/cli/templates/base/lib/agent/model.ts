import { gateway, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import type { AgentModelOptionsDefinition } from "eve";
import { defineDynamic, type DynamicModelContext } from "eve/models";
import { discoveryMiddleware } from "@/lib/agent/discovery";

export type ModelSelection = {
  model: string;
  modelOptions?: AgentModelOptionsDefinition;
  meter?: (session: DynamicModelContext["session"]) => LanguageModelMiddleware;
};

export function assistantModel(selection: ModelSelection) {
  return {
    model: defineDynamic(({ session }) => {
      // Apply discovery before metering, so reservations cover the actual
      // prompt sent through Gateway, including any fallback model.
      const middleware = [discoveryMiddleware];
      if (selection.meter) middleware.push(selection.meter(session));
      return {
        model: wrapLanguageModel({
          model: gateway(selection.model),
          middleware,
        }),
        modelOptions: selection.modelOptions,
      };
    }),
  };
}
