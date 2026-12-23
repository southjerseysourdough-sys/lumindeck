//! Reads MIDI controllers: all that are connected, also those that are plugged in later.

use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use midir::{ConnectErrorKind, Ignore, MidiInput, MidiInputConnection};

/// How soon a controller that was plugged in works. Looking takes well under a millisecond.
const LOOK_EVERY: Duration = Duration::from_secs(2);
const CLIENT: &str = "Lumindeck";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A pad or button. The value is how hard it was hit, and 0 when it is let go.
    Note,
    /// Most knobs and faders, and some buttons.
    Control,
    /// The only one with 14 bits in one message. Some controllers use it for the pitch fader.
    Bend,
}

/// What one knob, fader or button did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub device: Arc<str>,
    /// 1 to 16, as they are printed in manuals.
    pub channel: u8,
    pub kind: Kind,
    /// Which note or control. 0 for `Bend`.
    pub number: u8,
    /// Up to 127, or up to 16,383 for `Bend`.
    pub value: u16,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub name: String,
    /// Why nothing comes from it.
    pub error: Option<String>,
}

/// Reads one message. Clock, program changes, aftertouch and the like are nothing to map.
fn parse(device: &Arc<str>, bytes: &[u8]) -> Option<Message> {
    let &[status, first, second] = bytes else {
        return None;
    };
    let (kind, number, value) = match status & 0xf0 {
        0x80 => (Kind::Note, first, 0),
        0x90 => (Kind::Note, first, u16::from(second)),
        0xb0 => (Kind::Control, first, u16::from(second)),
        0xe0 => (Kind::Bend, 0, u16::from(second) << 7 | u16::from(first)),
        _ => return None,
    };
    if first > 127 || second > 127 {
        return None;
    }
    Some(Message {
        device: device.clone(),
        channel: (status & 0x0f) + 1,
        kind,
        number,
        value,
    })
}

/// The second of two equal controllers gets a 2.
fn unique_name(name: &str, taken: &[String]) -> String {
    let free = |name: &String| !taken.contains(name);
    let numbered = (2..).map(|n| format!("{name} {n}"));
    std::iter::once(name.to_owned())
        .chain(numbered)
        .find(free)
        .unwrap_or_default()
}

struct Port {
    id: String,
    name: String,
    /// Open while this is here.
    connection: Result<MidiInputConnection<()>, String>,
}

fn connect(
    input: MidiInput,
    port: &midir::MidiInputPort,
    name: &str,
    sender: Sender<Message>,
) -> Result<MidiInputConnection<()>, String> {
    let device: Arc<str> = name.into();
    input
        .connect(
            port,
            CLIENT,
            // Windows allows next to nothing in here, so the message only goes to the other thread.
            move |_, bytes, ()| {
                if let Some(message) = parse(&device, bytes) {
                    let _ = sender.send(message);
                }
            },
            (),
        )
        .map_err(|e| match e.kind() {
            ConnectErrorKind::InvalidPort => "It was unplugged".into(),
            ConnectErrorKind::Other(_) => {
                "Another program is using it. Close that, and it works here".into()
            }
        })
}

/// Opens what is new, forgets what is gone, and tries again what did not open.
fn look(ports: &mut Vec<Port>, sender: &Sender<Message>) -> Result<(), midir::InitError> {
    let input = MidiInput::new(CLIENT)?;
    let found = input.ports();
    ports.retain(|known| found.iter().any(|port| port.id() == known.id));
    for port in &found {
        let id = port.id();
        let known = ports.iter().position(|known| known.id == id);
        if known.is_some_and(|i| ports[i].connection.is_ok()) {
            continue;
        }
        let mut input = MidiInput::new(CLIENT)?;
        input.ignore(Ignore::All);
        if let Some(i) = known {
            ports[i].connection = connect(input, port, &ports[i].name, sender.clone());
        } else if let Ok(name) = input.port_name(port) {
            let taken: Vec<String> = ports.iter().map(|port| port.name.clone()).collect();
            let name = unique_name(&name, &taken);
            let connection = connect(input, port, &name, sender.clone());
            ports.push(Port {
                id,
                name,
                connection,
            });
        }
    }
    Ok(())
}

/// Everything that has come in by now, as one list: a fader sends more than a page can draw.
fn batches(messages: &Receiver<Message>, mut tell: impl FnMut(Vec<Message>)) {
    while let Ok(first) = messages.recv() {
        tell(std::iter::once(first).chain(messages.try_iter()).collect());
    }
}

/// The controllers, read on threads of their own for as long as the program runs.
#[derive(Clone, Default)]
pub struct Controllers {
    devices: Arc<Mutex<Vec<Device>>>,
}

impl Controllers {
    /// `changed` is called when a controller comes or goes, `moved` when somebody uses one.
    pub fn start(
        &self,
        changed: impl Fn(Vec<Device>) + Send + 'static,
        moved: impl FnMut(Vec<Message>) + Send + 'static,
    ) -> std::io::Result<()> {
        let (sender, messages) = channel();
        let shared = self.devices.clone();
        thread::Builder::new()
            .name("midi".into())
            .spawn(move || batches(&messages, moved))?;
        thread::Builder::new()
            .name("midi-look".into())
            .spawn(move || {
                let mut ports = Vec::new();
                loop {
                    // Without MIDI in Windows there is simply no controller.
                    let _ = look(&mut ports, &sender);
                    let now: Vec<Device> = ports
                        .iter()
                        .map(|port| Device {
                            name: port.name.clone(),
                            error: port.connection.as_ref().err().cloned(),
                        })
                        .collect();
                    let news = {
                        let mut devices = shared.lock().unwrap_or_else(PoisonError::into_inner);
                        let news = *devices != now;
                        devices.clone_from(&now);
                        news
                    };
                    if news {
                        changed(now);
                    }
                    thread::sleep(LOOK_EVERY);
                }
            })?;
        Ok(())
    }

    pub fn devices(&self) -> Vec<Device> {
        self.devices
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(bytes: &[u8]) -> Option<(u8, Kind, u8, u16)> {
        parse(&"pad".into(), bytes).map(|m| (m.channel, m.kind, m.number, m.value))
    }

    #[test]
    fn reads_what_can_be_mapped() {
        assert_eq!(read(&[0x90, 36, 100]), Some((1, Kind::Note, 36, 100)));
        // Both ways to let go of a pad.
        assert_eq!(read(&[0x90, 36, 0]), Some((1, Kind::Note, 36, 0)));
        assert_eq!(read(&[0x81, 36, 64]), Some((2, Kind::Note, 36, 0)));
        assert_eq!(read(&[0xbf, 7, 127]), Some((16, Kind::Control, 7, 127)));
        assert_eq!(read(&[0xe0, 0, 64]), Some((1, Kind::Bend, 0, 8192)));
        assert_eq!(read(&[0xe0, 127, 127]), Some((1, Kind::Bend, 0, 16_383)));
    }

    #[test]
    fn leaves_out_the_rest() {
        for bytes in [
            &[][..],
            &[0xf8],
            &[0xc0, 5],
            &[0xd0, 5],
            &[0xa0, 36, 5],
            &[0xb0, 7],
            &[0xb0, 200, 7],
            &[0xf0, 1, 2, 0xf7],
        ] {
            assert_eq!(read(bytes), None, "{bytes:?}");
        }
    }

    #[test]
    fn equal_controllers_get_different_names() {
        let taken = ["Pad".to_owned(), "Pad 2".to_owned()];
        assert_eq!(unique_name("Pad", &taken), "Pad 3");
        assert_eq!(unique_name("Mixer", &taken), "Mixer");
    }

    #[test]
    fn hands_over_all_that_came_in_at_once_and_in_order() {
        let (sender, messages) = channel();
        for value in 0..50 {
            let message = parse(&"pad".into(), &[0xb0, 7, value]).unwrap();
            sender.send(message).unwrap();
        }
        drop(sender);
        let mut got = Vec::new();
        batches(&messages, |batch| got.push(batch));
        assert_eq!(got.len(), 1);
        let values: Vec<u16> = got[0].iter().map(|message| message.value).collect();
        assert_eq!(values, (0..50).collect::<Vec<_>>());
    }
}
