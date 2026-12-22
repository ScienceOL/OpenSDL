import { expect, it } from "vitest";
import { SceneChannels } from "./sceneChannels";
it("retargets from the visible value, forgets missing channels and snaps on restart", () => {
  const frame = new SceneChannels();
  frame.apply(
    "one",
    { door: 0, temp: 22 },
    { door: { kind: "instant" }, temp: { kind: "instant" } },
  );
  frame.apply(
    "one",
    { door: 10 },
    {
      door: { kind: "linear", duration_s: 2 },
      temperature: { kind: "instant" },
    },
  );
  frame.advance(1);
  expect(frame.values).toEqual({ door: 5 });
  frame.apply(
    "one",
    { door: 5 },
    { door: { kind: "continuous", speed_per_s: -2, stop_at: 1 } },
  );
  frame.advance(1);
  expect(frame.values.door).toBe(3);
  frame.advance(1);
  expect(frame.values.door).toBe(1);
  expect(frame.advance(10)).toBe(false);
  frame.apply(
    "one",
    { door: 5 },
    {
      door: { kind: "continuous", speed_per_s: -2, stop_at: 1 },
    },
  );
  expect(frame.advance(1)).toBe(false);
  expect(frame.values.door).toBe(1);
  frame.apply(
    "two",
    { door: 10 },
    {
      door: { kind: "linear", duration_s: 2 },
      temperature: { kind: "instant" },
    },
  );
  expect(frame.values.door).toBe(10);
});

it("keeps the original deadline when another report repeats a target", () => {
  const frame = new SceneChannels();
  frame.apply(
    "one",
    { door: 0 },
    { door: { kind: "instant" }, temp: { kind: "instant" } },
  );
  frame.apply(
    "one",
    { door: 10 },
    {
      door: { kind: "linear", duration_s: 2 },
      temperature: { kind: "instant" },
    },
  );
  frame.advance(1);
  frame.apply(
    "one",
    { door: 10, temperature: 22 },
    {
      door: { kind: "linear", duration_s: 2 },
      temperature: { kind: "instant" },
    },
  );
  frame.advance(1);
  expect(frame.values).toEqual({ door: 10, temperature: 22 });
});

it("holds a discrete value until its deadline while a second channel keeps moving", () => {
  const frame = new SceneChannels();
  frame.apply(
    "one",
    { closed: false, angle: 0 },
    { closed: { kind: "instant" }, angle: { kind: "instant" } },
  );
  frame.apply(
    "one",
    { closed: true, angle: 0 },
    {
      closed: { kind: "linear", duration_s: 2 },
      angle: { kind: "continuous", speed_per_s: 30, stop_at: null },
    },
  );
  frame.advance(1);
  expect(frame.values).toEqual({ closed: false, angle: 30 });
  frame.advance(2);
  expect(frame.values).toEqual({ closed: true, angle: 90 });
});
