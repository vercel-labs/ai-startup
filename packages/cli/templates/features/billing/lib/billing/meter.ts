// The extension is explicit because the offline test runs this file under Node,
// which does not resolve extensionless TypeScript specifiers.
import { randomUUID } from "node:crypto";
import type { LanguageModelMiddleware } from "ai";
import { QUOTA_EXCEEDED_MESSAGE, type Quota } from "./entitlement.ts";

export interface MeterDeps {
  record(): Promise<void>;
  quota(): Promise<Quota>;
  cancel(reason: string): void;
}

// Admission checks the allowance once, before a message starts, but one
// message can make many model calls, each resending the whole conversation.
// So every recorded call is metered and then checked: the turn waits for this
// hook before its next model call, and cancelling it there stops the reply.
// Metering stays best-effort: a thrown hook fails the user's turn, so a
// database error is logged and the turn carries on.
export async function meterModelCall({
  record,
  quota,
  cancel,
}: MeterDeps): Promise<void> {
  try {
    await record();
  } catch (error) {
    console.error("agent usage was not recorded", error);
    return;
  }
  let exceeded: boolean;
  try {
    exceeded = (await quota()).exceeded;
  } catch (error) {
    console.error("agent quota was not checked", error);
    return;
  }
  if (exceeded) cancel(QUOTA_EXCEEDED_MESSAGE);
}

// The most a model call may write. eve picks its own cap (32,768 by default)
// and has no setting for it, so every call is clamped to this here. A call cut
// off before the provider reports usage is charged as if it wrote all of it.
export const MAX_OUTPUT_TOKENS = 8_192;

export interface CallCharge {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface CallMeter {
  /** Charges a call its most before it is sent. */
  reserve(callKey: string, charge: CallCharge): Promise<void>;
  /** Replaces the reservation with what the provider reported. */
  settle(callKey: string, charge: CallCharge): Promise<void>;
}

// A provider reports a call's tokens only when its stream finishes, so a call
// the user stops reports nothing. For text prompts, the request bounds the cost: a token
// always covers at least one byte, so the serialized prompt and tool schemas
// hold more bytes than the call has input tokens, and output is clamped.
export function reservationFor(request: unknown): CallCharge {
  return {
    inputTokens: new TextEncoder().encode(JSON.stringify(request)).length,
    outputTokens: MAX_OUTPUT_TOKENS,
  };
}

export function meteringMiddleware(
  meter: CallMeter | null,
): LanguageModelMiddleware {
  return {
    async transformParams({ params }) {
      return {
        ...params,
        maxOutputTokens: Math.min(
          params.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
          MAX_OUTPUT_TOKENS,
        ),
      };
    },
    async wrapGenerate({ doGenerate, params }) {
      if (!meter) return doGenerate();
      const call = await reserve(meter, params);
      let result: Awaited<ReturnType<typeof doGenerate>>;
      try {
        result = await doGenerate();
      } catch (error) {
        if (refusedUnbilled(error)) await release(meter, call);
        throw error;
      }
      await settle(meter, call, result.usage);
      return result;
    },
    async wrapStream({ doStream, params }) {
      if (!meter) return doStream();
      const call = await reserve(meter, params);
      let result: Awaited<ReturnType<typeof doStream>>;
      try {
        result = await doStream();
      } catch (error) {
        if (refusedUnbilled(error)) await release(meter, call);
        throw error;
      }
      // A stream that is stopped, or that fails part way, may already have
      // been billed and reports no usage, so its reservation stands.
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream({
            async transform(part, controller) {
              if (part.type === "finish") {
                await settle(meter, call, part.usage);
              }
              controller.enqueue(part);
            },
          }),
        ),
      };
    },
  };
}

type CallParams = Parameters<
  NonNullable<LanguageModelMiddleware["wrapStream"]>
>[0]["params"];

type ReportedUsage = {
  readonly inputTokens: { readonly total: number | undefined };
  readonly outputTokens: { readonly total: number | undefined };
};

interface Reservation {
  readonly key: string;
  readonly charge: CallCharge;
}

// Every call gets its own row: a retry or a replayed step is another request
// the provider bills, so it must not replace an earlier call's charge. A call
// that cannot be reserved is not sent, so no call goes uncharged.
async function reserve(
  meter: CallMeter,
  params: CallParams,
): Promise<Reservation> {
  // Providers decode attachments before measuring input. Their encoded
  // size does not bound the token cost, so do not dispatch a metered file.
  if (
    params.prompt.some(
      (message) =>
        message.role === "user" &&
        message.content.some((part) => part.type !== "text"),
    )
  )
    throw new Error("Attachments are not supported in metered model calls.");
  const charge = reservationFor({
    prompt: params.prompt,
    tools: params.tools ?? [],
  });
  const key = randomUUID();
  await meter.reserve(key, charge);
  return { key, charge };
}

// Only an error response the provider sent before generating anything proves
// the call was not billed: a 4xx refusal, other than a timeout. A network
// failure, a 5xx or an abort may follow billed work.
function refusedUnbilled(error: unknown): boolean {
  const status =
    typeof error === "object" && error !== null && "statusCode" in error
      ? error.statusCode
      : undefined;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 408
  );
}

// A total the provider leaves out is not a zero, so it keeps the reservation.
async function settle(
  meter: CallMeter,
  { key, charge }: Reservation,
  usage: ReportedUsage,
): Promise<void> {
  await write(meter, key, {
    inputTokens: usage.inputTokens.total ?? charge.inputTokens,
    outputTokens: usage.outputTokens.total ?? charge.outputTokens,
  });
}

async function release(meter: CallMeter, { key }: Reservation): Promise<void> {
  await write(meter, key, { inputTokens: 0, outputTokens: 0 });
}

async function write(
  meter: CallMeter,
  key: string,
  charge: CallCharge,
): Promise<void> {
  try {
    await meter.settle(key, charge);
  } catch (error) {
    console.error("model call usage was not recorded", error);
  }
}
