# Vendored C++ headers

Unmodified copies, taken from the `signalsmith-stretch` 0.1.3 crate source:

- [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) 1.3.1, MIT
- [Signalsmith Linear](https://github.com/Signalsmith-Audio/linear), MIT

We bind to them directly instead of using the crate, because the crate needs LLVM to build and
does not offer split computation, which spreads each FFT over many audio callbacks.
