import type { ReactNode } from 'react';

/** The top of a page of settings. It leaves the corner free for the button that closes them. */
export function SettingsHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex flex-col gap-1 border-b border-line p-4 pr-14">
      <h3 className="text-lg font-semibold text-fg">{title}</h3>
      {children}
    </header>
  );
}

export function SettingsFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="mt-auto flex items-center gap-2 border-t border-line p-4">{children}</footer>
  );
}
