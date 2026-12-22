export { createRoot } from "@react-three/fiber";
import { Canvas } from "@react-three/fiber";
import { createElement, Fragment, useContext, useState } from "react";
export { useState, useContext } from "react";
export function BridgeProbe() {
  return createElement(Fragment, null);
}
export function CanvasProbe({
  renderer,
  onCreated,
  context,
}: {
  renderer: never;
  onCreated: () => void;
  context: import("react").Context<string>;
}) {
  return createElement(
    Canvas,
    { gl: renderer, onCreated },
    createElement(ContextProbe, { context }),
  );
}
function ContextProbe({
  context,
}: {
  context: import("react").Context<string>;
}) {
  const value = useContext(context),
    [state] = useState("host-state");
  return createElement("group", { name: value + state });
}
