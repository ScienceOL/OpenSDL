//! Laiyu XYZ stepper motor codec (Modbus RTU, RS-485, 115200 baud).
//!
//! Three motors on slave addresses 1 (X), 2 (Y), 3 (Z).
//! Uses standard Modbus RTU: read_registers (0x03), write_single (0x06),
//! write_multiple (0x10).
//!
//! Coordinate system:
//!   STEPS_PER_REV = 16384
//!   X/Y: lead 80mm → 204.8 steps/mm
//!   Z:   lead 5mm  → 3276.8 steps/mm

use crate::driver::util::modbus_rtu;
use crate::protocol::DeviceCommand;
use std::collections::HashMap;

/// Register map, transcribed from 《步进电机B系列产品手册》(深圳市俏优灵科技).
///
/// **位置模式地址区** (the block we drive):
///   0x0010 目标步数 高位
///   0x0011 目标步数 低位
///   0x0012 保留 —— 写入无效，必须跳过
///   0x0013 速度           单位 rpm
///   0x0014 加速与减速度    单位 rpm/s
///   0x0015 精度           单位 步（实际步数与目标步数相差 ≤ 精度才报到位）
///   0x0016 到位状态
///
/// 速度模式地址区在 0x0100..0x0106，布局相同；本 codec 只用位置模式。
///
/// 0x0000 状态: 0 待机/到位, 1 运行, 2 碰撞停, 3 正光电停, 4 反光电停。
/// 0x0006 使能, 0x000F 归零指令（写入值 = 归零速度）, 0x000E 单圈绝对值归零。
///
/// 设备参数区：0xE000 设备地址, 0xE003 每圈脉冲数, 0xE004 限位开关使能,
/// 0xE007 默认速度 / 0xE008 默认加速度 / 0xE009 默认精度（上电时拷给 0x0013..0x0015）。
const REG_STATUS: u16 = 0x0000;
const REG_TARGET_HIGH: u16 = 0x0010;
const REG_SPEED: u16 = 0x0013;
const REG_ACCEL: u16 = 0x0014;
const REG_PRECISION: u16 = 0x0015;
/// 手册称「到位状态」：当 |实际步数 − 目标步数| ≤ 精度时置位。
///
/// ⚠️ 实机（2026-11-25，三个轴都验证过）**写 1 会触发运动**，空闲时读回 0。
/// 也就是说这版固件把它兼作了启动触发。写 1 启动是可用行为，不要改；
/// 但**读值不能用来判断是否到位** —— 判断到位请看 `REG_STATUS == 0`
/// 配合本驱动的 precision 设置。
const REG_START: u16 = 0x0016;

/// 使能位。手册：「0 为失能，1 为使能，默认为 1」。
///
/// ⚠️ 实机读回恒为 0，即使三个轴都能正常运动 —— **写有效、读不可信**。
/// 不要用 `read_reg(0x0006)` 的结果判断驱动器是否已使能，会误判成"失能"。
const REG_ENABLE: u16 = 0x0006;
const REG_ZERO_CMD: u16 = 0x000F;

/// Motor status codes.
const STATUS_STANDBY: u16 = 0x0000;
const STATUS_RUNNING: u16 = 0x0001;
const STATUS_COLLISION: u16 = 0x0002;
const STATUS_FORWARD_LIMIT: u16 = 0x0003;
const STATUS_REVERSE_LIMIT: u16 = 0x0004;

/// Device-specific configuration stored alongside the registry entry.
#[derive(Debug, Clone)]
pub struct LaiyuXyzConfig {
    pub slave_id: u8,
    pub axis: String,
    pub steps_per_rev: u32,
    pub lead_mm: f64,
}

impl LaiyuXyzConfig {
    pub fn steps_per_mm(&self) -> f64 {
        self.steps_per_rev as f64 / self.lead_mm
    }
}

impl Default for LaiyuXyzConfig {
    fn default() -> Self {
        Self {
            slave_id: 1,
            axis: "X".into(),
            steps_per_rev: 16384,
            lead_mm: 80.0,
        }
    }
}

/// Encode a high-level command into Modbus RTU bytes.
pub fn encode(config: &LaiyuXyzConfig, cmd: &DeviceCommand) -> Result<Vec<u8>, String> {
    match cmd.action.as_str() {
        "get_status" => {
            // Read 6 registers starting at REG_STATUS:
            // status, pos_high, pos_low, actual_speed, (emergency_stop), current
            Ok(modbus_rtu::build_read_registers(
                config.slave_id,
                REG_STATUS,
                6,
            ))
        }

        "move_to_position" => {
            // 写 0x0010..0x0015 共 6 个寄存器（0x0012 是保留位，占位写 0）
            let position = cmd
                .params
                .get("position")
                .and_then(|v| v.as_i64())
                .ok_or("move_to_position requires 'position' (int, steps)")?
                as i32;
            let speed = cmd
                .params
                .get("speed")
                .and_then(|v| v.as_u64())
                .unwrap_or(10) as u16;
            let accel = cmd
                .params
                .get("acceleration")
                .and_then(|v| v.as_u64())
                .unwrap_or(100) as u16;
            let precision = cmd
                .params
                .get("precision")
                .and_then(|v| v.as_u64())
                .unwrap_or(50) as u16;

            let pos_u32 = position as u32;
            let pos_high = (pos_u32 >> 16) as u16;
            let pos_low = (pos_u32 & 0xFFFF) as u16;

            // 0x0010..0x0015 一次写完。注意 0x0012 是手册里的「保留」寄存器，
            // 必须占位写 0 —— 跳过一个寄存器会让后面三项整体错位一格：
            // speed 落进保留位、accel 落进速度位、precision 落进加速度位，
            // 真正的精度寄存器（0x0015）则永远收不到值。
            let values = vec![
                pos_high,  // 0x0010 目标步数高位
                pos_low,   // 0x0011 目标步数低位
                0u16,      // 0x0012 保留（占位）
                speed,     // 0x0013 速度 (rpm)
                accel,     // 0x0014 加减速度 (rpm/s)
                precision, // 0x0015 精度 (步)
            ];
            debug_assert_eq!(REG_SPEED, REG_TARGET_HIGH + 3);
            debug_assert_eq!(REG_ACCEL, REG_TARGET_HIGH + 4);
            debug_assert_eq!(REG_PRECISION, REG_TARGET_HIGH + 5);
            Ok(modbus_rtu::build_write_multiple(
                config.slave_id,
                REG_TARGET_HIGH,
                &values,
            ))
        }

        "start_motion" => Ok(modbus_rtu::build_write_single(
            config.slave_id,
            REG_START,
            1,
        )),

        "enable" => {
            let on = cmd
                .params
                .get("enable")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            Ok(modbus_rtu::build_write_single(
                config.slave_id,
                REG_ENABLE,
                if on { 1 } else { 0 },
            ))
        }

        "home" => Ok(modbus_rtu::build_write_single(
            config.slave_id,
            REG_ZERO_CMD,
            1,
        )),

        other => Err(format!("unknown laiyu_xyz action: {}", other)),
    }
}

/// Decode a Modbus RTU response into status properties.
///
/// Returns `None` if the response is not addressed to this slave or
/// the frame is invalid.
pub fn decode(config: &LaiyuXyzConfig, bytes: &[u8]) -> Option<HashMap<String, serde_json::Value>> {
    let (slave, func, payload) = modbus_rtu::parse_response(bytes)?;

    // Only decode responses addressed to our slave
    if slave != config.slave_id {
        return None;
    }

    let mut props = HashMap::new();
    props.insert("axis".into(), serde_json::json!(config.axis));

    match func {
        0x03 => {
            // Read registers response
            let registers = modbus_rtu::parse_read_registers(&payload)?;
            if registers.len() >= 6 {
                let status = registers[0];
                let pos_high = registers[1];
                let pos_low = registers[2];
                let speed = registers[3] as i16; // signed
                let current = registers[5] as i16; // 有符号：负电流会读成 65535

                // Reconstruct signed 32-bit position
                let position = ((pos_high as u32) << 16 | pos_low as u32) as i32;
                let mm = position as f64 / config.steps_per_mm();

                let status_str = match status {
                    STATUS_STANDBY => "standby",
                    STATUS_RUNNING => "running",
                    STATUS_COLLISION => "collision_stop",
                    STATUS_FORWARD_LIMIT => "forward_limit",
                    STATUS_REVERSE_LIMIT => "reverse_limit",
                    _ => "unknown",
                };

                props.insert("status".into(), serde_json::json!(status_str));
                props.insert("position_steps".into(), serde_json::json!(position));
                props.insert("position_mm".into(), serde_json::json!(mm));
                props.insert("speed".into(), serde_json::json!(speed));
                props.insert("current_ma".into(), serde_json::json!(current as i32));
            }
        }
        0x06 | 0x10 => {
            // Write acknowledgment
            props.insert("status".into(), serde_json::json!("ack"));
        }
        _ => return None,
    }

    Some(props)
}

/// Convert work coordinate (mm) to machine steps, given a work origin offset.
pub fn work_mm_to_machine_steps(config: &LaiyuXyzConfig, mm: f64, origin_steps: i32) -> i32 {
    origin_steps + (mm * config.steps_per_mm()) as i32
}

/// Convert machine steps to work coordinate (mm), given a work origin offset.
pub fn machine_steps_to_work_mm(config: &LaiyuXyzConfig, steps: i32, origin_steps: i32) -> f64 {
    (steps - origin_steps) as f64 / config.steps_per_mm()
}

// --------------- Driver trait impl ---------------

use crate::driver::registry::DriverRegistry;
use crate::driver::Driver;

/// Laiyu XYZ stepper motor driver instance (pre-configured).
pub struct LaiyuXyzDriver {
    config: LaiyuXyzConfig,
}

impl Driver for LaiyuXyzDriver {
    fn name(&self) -> &str {
        "laiyu_xyz"
    }

    fn encode(&self, cmd: &DeviceCommand) -> Result<Vec<u8>, String> {
        encode(&self.config, cmd)
    }

    fn decode(&self, bytes: &[u8]) -> Option<HashMap<String, serde_json::Value>> {
        decode(&self.config, bytes)
    }
}

/// Create a LaiyuXyzDriver from YAML device config.
pub fn create_from_yaml(yaml: &serde_yaml::Value) -> Result<Box<dyn Driver>, String> {
    let mut cfg = LaiyuXyzConfig::default();
    if let Some(id) = yaml.get("slave_id").and_then(|v| v.as_u64()) {
        cfg.slave_id = id as u8;
    }
    if let Some(axis) = yaml.get("axis").and_then(|v| v.as_str()) {
        cfg.axis = axis.to_string();
    }
    if let Some(spr) = yaml.get("steps_per_rev").and_then(|v| v.as_u64()) {
        cfg.steps_per_rev = spr as u32;
    }
    if let Some(lead) = yaml.get("lead_mm").and_then(|v| v.as_f64()) {
        cfg.lead_mm = lead;
    }
    Ok(Box::new(LaiyuXyzDriver { config: cfg }))
}

/// Register this driver with the registry.
pub fn register(registry: &mut DriverRegistry) {
    registry.register("laiyu_xyz", create_from_yaml);
}

// --------------- Tests ---------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::DeviceCommand;

    fn make_cmd(action: &str, params: serde_json::Value) -> DeviceCommand {
        DeviceCommand {
            command_id: "test".into(),
            device_id: "xyz-x".into(),
            action: action.into(),
            params,
        }
    }

    fn x_config() -> LaiyuXyzConfig {
        LaiyuXyzConfig {
            slave_id: 1,
            axis: "X".into(),
            steps_per_rev: 16384,
            lead_mm: 80.0,
        }
    }

    fn z_config() -> LaiyuXyzConfig {
        LaiyuXyzConfig {
            slave_id: 3,
            axis: "Z".into(),
            steps_per_rev: 16384,
            lead_mm: 5.0,
        }
    }

    #[test]
    fn test_steps_per_mm() {
        let x = x_config();
        assert!((x.steps_per_mm() - 204.8).abs() < 0.01);
        let z = z_config();
        assert!((z.steps_per_mm() - 3276.8).abs() < 0.01);
    }

    #[test]
    fn test_encode_get_status() {
        let config = x_config();
        let cmd = make_cmd("get_status", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert_eq!(bytes[0], 1); // slave 1
        assert_eq!(bytes[1], 0x03); // read regs
        assert_eq!(bytes[4], 0x00);
        assert_eq!(bytes[5], 0x06); // 6 registers
        assert_eq!(bytes.len(), 8);
    }

    #[test]
    fn test_encode_move_to_position() {
        let config = x_config();
        let cmd = make_cmd(
            "move_to_position",
            serde_json::json!({"position": 4096, "speed": 200, "acceleration": 500}),
        );
        let bytes = encode(&config, &cmd).unwrap();
        assert_eq!(bytes[0], 1); // slave 1
        assert_eq!(bytes[1], 0x10); // write multiple
        assert_eq!(bytes[2], 0x00);
        assert_eq!(bytes[3], 0x10); // REG_TARGET_HIGH
    }

    /// 位置模式寄存器块必须连续覆盖 0x0010..0x0015，其中 0x0012 是手册里的
    /// 「保留」位。少写一个寄存器会让 speed/accel/precision 整体错位一格，
    /// 表现为「speed 参数没反应、acceleration 变成速度」——2026-11-25 实机踩过。
    #[test]
    fn test_move_to_position_writes_six_registers_including_reserved() {
        let config = x_config();
        let cmd = make_cmd(
            "move_to_position",
            serde_json::json!({
                "position": 4096, "speed": 10, "acceleration": 100, "precision": 50
            }),
        );
        let bytes = encode(&config, &cmd).unwrap();
        assert_eq!(bytes[0], 1, "slave");
        assert_eq!(bytes[1], 0x10, "FC10 write multiple");
        assert_eq!(&bytes[2..4], &[0x00, 0x10], "起始地址 0x0010");
        assert_eq!(&bytes[4..6], &[0x00, 0x06], "写 6 个寄存器");
        assert_eq!(bytes[6], 12, "字节数 12");
        let regs = &bytes[7..19];
        assert_eq!(&regs[0..2], &[0x00, 0x00], "0x0010 目标高位");
        assert_eq!(&regs[2..4], &[0x10, 0x00], "0x0011 目标低位 = 4096");
        assert_eq!(&regs[4..6], &[0x00, 0x00], "0x0012 保留，必须写 0");
        assert_eq!(&regs[6..8], &[0x00, 0x0A], "0x0013 速度 = 10 rpm");
        assert_eq!(&regs[8..10], &[0x00, 0x64], "0x0014 加减速度 = 100 rpm/s");
        assert_eq!(&regs[10..12], &[0x00, 0x32], "0x0015 精度 = 50 步");
    }

    #[test]
    fn test_encode_start_motion() {
        let config = x_config();
        let cmd = make_cmd("start_motion", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert_eq!(bytes[0], 1);
        assert_eq!(bytes[1], 0x06); // write single
        assert_eq!(bytes[2], 0x00);
        assert_eq!(bytes[3], 0x16); // REG_START
    }

    #[test]
    fn test_encode_unknown_action() {
        let config = x_config();
        let cmd = make_cmd("fly", serde_json::json!({}));
        assert!(encode(&config, &cmd).is_err());
    }

    #[test]
    fn test_decode_status_response() {
        let config = x_config();
        // Build fake response: slave=1, fn=0x03, 6 registers
        // status=0 (standby), pos_high=0, pos_low=2048, speed=100, emergency=0, current=50
        let mut frame = vec![
            0x01, 0x03, 12, // slave, func, byte_count=12
            0x00, 0x00, // status = standby
            0x00, 0x00, // pos_high
            0x08, 0x00, // pos_low = 2048
            0x00, 0x64, // speed = 100
            0x00, 0x00, // emergency_stop
            0x00, 0x32, // current = 50
        ];
        let crc = modbus_rtu::crc16(&frame);
        frame.extend_from_slice(&crc);

        let props = decode(&config, &frame).unwrap();
        assert_eq!(props["axis"], "X");
        assert_eq!(props["status"], "standby");
        assert_eq!(props["position_steps"], 2048);
        assert_eq!(props["speed"], 100);
        assert_eq!(props["current_ma"], 50);
    }

    #[test]
    fn test_decode_wrong_slave_returns_none() {
        let config = x_config(); // slave_id = 1
                                 // Response from slave 2
        let mut frame = vec![0x02, 0x03, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        let crc = modbus_rtu::crc16(&frame);
        frame.extend_from_slice(&crc);
        assert!(decode(&config, &frame).is_none());
    }

    #[test]
    fn test_decode_write_ack() {
        let config = x_config();
        // Write single response echo: slave=1, fn=0x06, addr, value
        let mut frame = vec![0x01, 0x06, 0x00, 0x16, 0x00, 0x01];
        let crc = modbus_rtu::crc16(&frame);
        frame.extend_from_slice(&crc);
        let props = decode(&config, &frame).unwrap();
        assert_eq!(props["status"], "ack");
    }

    #[test]
    fn test_coordinate_conversion() {
        let config = x_config();
        let origin = 11799;
        // 10mm from work origin
        let machine = work_mm_to_machine_steps(&config, 10.0, origin);
        assert_eq!(machine, 11799 + 2048); // 10 * 204.8 = 2048

        let mm = machine_steps_to_work_mm(&config, machine, origin);
        assert!((mm - 10.0).abs() < 0.01);
    }
}
