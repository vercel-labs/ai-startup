"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { invite } from "@/lib/workspace/actions";

export function Invite() {
  const [result, action, pending] = useActionState(invite, "");
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Invite email"
          type="email"
          name="email"
          required
          maxLength={254}
          placeholder="teammate@example.com"
          className="min-w-44 flex-1"
        />
        <Button disabled={pending}>Create invite link</Button>
      </div>
      <div
        aria-live="polite"
        className="space-y-2 text-sm text-muted-foreground"
      >
        {result.startsWith("/") ? (
          <>
            <p>
              Send this private link to the invited person. It expires in 48
              hours. Creating a new link for this address replaces the previous
              one.
            </p>
            <Input
              readOnly
              aria-label="Private invite link"
              onFocus={(e) => e.target.select()}
              value={window.location.origin + result}
            />
          </>
        ) : (
          result
        )}
      </div>
    </form>
  );
}
