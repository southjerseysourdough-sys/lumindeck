// Narrow C interface to Signalsmith Stretch for interleaved stereo.
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdlib>
#include <new>

#include "signalsmith-stretch.h"

#if defined(_M_X64) || defined(__x86_64__)
#include <xmmintrin.h>
#define LUMINDECK_SSE 1
#endif

#ifdef LUMINDECK_COUNT_ALLOCS
static thread_local size_t allocations = 0;

void *operator new(size_t size) {
    ++allocations;
    if (void *memory = std::malloc(size ? size : 1)) return memory;
    throw std::bad_alloc();
}
void *operator new[](size_t size) { return operator new(size); }
void operator delete(void *memory) noexcept { std::free(memory); }
void operator delete[](void *memory) noexcept { std::free(memory); }
void operator delete(void *memory, size_t) noexcept { std::free(memory); }
void operator delete[](void *memory, size_t) noexcept { std::free(memory); }

extern "C" size_t lumindeck_stretch_allocations() noexcept { return allocations; }
#endif

namespace {

template <typename Sample>
struct Interleaved {
    Sample *data;

    struct Channel {
        Sample *data;
        Sample &operator[](int index) const { return data[size_t(index) * 2]; }
    };

    Channel operator[](int channel) const { return {data + channel}; }
};

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

// Pure tones and fade-outs leave the spectrum full of denormal numbers, which are many times
// slower to compute with. Treats them as zero until the end of the scope, then restores the
// caller's floating point mode.
class NoDenormals {
#ifdef LUMINDECK_SSE
    unsigned int saved = _mm_getcsr();

public:
    NoDenormals() { _mm_setcsr(saved | 0x8040); }  // flush to zero, denormals are zero
    ~NoDenormals() { _mm_setcsr(saved); }
#else
public:
    NoDenormals() {}
#endif
};

}  // namespace

extern "C" {

Stretch *lumindeck_stretch_new(int block, int interval) noexcept {
    // A fixed seed keeps output repeatable. The generator is only used below half speed.
    auto *stretch = new Stretch(1L);
    stretch->configure(2, block, interval, true);
    return stretch;
}

void lumindeck_stretch_free(Stretch *stretch) noexcept { delete stretch; }

int lumindeck_stretch_input_latency(const Stretch *stretch) noexcept {
    return stretch->inputLatency();
}

int lumindeck_stretch_output_latency(const Stretch *stretch) noexcept {
    return stretch->outputLatency();
}

void lumindeck_stretch_reset(Stretch *stretch) noexcept { stretch->reset(); }

void lumindeck_stretch_seek(Stretch *stretch, const float *input, int frames,
                            double rate) noexcept {
    NoDenormals scope;
    stretch->seek(Interleaved<const float>{input}, frames, rate);
}

void lumindeck_stretch_process(Stretch *stretch, const float *input, int input_frames,
                               float *output, int output_frames) noexcept {
    NoDenormals scope;
    stretch->process(Interleaved<const float>{input}, input_frames,
                     Interleaved<float>{output}, output_frames);
}

}  // extern "C"
