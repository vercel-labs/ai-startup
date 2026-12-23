export type GatewayStatus = "ready" | "blocked" | "unverified";

export function gatewayStatus(
  account: string,
  primary: string | undefined,
): GatewayStatus {
  if (
    account === "unavailable" ||
    primary === "ineligible" ||
    primary === "missing"
  )
    return "blocked";
  return primary === "eligible" ? "ready" : "unverified";
}
