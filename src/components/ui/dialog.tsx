import * as React from 'react';
import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { rise } from '@/lib/motion';
import { cn } from '@/lib/utils';

const Dialog = DialogPrimitive.Root;

/** Opens on the chosen radio button. By itself the dialog would go to the first one. */
function focusChosen(event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const first = event.currentTarget.querySelector<HTMLInputElement>('input[type=radio]');
  const chosen = event.currentTarget.querySelector<HTMLInputElement>('input[type=radio]:checked');
  if (!chosen || first?.name !== chosen.name) return;
  event.preventDefault();
  chosen.focus();
}

function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60" />
      <DialogPrimitive.Content
        ref={rise}
        onOpenAutoFocus={focusChosen}
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(560px,calc(100vw-2rem))] -translate-1/2 flex-col rounded-lg border border-line-strong bg-surface-1 shadow-2xl outline-none',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className="absolute top-3 right-3 grid size-9 place-items-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg"
          aria-label="Close"
        >
          <X className="size-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title className={cn('text-lg font-semibold text-fg', className)} {...props} />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description className={cn('text-sm text-fg-muted', className)} {...props} />
  );
}

export { Dialog, DialogContent, DialogDescription, DialogTitle };
