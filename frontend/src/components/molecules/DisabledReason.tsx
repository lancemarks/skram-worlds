'use client';

import { cloneElement, FC, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const TAP_MS = 5000;

interface DisabledReasonProps {
  reason: string;
  // shown above the reason, where the button shows no name of its own
  heading?: ReactNode;
  // a button marked aria-disabled: one with `disabled` gets no pointer or focus events
  children: ReactElement<{ 'aria-describedby'?: string }>;
}

// Says why a button is off: on hover and focus, and on a tap for a tablet, which has no hover.
export const DisabledReason: FC<DisabledReasonProps> = ({ reason, heading, children }) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const touched = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <div>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          asChild
          onPointerDown={(event: PointerEvent) => {
            touched.current = event.pointerType !== 'mouse';
          }}
          onClick={(event: MouseEvent) => {
            // the tooltip would close itself on a click
            event.preventDefault();
            setOpen(true);
            window.clearTimeout(timer.current);
            if (touched.current) timer.current = window.setTimeout(() => setOpen(false), TAP_MS);
            touched.current = false;
          }}
        >
          {/* set on the child, so an open tooltip does not add the reason a second time */}
          {cloneElement(children, { 'aria-describedby': id })}
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8} collisionPadding={8} className="max-w-56 text-sm">
          {heading && <p className="font-semibold">{heading}</p>}
          {reason}
        </TooltipContent>
      </Tooltip>
      <span id={id} hidden>
        {reason}
      </span>
    </div>
  );
};
