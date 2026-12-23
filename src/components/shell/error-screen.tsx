import { Component, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

interface State {
  error: Error | null;
}

/**
 * Stands in when the screen itself fails. The engine does not depend on it, so the music plays on,
 * and the tracks and settings are still there when the screen comes back.
 */
export class ErrorScreen extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="grid h-full place-content-center gap-4 p-8 text-center">
        <h1 className="text-lg font-semibold text-fg">The screen had a problem</h1>
        <p className="text-sm text-fg-muted">
          The sound is not affected. What was playing plays on.
        </p>
        <p className="max-w-lg font-mono text-xs break-words text-fg-muted">{error.message}</p>
        <Button
          autoFocus
          className="justify-self-center"
          onClick={() => {
            this.setState({ error: null });
          }}
        >
          Bring the screen back
        </Button>
      </div>
    );
  }
}
