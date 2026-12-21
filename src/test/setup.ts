// jsdom has no layout engine and no ResizeObserver. Radix measures some controls (Slider thumbs)
// with it, so tests get an inert stand-in. Real sizes never matter in these tests.
class InertResizeObserver implements ResizeObserver {
  observe(): void {
    // No layout in jsdom: nothing ever resizes.
  }
  unobserve(): void {
    // Nothing to stop observing.
  }
  disconnect(): void {
    // Nothing to release.
  }
}

if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = InertResizeObserver;
}
