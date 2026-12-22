//! The output devices Windows knows, for the settings screen.

use serde::Serialize;
use wasapi::{DeviceEnumerator, Direction, initialize_mta};

use super::{EngineError, exclusive};

/// What a device can do when Lumindeck has it to itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExclusiveSupport {
    pub sample_rate: u32,
    /// The smallest buffer the driver accepts.
    pub min_buffer_ms: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDevice {
    /// Windows' stable identifier, stored in the settings.
    pub id: String,
    pub name: String,
    pub is_default: bool,
    /// `None` when the device offers no exclusive format we can write.
    pub exclusive: Option<ExclusiveSupport>,
}

/// Lists the connected output devices. Runs on its own thread because COM is set up per thread.
pub fn output_devices() -> Result<Vec<OutputDevice>, EngineError> {
    std::thread::Builder::new()
        .name("lumindeck-devices".into())
        .spawn(list)
        .map_err(|e| EngineError::Thread(e.to_string()))?
        .join()
        .map_err(|_| EngineError::Thread("listing the audio devices failed".into()))?
        .map_err(|e| EngineError::Devices(e.to_string()))
}

fn list() -> Result<Vec<OutputDevice>, wasapi::WasapiError> {
    initialize_mta().ok()?;
    let enumerator = DeviceEnumerator::new()?;
    let default = enumerator
        .get_default_device(Direction::Render)
        .and_then(|d| d.get_id())
        .ok();
    let collection = enumerator.get_device_collection(Direction::Render)?;
    let mut devices = Vec::new();
    for device in &collection {
        // A device unplugged while listing is simply left out.
        let Ok(device) = device else { continue };
        let (Ok(id), Ok(name)) = (device.get_id(), device.get_friendlyname()) else {
            continue;
        };
        devices.push(OutputDevice {
            is_default: default.as_deref() == Some(id.as_str()),
            exclusive: exclusive::probe(&device).map(|s| ExclusiveSupport {
                sample_rate: s.sample_rate,
                min_buffer_ms: s.min_buffer_ms,
            }),
            id,
            name,
        });
    }
    Ok(devices)
}
