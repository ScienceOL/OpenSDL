# Known Issues

Things we know are wrong or incomplete and have decided not to fix yet,
with enough context that someone (us, in a few weeks) can pick them up
without re-deriving the problem.

If something is purely a bug we plan to fix shortly, file a GitHub issue
instead. This file is for "deliberate gaps with a reasoning trail."

## Drain valve: position tracking + boundary enforcement

**Symptom.** Sending `motor-5` (drain valve) a `run_position` command
with too many pulses, or with `acceleration=0` / high `speed`, can:

- spin the motor head against the valve seat,
- skip steps loudly (loud rattling, possible mechanical stress),
- leave the valve in an unknown position because the encoder advances
  even when the mechanism doesn't.

Surfaced live on **2026-05-20** when the recipe's default
`-p speed=30 -p acceleration=0` stalled motor-5 against its end stop.

**Operational workaround** (now in `docs/recipes/drain-funnel.md`):

- never `pulses > 800` for motor-5;
- always pair an open with a close so net Δ = 0 per cycle;
- use `speed=5`, `acceleration=10` (the original example values).

**What's actually missing in code.** Three pieces in
`crates/osdl-core/src/driver/builtins/emm.rs`:

1. **Live position tracking.** `get_position` does return the encoder
   value (signed, in steps), but the decoder doesn't update a tracked
   `position` property on writes. So callers can't read a live position
   from `device get` without first issuing `get_position` themselves.
   Either:
   - update the tracked `position` by accumulating the commanded delta
     when a write completes (cheap, but lies if the motor stalled), or
   - automatically issue a `get_position` after each write (truthful,
     adds bus round-trip per command).
2. **Calibrated end stops.** Even with live position, we'd need to
   know the open and closed pulse counts to enforce limits. Today
   "800 pulses ≈ 90°" is just a convention from the original example
   code; there's no calibration step that stamps the actual values for
   a specific physical valve. Bus manifest fields like `open_pulses` /
   `closed_pulses` on valve-roled motors would carry the calibration.
3. **Refusing the command.** Once 1 + 2 exist, `run_position` should
   refuse a command that would carry the encoder past the calibrated
   bounds, returning `failed_precondition` rather than letting the
   firmware skip steps.

**Why we haven't done it.** Each piece has design tradeoffs and the
operational workaround keeps the hardware safe today. Worth doing
properly before a third valve type lands or before unattended
operation; until then, the recipe's "never `pulses > 800`, always
paired Δ=0" is the contract.

## `Shutdown.graceful` not implemented

The proto field has been reserved (see
`crates/osdl-proto/proto/osdl.proto`) so we can re-add it without
breaking the wire format. Implementing it requires per-command
lifecycle tracking — see the next item.

## `SendCommand` returns `PENDING` always

The engine dispatches the encoded bytes to the transport and returns
immediately. It does **not** correlate the device's reply back to the
originating command, so the proto's `Succeeded` / `Failed` /
`Cancelled` states are unreachable.

Treat `PENDING` as "command dispatched without error" and observe
effects via `device_status` events / `device get`. Closing this gap
requires per-codec response correlation: each adapter would need to
match a reply frame to a pending command id, then emit
`OsdlEvent::CommandResult { status: Succeeded | Failed }` with the
matching id. The runze codec is the easiest place to start (replies
are addressed and ordered), the Emm V5.0 codec is harder (binary,
short replies). Until this lands:

- `SendCommand` lies about completion;
- `Shutdown.graceful` cannot be implemented (no in-flight set to drain).

## ESP-NOW raw probes only available as Rust binaries

The `chinwe_scan`, `laiyu_scan`, `espnow_probe`, `emm_motors_probe_via_espnow`,
`test_chinwe`, `test_laiyu` examples bypass the engine and write
arbitrary bytes for hardware bring-up. They're kept under
`crates/{lab-cli,osdl-core}/examples/` until an `lab probe` RPC
lands. The recipe README points there. Not urgent — these are bring-up
tools, not user-facing flows.

## LaiYu XYZ: the `speed` parameter does nothing, `acceleration` is the real velocity

**Symptom.** Sending `move_to_position` with a low `speed` (e.g. 20) still
makes the axis jump to the target at full pelt — the motion is a burst with
no perceptible ramp, while the final position is correct. Surfaced live on
**2026-11-25** on the Y axis of `bus.laiyu_xyz.station1`.

**Measured.** `laiyu_xyz.rs` writes five registers at `0x0010`
(`[target_hi, target_lo, speed, accel, precision]`). Varying the two middle
values independently on real hardware:

| payload `speed` | payload `acceleration` | measured velocity |
|---|---|---|
| 5000 | 2 | ~508 steps/s ≈ 2.5 mm/s |
| 5000 | 5 | ~1378 steps/s ≈ 6.7 mm/s |
| 2 | 5000 | saturates, arrives in <0.5 s |
| 500 | 500 (registry default) | saturates |

The **fourth** register behaves as the drive's velocity, in **rpm**
(1 rpm × 16384 / 60 = 273 steps/s; measured 272/508/1378 against predicted
273/546/1365). The **third** register — the one the driver fills from
`speed` — has no clean monotonic effect (20 rpm measured *slower* than
5 rpm), so the two appear coupled in a way we have not characterised.

**Operational workaround.** Drive velocity from the `acceleration` field:
`acceleration ≈ mm_per_s × 60 / lead_mm` (X/Y lead 80 mm → ~1.33 mm/s per
unit; Z lead 5 mm → ~0.083 mm/s per unit). `scripts/xyz_ui.py` exposes this
as 慢/中/快 presets instead of a raw number.

**Root cause (confirmed 2026-11-25 from the vendor manual).** The B-series
manual (深圳市俏优灵科技) gives the position-mode block as:

```
0x0010 目标步数高位     0x0011 目标步数低位
0x0012 保留             0x0013 速度 (rpm)
0x0014 加速与减速度      0x0015 精度 (步)
0x0016 到位状态
```

The codec wrote **five consecutive** registers from `0x0010`, so every field
after the target landed one slot early: `speed` → 保留, `acceleration` →
速度, `precision` → 加减速度, and the real precision register (`0x0015`)
never received a value. That accounts for all three symptoms: `speed` doing
nothing, `acceleration` being the velocity, and axes settling short of the
target.

**Fix applied.** `move_to_position` now writes six registers
(`0x0010..0x0015`, with `0x0012` occupied by 0); defaults dropped from
`speed=2000` / `accel=500` to `speed=10 rpm` / `accel=100 rpm/s` — in both
the codec and the registry `goal_schema`, which is what clients prefill; the
layout is pinned by `test_move_to_position_writes_six_registers_including_reserved`.

Note the unit: `speed` is **rpm**, not mm/s. `mm/s = rpm * lead / 60`, and Z's
lead is 5 mm against X/Y's 80 mm, so Z needs **16x** the rpm for the same
linear speed (10 rpm is 13.3 mm/s on X/Y but 0.83 mm/s on Z).

Still open: `start_motion` writes `0x0016`, which the manual lists as
**到位状态** (in-position status) rather than a start trigger — motion
appears to begin as soon as the target is written. Worth confirming whether
the write should be dropped entirely.

## SOPA pipette: the status byte is the *second* byte, not the first

**Symptom.** After `initialize` (`HE`) the pipette always reported
`not_initialized`, and nothing that followed worked — it looked like the
pipette refused to home.

**Root cause (confirmed 2026-11-25 by controlled experiment).** The reply
frame is

```
/ <addr_byte> <0x06> <error_code> <data…> E <crc>
```

`0x06` is a constant prefix (the manual's "status consists of two bytes");
the **error code** is the byte after it. The codec read the first data byte
and therefore always saw `0x06`, which it mapped to `not_initialized`.

Two probes on real hardware pin the position down:

| sent                  | reply bytes              | 3rd data byte |
|-----------------------|--------------------------|---------------|
| `ZZ` (invalid command)| `/ 04 06 **04** 30 …`    | `04h` = 无效的指令 ✓ |
| `HE` (initialize)     | `/ 04 06 **00** 30 …`    | `00h` = 无错误 = 初始化成功 ✓ |

**Conclusion: the pipette was never broken.** `HE` returns `00h` — it
initialises fine. Only our decoding was wrong.

**Fix applied.** A frame is treated as a status frame only when the data
region starts with the constant `0x06`; the error code is then
`data_region[1]`. ASCII-address frames (`/4…`) keep reading
`data_region[0]`, since they have no `0x06` prefix. The full 21-entry code
table from the manual is now in `sopa.rs`, and `test_decode_binary_status_code`
pins both real frames.

The `0x06` guard is essential: a binary-address **data** reply carries no
status code, but it also satisfies `frame[1] <= 0x0F`. Matching on the address
byte alone made `/ 04 T 0 …` (tip query) decode as `status = "no_error"` and
would turn any data frame whose second byte is an ASCII hex digit into a bogus
error (`'3'` → `overload`). `test_decode_binary_data_frame_yields_no_status`
pins that.

**Still open.** Every command is accompanied by an unsolicited
`/ 04 06 0A 30 …` frame; `0Ah` is the manual's "开始执行命令", but it shows
up while idle too. Worth understanding before anyone builds on `status`.
