import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Dialog } from '@/components/ui/dialog';
import type { MidiMessage } from '@/lib/engine/types';
import { receive, useMidiStore } from '@/stores/midi';
import { usePerformanceStore } from '@/stores/performance';
import { MidiDialog } from './midi-map';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const note = (number: number, value: number): MidiMessage => ({
  device: 'Pad',
  channel: 1,
  kind: 'note',
  number,
  value,
});
const mapping = () => useMidiStore.getState().mappings.Pad ?? {};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const show = () =>
  render(
    <Dialog open>
      <MidiDialog tabs={null} />
    </Dialog>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  useMidiStore.setState({ devices: [{ name: 'Pad', error: null }], mappings: {}, learning: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('teaches a button, and takes it away again', () => {
  show();
  click('Play or pause, deck B: nothing');
  act(() => {
    receive([note(40, 100), note(40, 0)]);
    vi.advanceTimersByTime(300);
  });
  expect(mapping()).toEqual({ 'note:1:40': { type: 'command', id: 'play', deck: 1 } });
  click('Play or pause, deck B: Note 40, ch 1');
  click('Remove');
  expect(mapping()).toEqual({});
});

it('does not leave a button stuck whose mapping changes', () => {
  show();
  click('Start with this');
  const cut = { type: 'command', id: 'cut' } as const;
  const { change } = useMidiStore.getState();
  change('Pad', () => ({ 'note:1:41': cut }));
  const held = () => usePerformanceStore.getState().heldCuts.length;
  receive([note(41, 100)]);
  expect(held()).toBe(1);
  change('Pad', () => ({}));
  expect(held()).toBe(0);
});

it('starts with a ready-made mapping, but only when there is none', () => {
  show();
  click('Start with this');
  expect(mapping()['note:2:44']).toEqual({ type: 'command', id: 'play', deck: 1 });
  expect(screen.queryByRole('button', { name: 'Start with this' })).toBeNull();
});

it('says what is wrong, and stops listening when it closes', () => {
  useMidiStore.setState({ devices: [{ name: 'Pad', error: 'Another program is using it' }] });
  const { unmount } = show();
  expect(screen.getByText('Another program is using it.')).toBeTruthy();
  click('Master: nothing');
  expect(useMidiStore.getState().learning).not.toBeNull();
  unmount();
  expect(useMidiStore.getState().learning).toBeNull();
});
