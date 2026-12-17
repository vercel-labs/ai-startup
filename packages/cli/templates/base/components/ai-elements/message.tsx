"use client";

import { cn } from "@/lib/utils";
import type { UIMessage } from "ai";
import type { ComponentProps, HTMLAttributes } from "react";
import { memo } from "react";
import {
  defaultComponents,
  type DefaultComponents,
  Streamdown,
} from "streamdown";
import { domain, webUrl } from "@/lib/agent/web";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      "group flex w-full max-w-[95%] flex-col gap-2",
      from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
      className,
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "is-user:dark flex w-fit max-w-full min-w-0 flex-col gap-2 overflow-hidden text-sm",
      "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
      "group-[.is-assistant]:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);

// Preserve descriptive links, dashboard navigation and Streamdown's link checks.
const Citation: DefaultComponents["a"] = (props) => {
  const url = webUrl(props.href);
  const label = props.children;
  if (
    !url ||
    typeof label !== "string" ||
    (label !== props.href && label !== domain(url) && label !== url.hostname)
  )
    return <defaultComponents.a {...props} />;
  return (
    <defaultComponents.a
      {...props}
      className="inline-block max-w-full truncate rounded-full bg-muted px-2 align-middle text-xs leading-5 font-normal text-muted-foreground no-underline hover:text-foreground"
      title={url.href}
    >
      {domain(url)}
    </defaultComponents.a>
  );
};

export const webResponseComponents = { a: Citation };

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => (
    <Streamdown
      className={cn(
        "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
      {...props}
    />
  ),
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    prevProps.components === nextProps.components &&
    prevProps.mode === nextProps.mode,
);

MessageResponse.displayName = "MessageResponse";
