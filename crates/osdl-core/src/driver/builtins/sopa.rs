//! SOPA pneumatic pipette codec (ASCII text protocol over RS-485).
//!
//! Frame format (manual §9, confirmed frame-by-frame on hardware 2026-12-08):
//!   TX: header('/' or '[') + address(ASCII) + command_body + 'E' + checksum(1 byte)
//!   RX: '/' + address(ASCII) + **9 data bytes** + 'E' + checksum(1 byte)  = 13 bytes
//!
//! The checksum is the low byte of the sum of all preceding bytes.
//! Trailing `E` is mandatory: a frame without it gets no reply at all.
//! Extra `E` bytes before the tail are tolerated by the device (verified), so the
//! slightly non-canonical `/4HEE` form this codec emits keeps working.
//!
//! Two kinds of reply data region:
//!   - status:  `06 <code> <ASCII value>`   (0x06 prefix is constant, code is byte 1)
//!   - data:    `<tag><value>`              (`l313`, `T0`, `j1.000`, `%350`, `V\x06I`, …)
//!
//! Shares the same RS-485 bus as XYZ stepper motors (Modbus RTU),
//! but uses a different protocol (ASCII text vs binary Modbus).

use crate::protocol::DeviceCommand;
use std::collections::HashMap;

/// Device-specific configuration.
#[derive(Debug, Clone)]
pub struct SopaConfig {
    /// Device address on the RS-485 bus (typically 4).
    pub address: u8,
    /// Header character: '/' for terminal/debug, '[' for OEM.
    pub comm_type: char,
}

impl Default for SopaConfig {
    fn default() -> Self {
        Self {
            address: 4,
            comm_type: '/',
        }
    }
}

/// Build a complete SOPA command frame with header, address, body, tail, and checksum.
fn build_command(config: &SopaConfig, cmd_body: &str) -> Vec<u8> {
    let cmd_str = format!("/{}{cmd_body}E", config.address);
    let cmd_bytes = cmd_str.as_bytes();
    let checksum: u8 = cmd_bytes.iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    let mut result = cmd_bytes.to_vec();
    result.push(checksum);
    result
}

/// Format a µL argument the way the manual specifies: **up to 3 decimals**,
/// trailing zeros trimmed (`200.0 → "200"`, `2.5 → "2.5"`, `100.125 → "100.125"`).
///
/// The old code did `volume as i64`, which silently turned `2.5 µL` into `P2`.
/// The device accepts 3 decimals (verified 2026-12-08: `A100.125` was accepted
/// and moved the plunger to the 100.125 µL position).
fn format_ul(value: f64, action: &str) -> Result<String, String> {
    if !value.is_finite() {
        return Err(format!(
            "{} requires a finite volume, got {}",
            action, value
        ));
    }
    if value < 0.0 {
        return Err(format!("{} volume must be >= 0, got {}", action, value));
    }
    let text = format!("{:.3}", value);
    let text = text.trim_end_matches('0').trim_end_matches('.');
    Ok(text.to_string())
}

/// Encode a high-level command into SOPA protocol bytes.
pub fn encode(config: &SopaConfig, cmd: &DeviceCommand) -> Result<Vec<u8>, String> {
    match cmd.action.as_str() {
        "initialize" => Ok(build_command(config, "HE")),

        "eject_tip" => Ok(build_command(config, "RE")),

        "aspirate" => {
            let volume = cmd
                .params
                .get("volume")
                .and_then(|v| v.as_f64())
                .ok_or("aspirate requires 'volume' (float, uL)")?;
            Ok(build_command(
                config,
                &format!("P{}", format_ul(volume, "aspirate")?),
            ))
        }

        "dispense" => {
            let volume = cmd
                .params
                .get("volume")
                .and_then(|v| v.as_f64())
                .ok_or("dispense requires 'volume' (float, uL)")?;
            Ok(build_command(
                config,
                &format!("D{}", format_ul(volume, "dispense")?),
            ))
        }

        "move_absolute" => {
            let position = cmd
                .params
                .get("position")
                .and_then(|v| v.as_f64())
                .ok_or("move_absolute requires 'position' (float, uL)")?;
            Ok(build_command(
                config,
                &format!("A{}", format_ul(position, "move_absolute")?),
            ))
        }

        "query_status" => Ok(build_command(config, "Q")),
        "query_position" => Ok(build_command(config, "Q18")),
        "query_tip" => Ok(build_command(config, "Q28")),
        "get_firmware" => Ok(build_command(config, "VE")),

        "set_max_speed" => {
            let speed = cmd
                .params
                .get("speed")
                .and_then(|v| v.as_u64())
                .ok_or("set_max_speed requires 'speed' (int)")?;
            Ok(build_command(config, &format!("s{}", speed)))
        }

        "set_start_speed" => {
            let speed = cmd
                .params
                .get("speed")
                .and_then(|v| v.as_u64())
                .ok_or("set_start_speed requires 'speed' (int)")?;
            Ok(build_command(config, &format!("b{}", speed)))
        }

        "set_cutoff_speed" => {
            let speed = cmd
                .params
                .get("speed")
                .and_then(|v| v.as_u64())
                .ok_or("set_cutoff_speed requires 'speed' (int)")?;
            Ok(build_command(config, &format!("c{}", speed)))
        }

        "set_acceleration" => {
            let accel = cmd
                .params
                .get("acceleration")
                .and_then(|v| v.as_u64())
                .ok_or("set_acceleration requires 'acceleration' (int)")?;
            Ok(build_command(config, &format!("a{}", accel)))
        }

        other => Err(format!("unknown sopa action: {}", other)),
    }
}

/// Decode a SOPA response into status properties.
///
/// Returns `None` if no frame in `bytes` is addressed to this device, fails its
/// checksum, or carries nothing we can name.
///
/// Reply frames are **fixed size** (manual §9.1 / verified frame-by-frame on
/// hardware 2026-12-08):
///
/// ```text
/// '/' + address(ASCII) + 9 data bytes + 'E' + checksum  = 13 bytes
/// ```
///
/// The data region is either
///   - a status frame: `06 <code> <ASCII value>` (0x06 prefix is constant), or
///   - a data frame:   `<tag><value>`, e.g. `l313` (position), `T0` (no tip),
///     `j1.000`, `%350`, `V\x06I` (firmware, binary).
///
/// Several frames are commonly batched into one serial chunk (the device sends
/// "command started" `06 0A …` first, then either `06 00 …` or the data frame).
/// We take the **last** matching frame, which is the one carrying the answer.
///
/// Note: the reply address is the raw address byte (0x04 for address 4); a few
/// firmwares echo it as ASCII ('4'). Both are accepted.
pub fn decode(config: &SopaConfig, bytes: &[u8]) -> Option<HashMap<String, serde_json::Value>> {
    /// 1 addr + 1 header + 9 data + 1 tail + 1 checksum.
    const FRAME_LEN: usize = 13;
    const DATA_LEN: usize = 9;
    const DATA_START: usize = 2;
    const TAIL_INDEX: usize = DATA_START + DATA_LEN; // 11, must be 'E'
    const CKS_INDEX: usize = FRAME_LEN - 1; // 12

    let ascii_addr = config.address.wrapping_add(b'0');

    let mut frames: Vec<&[u8]> = Vec::new();
    let mut i = 0usize;
    while i + FRAME_LEN <= bytes.len() {
        if bytes[i] != b'/' {
            i += 1;
            continue;
        }
        let frame = &bytes[i..i + FRAME_LEN];

        // Resynchronise byte-by-byte on anything that is not a complete, valid
        // frame: a stray '/' in noise must not make us skip over the real frame
        // that follows it.
        let addr = frame[1];
        let addressed = addr == config.address || addr == ascii_addr;
        let tail_ok = frame[TAIL_INDEX] == b'E';
        let checksum: u8 = frame[..CKS_INDEX]
            .iter()
            .fold(0u8, |acc, &b| acc.wrapping_add(b));
        let checksum_ok = frame[CKS_INDEX] == checksum;

        if addressed && tail_ok && checksum_ok {
            frames.push(frame);
            i += FRAME_LEN;
        } else {
            i += 1;
        }
    }

    let frame = frames.last()?;
    let data = &frame[DATA_START..DATA_START + DATA_LEN];
    let mut props = HashMap::new();

    if data[0] == 0x06 {
        // Status frame. 0x06 is a constant prefix; the code is the next byte.
        props.insert("status".into(), status_name(data[1]));
    } else {
        match data[0] {
            // `Tx` — tip present (1) or absent (0).
            b'T' => match data[1] {
                b'1' => {
                    props.insert("tip_present".into(), serde_json::json!(true));
                }
                b'0' => {
                    props.insert("tip_present".into(), serde_json::json!(false));
                }
                _ => {}
            },
            // `l<n>` — plunger position in **increments** (manual §6.7 Q18),
            // not µL. The µL conversion factor is model/calibration dependent
            // (this unit measured ≈3.14 increments/µL on 2026-12-08), so we
            // expose the raw count and let callers apply their own calibration.
            b'l' => {
                if let Some(rest) = ascii_number(&data[1..]) {
                    props.insert("position_increments".into(), serde_json::json!(rest));
                }
            }
            // `V<bytes>` — firmware, binary in practice (`V\x06I` → "0649"),
            // even though the manual writes it as "Vxxxx" hex text.
            b'V' => {
                let payload: Vec<u8> = data[1..].iter().copied().take_while(|&b| b != 0).collect();
                if !payload.is_empty() {
                    let hex: String = payload.iter().map(|b| format!("{:02x}", b)).collect();
                    props.insert("firmware".into(), serde_json::json!(hex));
                }
            }
            _ => {}
        }
    }

    if props.is_empty() {
        // Unknown/unparsed frame: report nothing rather than inventing a status.
        // (The old fallback inserted `status: "ok"`, which made every data frame
        // — `l…`, `T0`, `V…` — look like "no error".)
        return None;
    }
    Some(props)
}

/// Parse the leading ASCII signed integer of a zero-padded field.
fn ascii_number(bytes: &[u8]) -> Option<i64> {
    let end = bytes
        .iter()
        .position(|b| !(b.is_ascii_digit() || *b == b'-' || *b == b'+'))
        .unwrap_or(bytes.len());
    if end == 0 {
        return None;
    }
    std::str::from_utf8(&bytes[..end]).ok()?.parse().ok()
}

/// Manual §5.10.2 / §7.2 status codes.
fn status_name(code: u8) -> serde_json::Value {
    let name = match code {
        0x00 => "no_error",
        0x01 => "previous_action_incomplete",
        0x02 => "not_initialized",
        0x03 => "overload",
        0x04 => "invalid_command",
        0x05 => "lld_fault",
        0x06 => "reserved_06", // manual: 保留
        0x07 => "timeout",
        0x08 => "command_failed",
        0x09 => "command_buffer_overflow",
        0x0A => "command_started", // not an error
        0x0B => "tip_lost",
        0x0C => "not_registered",
        0x0D => "air_aspirate",
        0x0E => "needle_block",
        0x0F => "reserved_0f",
        0x10 => "foam",
        0x11 => "volume_exceeds_tip",
        0x12 => "pressure_out_of_range",
        0x13 => "under_aspirate",
        0x14 => "dry_dispense",
        0x15 => "dispense_blocked",
        _ => "unknown",
    };
    serde_json::json!(name)
}

// --------------- Driver trait impl ---------------

use crate::driver::registry::DriverRegistry;
use crate::driver::Driver;

/// SOPA pipette driver instance (pre-configured).
pub struct SopaDriver {
    config: SopaConfig,
}

impl Driver for SopaDriver {
    fn name(&self) -> &str {
        "sopa"
    }

    fn encode(&self, cmd: &DeviceCommand) -> Result<Vec<u8>, String> {
        encode(&self.config, cmd)
    }

    fn decode(&self, bytes: &[u8]) -> Option<HashMap<String, serde_json::Value>> {
        decode(&self.config, bytes)
    }
}

/// Create a SopaDriver from YAML device config.
pub fn create_from_yaml(yaml: &serde_yaml::Value) -> Result<Box<dyn Driver>, String> {
    let mut cfg = SopaConfig::default();
    if let Some(addr) = yaml.get("address").and_then(|v| v.as_u64()) {
        cfg.address = addr as u8;
    }
    if let Some(ct) = yaml
        .get("comm_type")
        .and_then(|v| v.as_str())
        .and_then(|s| s.chars().next())
    {
        cfg.comm_type = ct;
    }
    Ok(Box::new(SopaDriver { config: cfg }))
}

/// Register this driver with the registry.
pub fn register(registry: &mut DriverRegistry) {
    registry.register("sopa", create_from_yaml);
}

// --------------- Tests ---------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::DeviceCommand;

    fn default_config() -> SopaConfig {
        SopaConfig::default() // address 4, header '/'
    }

    fn make_cmd(action: &str, params: serde_json::Value) -> DeviceCommand {
        DeviceCommand {
            command_id: "test".into(),
            device_id: "pipette-01".into(),
            action: action.into(),
            params,
        }
    }

    /// Reply frames captured from hardware (2026-12-08). All are exactly 13 bytes:
    /// `/` addr 9 data bytes `E` checksum.
    const F_STATUS_STARTED: &[u8] = &[0x2f, 0x04, 0x06, 0x0a, 0x30, 0, 0, 0, 0, 0, 0, 0x45, 0xb8];
    const F_STATUS_NO_ERROR: &[u8] = &[0x2f, 0x04, 0x06, 0x00, 0x30, 0, 0, 0, 0, 0, 0, 0x45, 0xae];
    const F_STATUS_INVALID: &[u8] = &[0x2f, 0x04, 0x06, 0x04, 0x30, 0, 0, 0, 0, 0, 0, 0x45, 0xb2];
    const F_STATUS_NOT_INIT: &[u8] = &[0x2f, 0x04, 0x06, 0x02, 0x30, 0, 0, 0, 0, 0, 0, 0x45, 0xb0];
    const F_TIP_ABSENT: &[u8] = &[0x2f, 0x04, 0x54, 0x30, 0, 0, 0, 0, 0, 0, 0, 0x45, 0xfc];
    const F_TIP_PRESENT: &[u8] = &[0x2f, 0x04, 0x54, 0x31, 0, 0, 0, 0, 0, 0, 0, 0x45, 0xfd];
    /// `Q18` reply `l1569` (plunger position in increments).
    const F_POS_1569: &[u8] = &[
        0x2f, 0x04, 0x6c, 0x31, 0x35, 0x36, 0x39, 0, 0, 0, 0, 0x45, 0xb9,
    ];
    /// `V` reply: tag 'V' + binary version bytes 0x06 0x49.
    const F_FIRMWARE: &[u8] = &[0x2f, 0x04, 0x56, 0x06, 0x49, 0, 0, 0, 0, 0, 0, 0x45, 0x1d];

    #[test]
    fn test_build_command_checksum() {
        let config = default_config();
        let frame = build_command(&config, "HE");
        let expected_prefix = b"/4HEE";
        assert_eq!(&frame[..5], expected_prefix);
        let checksum: u8 = expected_prefix
            .iter()
            .fold(0u8, |acc, &b| acc.wrapping_add(b));
        assert_eq!(frame[5], checksum);
        assert_eq!(frame.len(), 6);
    }

    #[test]
    fn test_encode_initialize() {
        let config = default_config();
        let cmd = make_cmd("initialize", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert!(bytes.starts_with(b"/4HEE"));
    }

    #[test]
    fn test_encode_aspirate() {
        let config = default_config();
        let cmd = make_cmd("aspirate", serde_json::json!({"volume": 200.0}));
        let bytes = encode(&config, &cmd).unwrap();
        assert!(bytes.starts_with(b"/4P200E"));
    }

    /// 小数必须保留：设备支持 3 位小数（2026-12-08 实测 `A100.125` 被接受并照做）。
    /// 旧实现 `volume as i64` 会把 2.5 µL 发成 `P2`。
    #[test]
    fn test_encode_preserves_sub_microlitre_volume() {
        let config = default_config();

        let cmd = make_cmd("aspirate", serde_json::json!({"volume": 2.5}));
        assert!(encode(&config, &cmd).unwrap().starts_with(b"/4P2.5E"));

        let cmd = make_cmd("dispense", serde_json::json!({"volume": 100.125}));
        assert!(encode(&config, &cmd).unwrap().starts_with(b"/4D100.125E"));

        let cmd = make_cmd("move_absolute", serde_json::json!({"position": 10.25}));
        assert!(encode(&config, &cmd).unwrap().starts_with(b"/4A10.25E"));

        // Whole numbers must not grow a ".000" suffix.
        let cmd = make_cmd("aspirate", serde_json::json!({"volume": 200.0}));
        assert_eq!(encode(&config, &cmd).unwrap(), b"/4P200E\x8a".to_vec());
    }

    #[test]
    fn test_encode_rejects_negative_volume() {
        let config = default_config();
        let cmd = make_cmd("aspirate", serde_json::json!({"volume": -1.0}));
        assert!(encode(&config, &cmd).is_err());
    }

    #[test]
    fn test_encode_dispense() {
        let config = default_config();
        let cmd = make_cmd("dispense", serde_json::json!({"volume": 100.0}));
        let bytes = encode(&config, &cmd).unwrap();
        assert!(bytes.starts_with(b"/4D100E"));
    }

    #[test]
    fn test_encode_eject_tip() {
        let config = default_config();
        let cmd = make_cmd("eject_tip", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert!(bytes.starts_with(b"/4REE"));
    }

    #[test]
    fn test_encode_query_tip() {
        let config = default_config();
        let cmd = make_cmd("query_tip", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert!(bytes.starts_with(b"/4Q28E"));
    }

    #[test]
    fn test_encode_unknown_action() {
        let config = default_config();
        let cmd = make_cmd("fly", serde_json::json!({}));
        assert!(encode(&config, &cmd).is_err());
    }

    #[test]
    fn test_decode_tip_present() {
        let props = decode(&default_config(), F_TIP_PRESENT).unwrap();
        assert_eq!(props["tip_present"], true);
    }

    #[test]
    fn test_decode_tip_absent() {
        let props = decode(&default_config(), F_TIP_ABSENT).unwrap();
        assert_eq!(props["tip_present"], false);
    }

    #[test]
    fn test_decode_position_increments() {
        let props = decode(&default_config(), F_POS_1569).unwrap();
        assert_eq!(props["position_increments"], 1569);
        // `Q18` data frames are not status frames — they must not invent a status.
        assert!(
            !props.contains_key("status"),
            "got {:?}",
            props.get("status")
        );
    }

    #[test]
    fn test_decode_firmware_binary_payload() {
        let props = decode(&default_config(), F_FIRMWARE).unwrap();
        assert_eq!(props["firmware"], "0649");
    }

    #[test]
    fn test_decode_status_codes() {
        for (frame, want) in [
            (F_STATUS_NO_ERROR, "no_error"),
            (F_STATUS_STARTED, "command_started"),
            (F_STATUS_INVALID, "invalid_command"),
            (F_STATUS_NOT_INIT, "not_initialized"),
        ] {
            let props = decode(&default_config(), frame).unwrap();
            assert_eq!(props["status"], want);
        }
    }

    /// The device sends `06 0A …` (command started) and then the answer in the
    /// same serial chunk; the last frame is the one that matters.
    #[test]
    fn test_decode_concatenated_frames() {
        let mut buf = Vec::new();
        buf.extend_from_slice(F_STATUS_STARTED);
        buf.extend_from_slice(F_TIP_ABSENT);
        let props = decode(&default_config(), &buf).unwrap();
        assert_eq!(props["tip_present"], false);
        assert!(
            !props.contains_key("status"),
            "final data frame wins, not the 'started' status"
        );
    }

    #[test]
    fn test_decode_wrong_address_returns_none() {
        // Same tip frame, but addressed to 5.
        let frame = [0x2f, 0x05, 0x54, 0x30, 0, 0, 0, 0, 0, 0, 0, 0x45, 0xfd];
        assert!(decode(&default_config(), &frame).is_none());
    }

    #[test]
    fn test_decode_rejects_bad_checksum() {
        let mut frame = F_TIP_ABSENT.to_vec();
        frame[12] = 0x00; // corrupt checksum
        assert!(decode(&default_config(), &frame).is_none());
    }

    #[test]
    fn test_decode_rejects_truncated_frame() {
        // A frame without its tail 'E' gets no reply from the device; if we see
        // a short buffer we must not guess.
        assert!(decode(&default_config(), &F_TIP_ABSENT[..8]).is_none());
        assert!(decode(&default_config(), b"/40T1E\x42").is_none());
    }

    #[test]
    fn test_decode_accepts_ascii_echoed_address() {
        let frame = [0x2f, 0x34, 0x54, 0x31, 0, 0, 0, 0, 0, 0, 0, 0x45, 0x2d];
        let props = decode(&default_config(), &frame).unwrap();
        assert_eq!(props["tip_present"], true);
    }
}
