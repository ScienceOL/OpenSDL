import React, { cloneElement, createElement, useState } from "react";

export { useState };
export function NativeBoundaryProbe() {
  const [value] = useState("native host state");
  return NativeElementProbe(value);
}
export function NativeElementProbe(value: string) {
  return React.createElement(
    "div",
    null,
    cloneElement(createElement("span", null, "original"), {}, value),
  );
}
