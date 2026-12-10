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

## LaiYu XYZ: `speed` is the velocity, `0x0016` is an in-position flag, `start_motion` is redundant

**Status: resolved 2026-12-08 on real hardware.** The original write-up below
("the `speed` parameter does nothing, `acceleration` is the real velocity") was
an artifact of a register-offset bug and is kept only as history. Full
frame-level evidence: [`docs/notes/2026-12-08-laiyu-sopa-ground-truth.md`](notes/2026-12-08-laiyu-sopa-ground-truth.md).

**What was actually wrong (2026-11-25).** `move_to_position` wrote **five**
consecutive registers from `0x0010`, but the manual's position block is six:
`0x0010/0x0011` target, `0x0012` reserved, `0x0013` speed (rpm),
`0x0014` accel, `0x0015` precision. So `speed` landed in the reserved slot,
`acceleration` landed in the speed register (hence "acceleration is the
velocity"), and the real precision register never got a value.

**Fix (already in tree).** Write six registers with `0x0012` occupied by 0;
defaults are `speed=10 rpm` / `accel=100 rpm/s`. Pinned by
`test_move_to_position_writes_six_registers_including_reserved`.

**Re-measured 2026-12-08 (X axis, 4096/8192-step moves, polling `0x0003`):**

| `0x0013` written | `0x0003` actual speed | wall-clock check |
|---|---|---|
| 5 rpm | 4–5 rpm | 8192 steps in ≈6.8 s (with ramp) |
| 20 rpm | 18–20 rpm | — |
| 100 rpm | 117 rpm | — |

So `0x0013` **is** the speed, in rpm, and it works. Do not drive velocity
through `acceleration` (that was the workaround for the offset bug, and
`scripts/xyz_ui.py` was still doing it — fixed in the same pass).

**`0x0016` (undocumented in the manual).** The register exists on all three
drives although the B-series register table stops at `0x0015`. Measured
behaviour:

- reads `1` when the axis is sitting on its target, `0` when it is not
  (Y axis at pos 2052 with target 0 read `0`);
- is writable — writing 0 then 1 reads back the written value;
- **writing it does not start motion** and does not disturb a move in progress.

Motion starts as soon as the target block is written: a `FC10` of
`0x0010..0x0015` alone moved both X and Y. `start_motion` is kept only for
compatibility with existing callers; treat `0x0016` as "in position", not as
a trigger.

**Emergency stop works.** `FC10 0x0004 ×1 = 0x0000` (the manual's §7 stop
frame, `01 10 00 04 00 01 02 00 00 A7 D4`) halted an axis mid-move. The
registry now exposes `stop` on all three axes.

**The three axes are not the same drive.** The model register `0x00F1` reads
`"YL42B"` on X and Z but `"ZETA"` on Y (firmware version register `0x00F0`:
2 vs 1; `0x00E3` steps-per-rev: 1600 vs 16384). The B-series manual in this
repo therefore does not describe the Y axis.

**Other measured deltas from the manual's parameter table** (`0x00E0..`):
`0x00E6`=1000 (manual 0), `0x00E8`=65535 (manual 60000), `0x00EE`=1000
(manual 100), `0x00EF`=1 (manual 0), `0x00E4`=1 (manual `F0 00`).
The drive accepts and echoes out-of-spec speed/accel values (60000 rpm,
65535 rpm/s) without complaint — the manual's ranges are advisory.

**Enable reads back 0 on all three axes** even while they run normally, so
`0x0006` stays "write-only, read untrustworthy".

## LaiYu XYZ: travel endpoints are silent — only X forward reports `status 3`

**Status: characterised 2026-12-09; endpoint detection now in the driver.**
Frame-level evidence: [`docs/notes/2026-12-09-laiyu-limit-switch-bench.md`](notes/2026-12-09-laiyu-limit-switch-bench.md).

Driving all six directions to their ends showed that the drives stop at the
physical travel ends (X ±= 33.5 cm, Z ±= 13.5 cm — matches the rig's measured
stroke) but **only X forward reports `status 3` (正光电停)**. Every other end
stops silently: the target write is accepted, the axis decelerates and stops,
`status` reads `0`, and `status 4` never appears (X reverse was polled at
~90 ms across the whole approach; the stop repeats to ±3 steps).

Two things that mislead a purely register-based reading:

- **Do not infer "stalled on a hard stop" from current alone.** The rig has no
  mechanical locks, only optical switches; X/Y are belt driven (5–25 mA at
  rest), Z is not and needs holding torque (**315 mA** at rest). The earlier
  "Z reverse hit a hard stop" conclusion is withdrawn.
- **`E4H` (limit enable) looks power-cycle-scoped.** Writing `E4H=0` (readback
  confirmed) did not change X-reverse behaviour, so that experiment could not
  prove anything and must be repeated after a power cycle.

**One-directional ban already exists on X/Z** (YL42B) — at each end the
into-limit direction is refused while the opposite direction moves normally
(verified four ways). **Y (ZETA v2) behaves differently: while its limit input
is asserted it refuses *all* motion and does not energise the motor at all**
(0–3 mA, never reaches `status=1`); a power cycle does not clear it because the
axis is still sitting on the switch, and only physically pushing the carriage
off the switch recovers it. Verified 2026-12-09 after a manual push restored
Y (reverse nudge −499 steps, 598 mA peak). **So on Y, touching a limit costs a
manual intervention.** Decision (2026-12-09): Y uses a **software travel window**
instead of the hardware switch — `soft_limit` in the registry yaml plus a
`set_soft_origin(parked_at=start|end)` calibration action. Until calibrated the
axis **refuses all motion (fail-closed)**, because absolute coordinates drift by
whole encoder turns per power cycle (80 mm each on X/Y) so the window has to be
anchored to a physical reference every boot. **That anchor is homing**: `0Fh`
drives to the limit switch and zeroes there (X repeats to 0 steps; Y lands at 39
steps), and crucially **homing does not trip Y's limit strike** — verified on
hardware 2026-12-09. So the per-boot sequence is just "send `home` to each axis",
after which the driver auto-builds the soft window and reports `homed: true`;
no human calibration is needed. `set_soft_origin` remains as a fallback. Z (YL42B) must **not** have a soft window — as the pipetting axis it has to
travel down freely. Its home `0` sits at the **bottom** of travel though, and
parking on the bottom switch is both awkward and unsafe, so the fix is a
post-home **park offset** (`home_offset_steps: -163840` = 5 cm up) applied by the
caller after homing completes; travel itself stays unrestricted. X needs no soft
limit either; it keeps the learned endpoint plus a 2 mm margin.

**Therefore the fix belongs in software, as a learned endpoint.** Absolute
positions **drift by whole encoder turns** across power cycles: in a clean test
(power cycle, nothing hand-moved) X went `16883` → `496`, a difference of
`16387 ≈ 16384` — exactly one revolution — while Y/Z happened not to cross a
turn boundary and did not move. That matches the manual (`0x01/0x02` initialise
to the single-turn encoder angle), so **the stroke in steps is trustworthy but
the zero is not**. A calibrated window must therefore never be converted to
absolute steps in yaml; endpoints are learned at runtime and are valid only for
the current power cycle. `LaiyuXyzDriver` keeps `TravelState`: a target that was *accepted,
driven toward, then stopped short* for 2 consecutive reads becomes an endpoint
for that direction only; `move_to_position` refuses targets past it and reports
`travel_limit` / `travel_limit_steps` / `travel_stroke_steps`. The "axis must
have actually moved" requirement keeps a dropped `FC10` from being mistaken
for an endpoint.

## SOPA pipette: status is the second byte, frames are a fixed 13 bytes

**Status: mostly resolved.** The original bug (`status` read from the wrong
byte) is fixed; the 2026-12-08 hardware pass added the exact framing.

**Reply framing** (manual §9.1, confirmed byte-for-byte):

```
'/' + address(ASCII) + 9 data bytes + 'E' + checksum   = 13 bytes
checksum = sum of the preceding 12 bytes, low 8 bits
```

The data region is either a status frame `06 <code> <ASCII value>` or a data
frame `<tag><value>` (`l313`, `T0`, `j1.000`, `%350`, `V\x06I`, …).
Status codes seen on hardware: `00` no error, `0A` command started, `01`
previous action incomplete, `02` not initialized, `04` invalid command, `07`
timeout, `0B` tip lost — all matching manual §7.2.

**Behaviours worth knowing:**

- the trailing `E` is mandatory — a frame without it gets **no reply at all**;
- extra `E` bytes are tolerated (`/4VEE`, `/4HEE`, `/4s2000EE` all work), so
  this codec's slightly non-canonical `/4HEE` keeps functioning;
- `'['` (OEM header) is accepted **and validates the checksum**
  (bad checksum → `06 04`), while `'/'` (terminal) ignores the checksum.
  The codec hardcodes `'/'`, which is why it "works" despite not checking
  anything; `comm_type` is still effectively unused;
- a frame addressed to another node gets `06 04` rather than silence;
- `A/P/D` are refused with `02` until the station is initialized, and `P`/`D`
  are refused with `0B` when no tip is attached (`A` still moves — useful for
  bench tests without a tip);
- `A` accepts three decimals (`A100.125` accepted and followed); the codec used
  to truncate volumes to whole µL with `volume as i64` — fixed;
- `Q18` returns **increments**, and the scale does not match the manual's
  `10200 / 230000 increments ↔ 1000 µL` table: this unit measured ≈3.14
  increments/µL (`A100` → `l313`, `A500` → `l1569`, `A1000` peak `3142`).
  The origin semantics are still unclear (`Q18` reported `13108` after an
  `A0` + `H`), so the codec exposes the raw count as `position_increments`
  and does not pretend to know µL;
- `V` returns `V` followed by **binary** version bytes (`06 49`), not the
  manual's `Vxxxx` hex text — decoded as `firmware = "0649"`;
- bare `Q` and undefined `Q` codes answer with only `06 0A` and no data frame;
- **the old codec's `status: "ok"` fallback is gone**: a data frame that we
  cannot name now decodes to `None` instead of inventing "no error".

**Still open.** (1) `Q18` origin/scale (needs a power-cycled unit and,
ideally, a mounted tip); (2) whether the `s/a/b/c/k/]` set commands actually
take effect — they answer `06 00` but `Q01/Q02/Q03/Q06` keep reporting 0;
(3) sub-µL `P`/`D` (blocked by `0B` without a tip).
