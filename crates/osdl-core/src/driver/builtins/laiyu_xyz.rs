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

/// Register map, transcribed from 《步进电机B系列产品手册》(深圳市俏优灵科技) and
/// then **corrected against real hardware** (2026-12-08, see
/// `docs/notes/2026-12-08-laiyu-sopa-ground-truth.md`).
///
/// **位置模式地址区** (the block we drive):
///   0x0010 目标步数 高位
///   0x0011 目标步数 低位
///   0x0012 保留 —— 写入无效，必须占位写 0（跳位会让后面整体错一格）
///   0x0013 速度           单位 rpm（实测 1:1 生效）
///   0x0014 加速与减速度    单位 rpm/s
///   0x0015 精度           单位 步（实际步数与目标步数相差 ≤ 精度才报到位）
///   0x0016 到位状态       手册**没有这一行**，实机存在（见 `REG_IN_POSITION`）
///
/// 速度模式地址区是 `0x0060..0x0062`（手册 §5.3，`60H..62H`）；本 codec 只用位置模式。
///
/// 0x0000 状态: 0 待机/到位, 1 运行, 2 碰撞停, 3 正光电停, 4 反光电停。
/// 0x0004 急停（写入即停，实测有效）。
/// 0x0006 使能, 0x000F 归零指令（写入值 = 归零速度）, 0x000E 单圈绝对值归零。
///
/// 设备参数区（地址就是 16 位的 `0x00E0..`，**不是** `0xE000..`）：
///   0x00E0 设备地址, 0x00E3 每圈脉冲数, 0x00E4 限位开关使能,
///   0x00E7 默认速度 / 0x00E8 默认加速度 / 0x00E9 默认精度（上电时拷给 0x0013..0x0015）。
/// 实测三轴默认值与手册初始值表有 6 处不符，且 **Y 轴的型号寄存器是 `ZETA`**、
/// 固件版本 2（X/Z 是 `YL42B`、版本 1）——这份手册并不覆盖 Y 轴。
const REG_STATUS: u16 = 0x0000;
/// 急停。手册：「写入即急停」，§7 的停止报文是 `FC10 0x0004 ×1 reg = 0x0000`。
/// 写 0x0004 = 0 这一形式已在实机验证（运动中立刻停在半途）。
const REG_STOP: u16 = 0x0004;
/// 使能位。手册：「0 为失能，1 为使能，默认为 1」。
///
/// ⚠️ 实机三轴**读回恒为 0**（2026-12-08 复测），即使它们能正常运动 ——
/// **写有效、读不可信**。不要用 `read_reg(0x0006)` 判断驱动器是否已使能。
const REG_ENABLE: u16 = 0x0006;
const REG_TARGET_HIGH: u16 = 0x0010;
const REG_SPEED: u16 = 0x0013;
const REG_ACCEL: u16 = 0x0014;
const REG_PRECISION: u16 = 0x0015;
/// 到位标志。手册寄存器表里**没有**这一行（§5.2 到 `15H` 结束），但实机存在。
///
/// 实测（2026-12-08）：轴停在目标位置时读 `1`，离开目标（Y 轴 pos≠target）时读 `0`；
/// 寄存器可写（写 0/1 会读回写进去的值）；**写它不会触发运动**，
/// 也不会打断进行中的运动。运动由「写 0x0010..0x0015 目标块」本身触发。
///
/// 所以它是「到位标志」而非启动触发：`start_motion` 保留只是为了兼容老调用方，
/// 光写目标块就能动（X/Y 两轴都验证过）。判断到位仍建议用 `REG_STATUS == 0`
/// 配合 precision，因为 0x0016 的写入语义（会不会被上次写入值污染）没有文档保证。
const REG_IN_POSITION: u16 = 0x0016;

const REG_ZERO_CMD: u16 = 0x000F;

/// Motor status codes.
const STATUS_STANDBY: u16 = 0x0000;
const STATUS_RUNNING: u16 = 0x0001;
const STATUS_COLLISION: u16 = 0x0002;
const STATUS_FORWARD_LIMIT: u16 = 0x0003;
const STATUS_REVERSE_LIMIT: u16 = 0x0004;

/// 软件限位（软限位）参数。
///
/// 给"撞到限位就整体罢工、必须人工推离才恢复"的轴用（Y = `ZETAVQ` v2，见
/// `docs/notes/2026-12-09-laiyu-limit-switch-bench.md` §3.2）。这类轴**一次都不能撞**，
/// 所以靠软件窗口把它挡在开关之前。
///
/// **为什么窗口每轮上电都要重建**：绝对坐标会整圈漂移（实测 X 一次上电从 `16883` 变 `496`，
/// 差 `16387 ≈ 16384` 步 = 一圈 = 80 mm），而 Y 的行程 24.5 cm ≈ 3 圈，写死的绝对窗口
/// 过一轮上电就错位。重建靠**归零**（`0Fh` 走到开关并清零），归零到位后窗口自动建立；
/// `set_soft_origin` 只是没有归零条件时的兜底。
#[derive(Debug, Clone, Copy)]
pub struct SoftLimit {
    /// 行程跨度（步）。由实测 cm × steps_per_mm 得来。
    pub stroke_steps: i32,
    /// 两端各内缩的安全余量（步），避免压住光电开关。
    pub margin_steps: i32,
    /// 行程相对参考点的方向。
    ///
    /// **实测（2026-12-09）：归零总是朝正向开关走、并在该点清零**，所以归零点在行程
    /// 的**正端**，可走的方向是负向 —— 因此这里的常用值是 `-1`（窗口 = `[-stroke, 0]`）。
    /// `+1` 只在"参考点位于低端"的场合（如人工标定到低端挡块）才用。
    pub direction: i8,
}

/// Device-specific configuration stored alongside the registry entry.
#[derive(Debug, Clone)]
pub struct LaiyuXyzConfig {
    pub slave_id: u8,
    pub axis: String,
    pub steps_per_rev: u32,
    pub lead_mm: f64,
    /// `Some(..)` 时启用软限位，且**标定前拒绝任何运动**（fail-closed）。
    pub soft_limit: Option<SoftLimit>,
    /// 归零后的**停靠位偏移**（步，相对归零点 0）。
    ///
    /// 用途：Z 轴归零点在**底部**，归零后贴在底部开关上既危险又不好用（移液枪要往下走，
    /// 但停在那儿会压着开关）。把停靠位抬到离底 5 cm，行程本身**不加任何软限位**。
    ///
    /// 注意：`Driver::encode` 一次只能发一帧，归零与"退到停靠位"是两步，
    /// 所以这里只把目标值上报（`home_offset_steps`），由调用方在归零完成后发
    /// `move_to_position` 过去。0 表示不动（停在开关上）。
    pub home_offset_steps: i32,
    /// 归零速度（rpm）。手册 `0FH`：定点模式下写入的值就是归零速度。
    /// 注意 Z 的 3276.8 步/mm 让同样行程耗时远大于 X/Y，别设太低。
    pub home_speed: u16,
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
            soft_limit: None,
            home_offset_steps: 0,
            home_speed: 30,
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

        // 兼容动作：手册里没有独立的「启动」步骤，写 0x0010..0x0015 目标块本身就会
        // 让轴走起来（2026-12-08 在 X、Y 上验证）。这里保留 `start_motion`，
        // 只是为了让已有调用方（orchestrator、scripts/xyz_ui.py）继续可用。
        "start_motion" => Ok(modbus_rtu::build_write_single(
            config.slave_id,
            REG_IN_POSITION,
            1,
        )),

        // 急停：手册 §5.1 的 0x0004「写入即急停」，§7 的停止报文是
        // `FC10 0x0004 ×1 = 0x0000`。这个形式已在实机上验证（运动中立刻停在半途），
        // 所以这里照手册用 FC10 写单个寄存器，而不是 FC06。
        "stop" => Ok(modbus_rtu::build_write_multiple(
            config.slave_id,
            REG_STOP,
            &[0u16],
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

        // 归零：手册 §5.1 `0FH 归零指令`，定点模式下写入的值就是**归零速度**。
        // 实机（2026-12-09）：写入 10 后 X 朝正向开关走、到位后把该点设为 0；
        // 从 −20005 归零 8.0 s 回到 0，重复性 0 步；Y 归零 0.7 s 到 39 步
        // 且**不会触发 ZETAVQ 的"限位罢工"**（归零是开关的设计用途）。
        "home" => {
            let speed = cmd
                .params
                .get("speed")
                .and_then(|v| v.as_u64())
                .unwrap_or(config.home_speed as u64) as u16;
            Ok(modbus_rtu::build_write_single(
                config.slave_id,
                REG_ZERO_CMD,
                speed,
            ))
        }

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
use std::sync::Mutex;

/// 连续多少拍"位置上不动、且目标仍未达成"才认定为端点。
const STALL_CONFIRM_READS: u8 = 2;

/// 端点判定留的余量（步）。实机闭环稳态误差约 20 步，取 100 步足够宽容。
const ENDPOINT_EPS: i32 = 100;

/// 归零完成后位置应落在 0 附近；实机 X 精确到 0，Y 差 39 步，取 100 步判定容差。
const HOME_TOLERANCE: i32 = 100;

/// 学到端点后，允许走的范围要比端点**内缩**这么多毫米。
///
/// 为什么内缩而不是贴着端点：Y 轴（ZETA 固件）一撞到限位输入就**整体罢工**
/// ——两个方向都拒绝、不出力、断电也不恢复（上电时开关仍被压着），必须**人工把它推离**
/// 开关才活过来（2026-12-09 实测确认）。所以再撞一次就要人工介入一次，
/// 软件必须让轴停在开关触发点之前。
const TRAVEL_MARGIN_MM: f64 = 2.0;

/// 单轴行程端点状态。
///
/// **为什么在运行时学、不把标定窗口写死进 yaml**：绝对坐标**会整圈漂移**。
///
/// 2026-12-09 做了一次干净对照（断电重连、**未手推任何轴**）：X 从 `16883` 变成 `496`，
/// 差值 `16387 ≈ 16384` —— **整整一个编码器圈**；Y/Z 那次恰好没跨圈边界所以没变。
/// 这与手册 §5.1 吻合：`0x01/0x02` 初值 =「上电时编码器的角度」、编码器是**单圈绝对值**，
/// 也就是上电只保证**圈内角度**可信，圈数会丢。
///
/// 更早一次断电前后端点读数吻合（`31182`/`31186`）只是那次恰好没跨圈，不能当成性质。
///
/// 所以：**跨度（steps）可信，绝对零点不可信**。标定窗口按 cm 换算成绝对步数写进 yaml
/// 必然是错的（差 N×16384）；端点只能运行时学，且只在本轮上电内有效。
///
/// 判定依据只用真机实测过的行为（2026-12-09，见
/// `docs/notes/2026-12-09-laiyu-limit-switch-bench.md`）：
///   * 端点处**不会**出现 status 3/4（六个方向里只有 X 正向报 3）；
///   * 端点处驱动器返回"写目标成功但位移为 0"，且反方向照常可动；
///   * 端点位置的重复性很好（X 反向重复到 ±3 步）。
#[derive(Debug, Default, Clone)]
struct TravelState {
    /// 最近一次被接受的目标位置，以及它带的到位精度。
    pending: Option<(i32, i32)>,
    /// 上一次读到的实际位置。
    last_pos: Option<i32>,
    /// pending 期间是否真的动过（防止"写帧被丢"被误判成端点）。
    saw_motion: bool,
    /// 连续"没动且未到目标"的读数次数。
    stall_reads: u8,
    /// **当前生效**的端点：(位置, 方向)。方向 +1 = 不能再往正走，-1 = 不能再往负走。
    ///
    /// 离开端点后清除，属于"自愈"设计：万一某次是误判（比如移动被急停打断），
    /// 只要轴成功走开就自动解除，不会把某个方向永久封死；真端点下次再撞会重新学到（2 拍）。
    endpoint: Option<(i32, i8)>,
    /// 本轮上电内见过的正/负端点位置，仅用于算行程跨度。
    pos_end_seen: Option<i32>,
    neg_end_seen: Option<i32>,
    /// 观察到的行程跨度（正端 - 负端）。
    stroke: Option<i32>,
    /// 软限位窗口 `(lo, hi)`，由 `set_soft_origin` 或归零后自动建立。
    soft_window: Option<(i32, i32)>,
    /// 已下发归零指令、正在等它到位。
    awaiting_home: bool,
    /// 本轮上电是否已完成归零（原点已在限位器上）。
    homed: bool,
}

/// Laiyu XYZ stepper motor driver instance (pre-configured).
pub struct LaiyuXyzDriver {
    config: LaiyuXyzConfig,
    travel: Mutex<TravelState>,
}

impl LaiyuXyzDriver {
    /// 端点外侧还要内缩的安全余量（步）。
    fn margin_steps(&self) -> i32 {
        let by_mm = (TRAVEL_MARGIN_MM * self.config.steps_per_mm()) as i32;
        by_mm.max(ENDPOINT_EPS * 2)
    }

    /// 目标是否撞上已学到的端点。撞上就拒绝，**只禁该方向**，反方向放行。
    ///
    /// 判定用「端点内缩 margin」后的界线，不是端点本身：贴着端点等于下次还会压住开关。
    fn check_travel(&self, target: i32) -> Result<(), String> {
        let st = self.travel.lock().map_err(|e| e.to_string())?;
        if let Some((pos, dir)) = st.endpoint {
            let margin = self.margin_steps();
            let (limit, into_limit) = if dir > 0 {
                (pos - margin, target > pos - margin)
            } else {
                (pos + margin, target < pos + margin)
            };
            if into_limit {
                let way = if dir > 0 { "正向" } else { "反向" };
                return Err(format!(
                    "{} 轴已到{}行程端点（{} 步），保留 {} 步安全余量后界线为 {} 步，拒绝目标 {}：该方向不再放行，反向移动不受限",
                    self.config.axis, way, pos, margin, limit, target
                ));
            }
        }
        Ok(())
    }

    /// 用一次状态读数更新端点模型，并把结果写进 props。
    fn observe(&self, pos: i32, idle: bool, props: &mut HashMap<String, serde_json::Value>) {
        let Ok(mut st) = self.travel.lock() else {
            return;
        };

        let prev = st.last_pos;
        st.last_pos = Some(pos);

        if let Some((target, prec)) = st.pending {
            let tolerance = prec.abs().max(ENDPOINT_EPS);
            if (pos - target).abs() <= tolerance {
                // 到目标了，清 pending
                st.pending = None;
                st.saw_motion = false;
                st.stall_reads = 0;
            } else if prev.is_some() && prev != Some(pos) {
                // 还在动
                st.saw_motion = true;
                st.stall_reads = 0;
            } else if st.saw_motion {
                // 动过、现在不动、又没到目标 -> 端点嫌疑
                st.stall_reads = st.stall_reads.saturating_add(1);
                if st.stall_reads >= STALL_CONFIRM_READS {
                    let dir: i8 = if target > pos { 1 } else { -1 };
                    st.endpoint = Some((pos, dir));
                    if dir > 0 {
                        st.pos_end_seen = Some(pos);
                    } else {
                        st.neg_end_seen = Some(pos);
                    }
                    if let (Some(p), Some(n)) = (st.pos_end_seen, st.neg_end_seen) {
                        if p > n {
                            st.stroke = Some(p - n);
                        }
                    }
                    st.pending = None;
                    st.saw_motion = false;
                    st.stall_reads = 0;
                }
            }
        }

        // 归零完成判定：位置落到 0 附近且已停稳 -> 原点已在限位器上。
        if st.awaiting_home && idle && pos.abs() <= HOME_TOLERANCE {
            st.awaiting_home = false;
            st.homed = true;
            // 归零点就是窗口的一端：据此直接建窗口，省掉一次人工标定。
            if let Some(cfg) = self.config.soft_limit {
                // 归零点就是"靠开关那一端"
                if let Ok(w) = Self::window_from_origin(&cfg, 0, "start") {
                    st.soft_window = Some(w);
                }
            }
        }

        // 离开端点足够远（余量 + 判定精度）才解除该方向的禁令
        if let Some((epos, edir)) = st.endpoint {
            let back = self.margin_steps() + ENDPOINT_EPS;
            let clear = if edir > 0 {
                pos < epos - back
            } else {
                pos > epos + back
            };
            if clear {
                st.endpoint = None;
            }
        }

        if let Some((epos, edir)) = st.endpoint {
            props.insert(
                "travel_limit".into(),
                serde_json::json!(if edir > 0 { "positive" } else { "negative" }),
            );
            props.insert("travel_limit_steps".into(), serde_json::json!(epos));
        }
        if let Some(sv) = st.stroke {
            props.insert("travel_stroke_steps".into(), serde_json::json!(sv));
        }
        if st.homed {
            props.insert("homed".into(), serde_json::json!(true));
        }
        if self.config.home_offset_steps != 0 {
            // 归零后应退到的停靠位（绝对步数）。归零动作本身只发一帧，退开由调用方执行。
            props.insert(
                "home_offset_steps".into(),
                serde_json::json!(self.config.home_offset_steps),
            );
        }
        if let Some((lo, hi)) = st.soft_window {
            props.insert("soft_limit_min_steps".into(), serde_json::json!(lo));
            props.insert("soft_limit_max_steps".into(), serde_json::json!(hi));
        }
    }

    /// 由「参考点位置 + 软限位参数」算出窗口 `(lo, hi)`。
    ///
    /// `parked_at`：`start` = 参考点就是**靠开关那一端**；`end` = 参考点在远端。
    fn window_from_origin(
        cfg: &SoftLimit,
        pos: i32,
        parked_at: &str,
    ) -> Result<(i32, i32), String> {
        let span = cfg.stroke_steps.abs();
        let margin = cfg.margin_steps.abs();
        let dir: i32 = if cfg.direction < 0 { -1 } else { 1 };
        let near = margin; // 离参考点最近允许的距离
        let far = span - margin; // 离参考点最远允许的距离
        if far <= near {
            return Err(format!(
                "软限位窗口为空：stroke={} margin={} —— 检查 yaml 取值",
                span, margin
            ));
        }
        let (a, b) = match parked_at {
            "start" => (pos + dir * near, pos + dir * far),
            "end" => (pos - dir * near, pos - dir * far),
            other => return Err(format!("parked_at 只接受 start / end，收到 {other}")),
        };
        Ok(if a < b { (a, b) } else { (b, a) })
    }

    /// 记住本轮上电的软限位窗口。参考点 = 标定时轴所在位置。
    fn set_soft_origin(&self, parked_at: &str) -> Result<(), String> {
        let cfg = self.config.soft_limit.ok_or_else(|| {
            format!(
                "{} 轴未配置软限位（yaml 的 soft_limit 段）",
                self.config.axis
            )
        })?;
        let mut st = self.travel.lock().map_err(|e| e.to_string())?;
        let pos = st
            .last_pos
            .ok_or_else(|| "还没有读到过位置：请先发一次 get_status，再标定软限位".to_string())?;
        st.soft_window = Some(Self::window_from_origin(&cfg, pos, parked_at)?);
        Ok(())
    }

    /// 目标是否落在软限位窗口内。**未标定时一律拒绝**（fail-closed）。
    fn check_soft(&self, target: i32) -> Result<(), String> {
        if self.config.soft_limit.is_none() {
            return Ok(());
        }
        let st = self.travel.lock().map_err(|e| e.to_string())?;
        match st.soft_window {
            None => Err(format!(
                "{} 轴启用了软限位但**尚未标定**：上电后请先把滑车停到参考位，\
                 再发 set_soft_origin（parked_at=start|end）标定。\
                 该轴撞到限位会整体罢工且需人工推离，所以未标定前拒绝运动。",
                self.config.axis
            )),
            Some((lo, hi)) => {
                if target < lo || target > hi {
                    Err(format!(
                        "{} 轴软限位 [{} .. {}] 步，拒绝目标 {} 步",
                        self.config.axis, lo, hi, target
                    ))
                } else {
                    Ok(())
                }
            }
        }
    }

    /// 记录刚下发的目标（供端点判定用）。
    fn remember_target(&self, target: i32, precision: i32) {
        if let Ok(mut st) = self.travel.lock() {
            st.pending = Some((target, precision));
            st.saw_motion = false;
            st.stall_reads = 0;
        }
    }
}

impl Driver for LaiyuXyzDriver {
    fn name(&self) -> &str {
        "laiyu_xyz"
    }

    fn encode(&self, cmd: &DeviceCommand) -> Result<Vec<u8>, String> {
        // 标定软限位参考点：把当前（刚读到的）位置当作窗口的一端。
        // 下发的是先发一帧状态读取，调用方据此确认位置。
        if cmd.action == "set_soft_origin" {
            let parked_at = cmd
                .params
                .get("parked_at")
                .and_then(|v| v.as_str())
                .unwrap_or("start")
                .to_string();
            self.set_soft_origin(&parked_at)?;
            return Ok(modbus_rtu::build_read_registers(
                self.config.slave_id,
                REG_STATUS,
                6,
            ));
        }
        if cmd.action == "home" {
            let bytes = encode(&self.config, cmd)?;
            if let Ok(mut st) = self.travel.lock() {
                st.awaiting_home = true;
                st.endpoint = None;
            }
            return Ok(bytes);
        }
        if cmd.action == "move_to_position" {
            let target = cmd
                .params
                .get("position")
                .and_then(|v| v.as_i64())
                .ok_or("move_to_position requires 'position' (int, steps)")?
                as i32;
            self.check_travel(target)?;
            self.check_soft(target)?;
            let precision = cmd
                .params
                .get("precision")
                .and_then(|v| v.as_u64())
                .unwrap_or(50) as i32;
            let bytes = encode(&self.config, cmd)?;
            self.remember_target(target, precision);
            return Ok(bytes);
        }
        encode(&self.config, cmd)
    }

    fn decode(&self, bytes: &[u8]) -> Option<HashMap<String, serde_json::Value>> {
        let mut props = decode(&self.config, bytes)?;
        if let Some(pos) = props.get("position_steps").and_then(|v| v.as_i64()) {
            let idle = props.get("status").and_then(|v| v.as_str()) == Some("standby");
            self.observe(pos as i32, idle, &mut props);
        }
        Some(props)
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
    if let Some(sl) = yaml.get("soft_limit") {
        let stroke = sl.get("stroke_steps").and_then(|v| v.as_i64());
        let margin = sl.get("margin_steps").and_then(|v| v.as_i64());
        if let (Some(stroke), Some(margin)) = (stroke, margin) {
            cfg.soft_limit = Some(SoftLimit {
                stroke_steps: stroke as i32,
                margin_steps: margin as i32,
                direction: sl.get("direction").and_then(|v| v.as_i64()).unwrap_or(-1) as i8,
            });
        } else {
            return Err("soft_limit 需要同时给出 stroke_steps 和 margin_steps".into());
        }
    }
    Ok(Box::new(LaiyuXyzDriver {
        config: cfg,
        travel: Mutex::new(TravelState::default()),
    }))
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
            soft_limit: None,
            home_offset_steps: 0,
            home_speed: 30,
        }
    }

    fn z_config() -> LaiyuXyzConfig {
        LaiyuXyzConfig {
            slave_id: 3,
            axis: "Z".into(),
            steps_per_rev: 16384,
            lead_mm: 5.0,
            soft_limit: None,
            home_offset_steps: 0,
            home_speed: 30,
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
        assert_eq!(bytes[3], 0x16); // REG_IN_POSITION（兼容动作，非必需）
    }

    /// 急停帧必须与手册 §7 的停止报文逐字节一致：
    /// `01 10 00 04 00 01 02 00 00 A7 D4`。
    /// 2026-12-08 在 X 轴上实测有效（运动中写这一帧后立刻停在半途）。
    #[test]
    fn test_encode_stop_matches_manual_frame() {
        let config = x_config();
        let cmd = make_cmd("stop", serde_json::json!({}));
        let bytes = encode(&config, &cmd).unwrap();
        assert_eq!(
            bytes,
            vec![0x01, 0x10, 0x00, 0x04, 0x00, 0x01, 0x02, 0x00, 0x00, 0xA7, 0xD4],
            "急停帧应与手册 §7 的停止报文一致"
        );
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

    // ---- 行程端点判定（2026-12-09 实机行为）----

    fn x_driver() -> LaiyuXyzDriver {
        LaiyuXyzDriver {
            config: x_config(),
            travel: Mutex::new(TravelState::default()),
        }
    }

    /// 构造 0x03 状态应答帧（6 个寄存器）。
    fn status_frame(slave: u8, status: u16, pos: i32) -> Vec<u8> {
        let p = pos as u32;
        let hi = (p >> 16) as u16;
        let lo = (p & 0xFFFF) as u16;
        let mut f = vec![
            slave,
            0x03,
            12,
            (status >> 8) as u8,
            status as u8,
            (hi >> 8) as u8,
            hi as u8,
            (lo >> 8) as u8,
            lo as u8,
            0,
            0, // speed
            0,
            0, // estop
            0,
            0, // current
        ];
        let crc = modbus_rtu::crc16(&f);
        f.extend_from_slice(&crc);
        f
    }

    fn move_cmd(position: i64) -> DeviceCommand {
        make_cmd(
            "move_to_position",
            serde_json::json!({"position": position, "speed": 10, "acceleration": 500, "precision": 50}),
        )
    }

    /// 实机行为：端点处不报 status 3/4，而是"写目标成功、轴动过、然后停住且没到目标"。
    /// 学到的端点必须只禁该方向：撞着端点时再往同向发目标要被拒，反向要放行。
    #[test]
    fn test_learns_endpoint_and_bans_only_that_direction() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(5000)).is_ok());

        // 依次读位置：1000(首拍) -> 2000(动) -> 3000(动) -> 3000 -> 3000(停住)
        let mut props = None;
        for pos in [1000, 2000, 3000, 3000, 3000] {
            props = d.decode(&status_frame(1, 0, pos));
        }
        let props = props.expect("status frame should decode");
        assert_eq!(props["travel_limit"], "positive", "应学到正向端点");
        assert_eq!(props["travel_limit_steps"], 3000);

        // 同向再发目标 -> 拒绝
        let err = d.encode(&move_cmd(6000)).unwrap_err();
        assert!(err.contains("行程端点"), "错误信息应说明端点: {}", err);

        // 反向 -> 放行
        assert!(d.encode(&move_cmd(2000)).is_ok(), "反向移动不应被禁");
    }

    /// 学到端点后要留安全余量：贴着端点的目标也要拒绝（Y 轴撞一次就要人工推一次）。
    #[test]
    fn test_targets_inside_margin_are_refused() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(5000)).is_ok());
        for pos in [1000, 2000, 3000, 3000, 3000] {
            d.decode(&status_frame(1, 0, pos));
        }
        // X 的 2 mm 余量 = 2.0 * 204.8 ≈ 409 步 -> 界线 3000-409 = 2591
        let margin = (TRAVEL_MARGIN_MM * 204.8) as i32;
        let boundary = 3000 - margin;
        assert!(d.encode(&move_cmd(2800)).is_err(), "余量内({})应拒绝", 2800);
        assert!(
            d.encode(&move_cmd((boundary - 100) as i64)).is_ok(),
            "界线内({})应放行",
            boundary - 100
        );
    }

    /// 丢帧保护：目标写下去了但**根本没动过**，不能当成端点。
    #[test]
    fn test_no_endpoint_when_axis_never_moved() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(5000)).is_ok());
        let mut props = None;
        for _ in 0..4 {
            props = d.decode(&status_frame(1, 0, 1000));
        }
        let props = props.unwrap();
        assert!(
            props.get("travel_limit").is_none(),
            "没动过就不该判端点: {:?}",
            props.get("travel_limit")
        );
        assert!(d.encode(&move_cmd(6000)).is_ok(), "未学到端点时不应拦截");
    }

    /// 离开端点足够远后，该方向恢复放行。
    #[test]
    fn test_endpoint_cleared_after_moving_away() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(5000)).is_ok());
        for pos in [1000, 2000, 3000, 3000, 3000] {
            d.decode(&status_frame(1, 0, pos));
        }
        assert!(d.encode(&move_cmd(6000)).is_err(), "端点处同向应被拒");

        // 反向退开 (3000 - 100 以上)
        d.decode(&status_frame(1, 0, 1000));
        assert!(d.encode(&move_cmd(6000)).is_ok(), "离开端点后应恢复放行");
    }

    /// 两端都撞过之后应该能报出行程跨度（正端 - 负端）。
    #[test]
    fn test_stroke_learned_after_both_ends() {
        let d = x_driver();
        // 正向端点 5000：目标越过端点(8000)，实际停在 5000
        assert!(d.encode(&move_cmd(8000)).is_ok());
        for pos in [1000, 2000, 3000, 4000, 5000, 5000, 5000] {
            d.decode(&status_frame(1, 0, pos));
        }
        // 反向端点 -2000：目标越过端点(-4000)，实际停在 -2000
        assert!(d.encode(&move_cmd(-4000)).is_ok());
        let mut props = None;
        for pos in [3000, 1000, 0, -1000, -2000, -2000, -2000] {
            props = d.decode(&status_frame(1, 0, pos));
        }
        let props = props.unwrap();
        assert_eq!(props["travel_limit"], "negative");
        assert_eq!(
            props["travel_stroke_steps"], 7000,
            "行程跨度应为 5000 - (-2000) = 7000 步"
        );
    }

    /// 到达目标（在精度窗口内）不能算端点。
    #[test]
    fn test_reaching_target_is_not_an_endpoint() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(5000)).is_ok());
        let mut props = None;
        for pos in [1000, 3000, 5000, 5000, 5000] {
            props = d.decode(&status_frame(1, 0, pos));
        }
        assert!(props.unwrap().get("travel_limit").is_none());
        assert!(d.encode(&move_cmd(6000)).is_ok());
    }

    // ---- 软限位（Y 轴专用：撞限位会整体罢工，必须挡在开关之前）----

    /// 带软限位的 Y 轴驱动（行程 48655 步，余量 409 步）。
    /// 方向 `-1`：归零把原点放在**正向**开关上，所以行程朝**负向**展开。
    fn y_driver_with_soft() -> LaiyuXyzDriver {
        LaiyuXyzDriver {
            config: LaiyuXyzConfig {
                slave_id: 2,
                axis: "Y".into(),
                steps_per_rev: 16384,
                lead_mm: 80.0,
                soft_limit: Some(SoftLimit {
                    stroke_steps: 48655,
                    margin_steps: 409,
                    direction: -1,
                }),
                home_offset_steps: 0,
                home_speed: 30,
            },
            travel: Mutex::new(TravelState::default()),
        }
    }

    fn set_origin_cmd(parked_at: &str) -> DeviceCommand {
        make_cmd(
            "set_soft_origin",
            serde_json::json!({ "parked_at": parked_at }),
        )
    }

    /// 未标定前必须拒绝运动（fail-closed），不能默默放行。
    #[test]
    fn test_soft_limit_fails_closed_before_calibration() {
        let d = y_driver_with_soft();
        let err = d.encode(&move_cmd(1000)).unwrap_err();
        assert!(err.contains("尚未标定"), "应提示未标定: {}", err);
    }

    /// 标定后窗口 = [参考点+余量, 参考点+行程-余量]，越界拒绝、界内放行。
    #[test]
    fn test_soft_limit_window_after_calibration() {
        let d = y_driver_with_soft();
        d.decode(&status_frame(2, 0, 0)); // 先读一次位置当参考
        assert!(d.encode(&set_origin_cmd("start")).is_ok());

        assert!(d.encode(&move_cmd(-409)).is_ok(), "窗口上端应放行");
        assert!(d.encode(&move_cmd(-408)).is_err(), "超过上端(贴开关)应拒绝");
        assert!(d.encode(&move_cmd(-48246)).is_ok(), "窗口下端应放行");
        assert!(d.encode(&move_cmd(-48247)).is_err(), "低于下端应拒绝");
    }

    /// 参考点在"另一端"（parked_at=end）时窗口朝正方向展开。
    #[test]
    fn test_soft_limit_origin_at_end_expands_positive() {
        let d = y_driver_with_soft();
        d.decode(&status_frame(2, 0, -60000));
        assert!(d.encode(&set_origin_cmd("end")).is_ok());
        // direction=-1: 窗口 = [-60000, -60000+48655] 再各内缩 409
        //             = [-59591, -11754]
        assert!(d.encode(&move_cmd(-59590)).is_ok());
        assert!(d.encode(&move_cmd(-59592)).is_err());
        assert!(d.encode(&move_cmd(-11755)).is_ok());
        assert!(d.encode(&move_cmd(-11753)).is_err());
    }

    /// 标定后状态里应能看到窗口，便于上位机核对。
    #[test]
    fn test_soft_limit_window_reported_in_status() {
        let d = y_driver_with_soft();
        d.decode(&status_frame(2, 0, 0));
        d.encode(&set_origin_cmd("start")).unwrap();
        let props = d.decode(&status_frame(2, 0, 0)).unwrap();
        assert_eq!(props["soft_limit_min_steps"], -48246);
        assert_eq!(props["soft_limit_max_steps"], -409);
    }

    /// 没配置软限位的轴（X/Z）行为不变，不会因为未标定被拦。
    #[test]
    fn test_axis_without_soft_limit_is_unaffected() {
        let d = x_driver();
        assert!(d.encode(&move_cmd(1000)).is_ok());
    }

    // ---- 归零（原点定在限位器上，取代人工标定）----

    fn home_cmd(params: serde_json::Value) -> DeviceCommand {
        make_cmd("home", params)
    }

    /// 归零指令写的是归零速度：默认取配置，可用参数覆盖。
    #[test]
    fn test_home_encodes_homing_speed() {
        let d = x_driver();
        let bytes = d.encode(&home_cmd(serde_json::json!({}))).unwrap();
        assert_eq!(
            bytes,
            modbus_rtu::build_write_single(1, 0x000F, 30),
            "默认应写配置的 home_speed=30"
        );
        let bytes = d
            .encode(&home_cmd(serde_json::json!({"speed": 50})))
            .unwrap();
        assert_eq!(bytes, modbus_rtu::build_write_single(1, 0x000F, 50));
    }

    /// 归零完成后（位置落到 0 附近且停稳）应自动建好软限位窗口，不用再人工标定。
    #[test]
    fn test_home_auto_builds_soft_window() {
        let d = y_driver_with_soft();
        assert!(d.encode(&move_cmd(1000)).is_err(), "归零前应 fail-closed");

        assert!(d.encode(&home_cmd(serde_json::json!({}))).is_ok());
        // 归零途中位置还在别处：不该建窗口
        let props = d.decode(&status_frame(2, 0, 3000)).unwrap();
        assert!(props.get("soft_limit_min_steps").is_none());
        // 到位：Y 实测落在 39 步
        let props = d.decode(&status_frame(2, 0, 39)).unwrap();
        assert_eq!(props["homed"], true);
        assert_eq!(props["soft_limit_min_steps"], -48246);
        assert_eq!(props["soft_limit_max_steps"], -409);

        assert!(d.encode(&move_cmd(-1000)).is_ok(), "归零后窗口内应放行");
        assert!(d.encode(&move_cmd(-48247)).is_err(), "越界仍应拒绝");
    }

    /// 归零后要退到的停靠位由配置给出并上报（encode 一次只能发一帧，
    /// 所以"归零 → 退开"是两步，第二步由调用方执行）。
    #[test]
    fn test_home_offset_is_reported_for_parking() {
        let mut cfg = x_config();
        cfg.home_offset_steps = -163840; // Z：离底 5 cm（负向朝上）
        let d = LaiyuXyzDriver {
            config: cfg,
            travel: Mutex::new(TravelState::default()),
        };
        let props = d.decode(&status_frame(1, 0, 0)).unwrap();
        assert_eq!(props["home_offset_steps"], -163840);

        // 没配停靠位就不上报，避免调用方误以为要动
        let plain = x_driver();
        let props = plain.decode(&status_frame(1, 0, 0)).unwrap();
        assert!(props.get("home_offset_steps").is_none());
    }

    /// 没配软限位的轴（X/Z）归零只记 homed，不产生窗口。
    #[test]
    fn test_home_marks_homed_without_soft_limit() {
        let d = x_driver();
        assert!(d.encode(&home_cmd(serde_json::json!({}))).is_ok());
        let props = d.decode(&status_frame(1, 0, 0)).unwrap();
        assert_eq!(props["homed"], true);
        assert!(props.get("soft_limit_min_steps").is_none());
        assert!(d.encode(&move_cmd(-20000)).is_ok(), "无软限位轴不受影响");
    }

    /// 守门测试：注册表 yaml 是这套行为的唯一配置来源，改坏了很难被发现
    /// （serde_yaml 对重复键静默取最后一个，动作被挤掉也不会报错——2026-12-09 踩过）。
    #[test]
    fn test_registry_yaml_keeps_laiyu_actions_and_soft_limit() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../registry/unilabos/laiyu_xyz_pipette.yaml"
        );
        let raw = std::fs::read_to_string(path).expect("registry yaml 应可读");
        let doc: serde_yaml::Value = serde_yaml::from_str(&raw).expect("registry yaml 应能解析");

        let devices = doc
            .get("devices")
            .and_then(|d| d.as_sequence())
            .expect("有 devices");
        let mut seen = 0;
        for dev in devices {
            let dtype = dev
                .get("device_type")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !dtype.contains("laiyu_xyz") {
                continue;
            }
            seen += 1;
            let axis = dtype.rsplit('.').next().unwrap_or("?");
            let actions: Vec<&str> = dev
                .get("action_value_mappings")
                .and_then(|v| v.as_sequence())
                .expect("有 action_value_mappings")
                .iter()
                .filter_map(|a| a.get("action_name").and_then(|v| v.as_str()))
                .collect();
            for need in ["get_status", "move_to_position", "home", "stop"] {
                assert!(actions.contains(&need), "{} 轴缺动作 {}", axis, need);
            }
            let status: Vec<&str> = dev
                .get("status_types")
                .and_then(|v| v.as_sequence())
                .expect("有 status_types")
                .iter()
                .map(|v| v.as_str().expect("status_types 必须是字符串"))
                .collect();
            assert!(
                status.contains(&"travel_limit"),
                "{} 轴缺 travel_limit",
                axis
            );
            assert!(dev.get("home_speed").is_some(), "{} 轴缺 home_speed", axis);

            // Y：撞限位会整体罢工，必须靠软件挡在开关之前。
            if axis == "Y" {
                let sl = dev.get("soft_limit").expect("Y 必须有 soft_limit");
                assert_eq!(
                    sl.get("direction").and_then(|v| v.as_i64()),
                    Some(-1),
                    "归零把原点放在正向开关上，行程朝负向展开"
                );
                assert!(sl.get("stroke_steps").and_then(|v| v.as_i64()).unwrap_or(0) > 0);
                assert!(sl.get("margin_steps").and_then(|v| v.as_i64()).unwrap_or(0) > 0);
                assert!(
                    actions.contains(&"set_soft_origin"),
                    "Y 需要 set_soft_origin 兜底"
                );
            }
            // Z：移液时要往下走，**不能有软限位**；只是归零后别贴在底部开关上。
            if axis == "Z" {
                assert!(
                    dev.get("soft_limit").is_none(),
                    "Z 不能配软限位（移液需要往下走）"
                );
                let off = dev
                    .get("home_offset_steps")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                assert!(off < 0, "Z 的停靠位必须抬离底部（负向=朝上），实际 {}", off);
            }
            // X：行程两端都是普通开关，不需要软限位。
            if axis == "X" {
                assert!(dev.get("soft_limit").is_none(), "X 不需要软限位");
            }
        }
        assert_eq!(seen, 3, "应恰好有 X/Y/Z 三轴");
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
