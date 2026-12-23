/// A value that moves to each new target in a straight line, so control changes never click.
#[derive(Debug, Clone)]
pub struct Ramp {
    value: f32,
    target: f32,
    step: f32,
    remaining: u32,
    frames: u32,
}

impl Ramp {
    /// `frames` is how long each move takes.
    pub fn new(value: f32, frames: u32) -> Self {
        Self {
            value,
            target: value,
            step: 0.0,
            remaining: 0,
            frames: frames.max(1),
        }
    }

    pub fn set(&mut self, target: f32) {
        if target != self.target {
            self.target = target;
            self.step = (target - self.value) / self.frames as f32;
            self.remaining = self.frames;
        }
    }

    /// Jumps to the target.
    pub fn settle(&mut self) {
        self.value = self.target;
        self.remaining = 0;
    }

    /// It rests at this value.
    pub fn is_at(&self, value: f32) -> bool {
        self.remaining == 0 && self.value == value
    }

    /// The value for this frame.
    #[inline]
    pub fn next_value(&mut self) -> f32 {
        let value = self.value;
        if self.remaining > 0 {
            self.remaining -= 1;
            self.value += self.step;
            if self.remaining == 0 {
                self.value = self.target;
            }
        }
        value
    }
}
