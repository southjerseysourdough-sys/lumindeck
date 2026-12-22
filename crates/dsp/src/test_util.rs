use crate::Frame;

pub(crate) const RATES: [u32; 3] = [44_100, 48_000, 96_000];

/// Gain in dB at one frequency, from the impulse response of a settled filter.
pub(crate) fn response_db(rate: u32, hz: f64, mut run: impl FnMut(Frame) -> Frame) -> f64 {
    let step = hz * std::f64::consts::TAU / f64::from(rate);
    let (mut re, mut im) = (0.0, 0.0);
    for i in 0..rate / 2 {
        let x = if i == 0 { 1.0 } else { 0.0 };
        let [y, other] = run([x, x]);
        assert_eq!(y, other, "both channels are filtered alike");
        let (sin, cos) = (step * f64::from(i)).sin_cos();
        re += y * cos;
        im -= y * sin;
    }
    20.0 * re.hypot(im).log10()
}
