import * as React from "react";

import { cn } from "@/lib/utils";

type InfiniteCarouselProps = React.ComponentProps<"div"> & {
  duration?: number;
};

function InfiniteCarousel({
  children,
  className,
  duration = 24,
  ...props
}: InfiniteCarouselProps) {
  const items = React.Children.toArray(children);

  return (
    <div
      className={cn(
        "group overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]",
        className,
      )}
      role="region"
      aria-roledescription="carousel"
      {...props}
    >
      <div
        className="flex w-max animate-[infinite-carousel_var(--carousel-duration)_linear_infinite] motion-reduce:animate-none group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]"
        style={
          {
            "--carousel-duration": `${duration}s`,
          } as React.CSSProperties
        }
      >
        <div className="flex gap-3 pr-3">{items}</div>
        <div className="flex gap-3 pr-3" aria-hidden="true">
          {items}
        </div>
      </div>
    </div>
  );
}

export { InfiniteCarousel };
