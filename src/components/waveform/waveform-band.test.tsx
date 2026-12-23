import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useTracksStore } from '@/stores/tracks';
import { useWaveColorStore, useZoomStore, ZOOM_SECONDS } from '@/stores/waveforms';
import { WaveformBand } from './waveform-band';

beforeEach(() => {
  useZoomStore.setState({ zoom: 2 });
});
afterEach(cleanup);

it('shows a lane per deck and stops zooming at both ends', () => {
  render(<WaveformBand deckCount={2} />);
  expect(screen.getByRole('img', { name: /Deck A waveform/ })).toBeTruthy();
  expect(screen.getByRole('img', { name: /Deck B waveform/ })).toBeTruthy();
  const closer = screen.getByRole<HTMLButtonElement>('button', { name: 'Zoom in' });
  const wider = screen.getByRole<HTMLButtonElement>('button', { name: 'Zoom out' });

  fireEvent.click(closer);
  fireEvent.click(closer);
  expect(useZoomStore.getState().zoom).toBe(0);
  expect(closer.disabled).toBe(true);
  ZOOM_SECONDS.forEach(() => fireEvent.click(wider));
  expect(useZoomStore.getState().zoom).toBe(ZOOM_SECONDS.length - 1);
  expect(wider.disabled).toBe(true);
});

it('says which deck is empty, on a lane that takes a track for it', () => {
  render(<WaveformBand deckCount={2} />);
  const hint = () =>
    screen.queryByText(/Drop a track here/, { selector: '[data-deck-color="B"] *' });
  expect(hint()?.closest<HTMLElement>('[data-deck-index]')?.dataset.deckIndex).toBe('1');
  act(() => {
    useTracksStore.setState({ decks: { 1: { track: null, pending: true } } });
  });
  expect(hint()).toBeNull();
  act(() => {
    useTracksStore.setState({ decks: {} });
  });
});

it('changes the colours of the waveforms', () => {
  render(<WaveformBand deckCount={2} />);
  const button = screen.getByRole('button', { name: 'A colour for each band' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(useWaveColorStore.getState().colors).toBe('bands');
  fireEvent.click(button);
  expect(useWaveColorStore.getState().colors).toBe('deck');
});

it('zooms with the wheel, adds up small turns and keeps the page still', () => {
  render(<WaveformBand deckCount={2} />);
  const band = screen.getByRole('region', { name: 'Waveforms' });
  const turn = (deltaY: number) => {
    const event = createEvent.wheel(band, { deltaY });
    fireEvent(band, event);
    return event.defaultPrevented;
  };
  expect(turn(100)).toBe(true);
  expect(useZoomStore.getState().zoom).toBe(3);
  turn(-40);
  turn(-40);
  expect(useZoomStore.getState().zoom).toBe(3);
  turn(-40);
  expect(useZoomStore.getState().zoom).toBe(2);
});
