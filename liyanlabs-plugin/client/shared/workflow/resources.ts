import type { CapsuleExtensionDefinition } from "@liyanlabs/plugin-sdk";
import {
  LOWERCASE_UUID_SOURCE,
  isValidLowercaseUuid,
  type OpenSDLScope,
} from "../core/openSDLScope";

const personalPattern = new RegExp(
  `^liyanlabs-resource://opensdl/workflows/(${LOWERCASE_UUID_SOURCE})(?:/(${LOWERCASE_UUID_SOURCE}))?$`,
);
const sharedPattern = new RegExp(
  `^liyanlabs-resource://opensdl/share:(${LOWERCASE_UUID_SOURCE})/workflows(?:/(${LOWERCASE_UUID_SOURCE}))?$`,
);

export function workflowAddress(
  scope: OpenSDLScope,
  draft?: string,
): string {
  if (scope.mode === "shared") {
    return `liyanlabs-resource://opensdl/share:${scope.shareId}/workflows${draft ? `/${draft}` : ""}`;
  }
  return `liyanlabs-resource://opensdl/workflows/${scope.installationId}${draft ? `/${draft}` : ""}`;
}

export function parseWorkflowAddress(
  address: string,
  scope: OpenSDLScope,
): { kind: "home" } | { kind: "draft"; id: string } | null {
  const expectedId =
    scope.mode === "shared" ? scope.shareId : scope.installationId;
  if (!isValidLowercaseUuid(expectedId)) {
    return null;
  }
  const match =
    scope.mode === "shared"
      ? sharedPattern.exec(address)
      : personalPattern.exec(address);
  if (
    !match ||
    match[1] !== expectedId ||
    !isValidLowercaseUuid(match[1]) ||
    (match[2] !== undefined && !isValidLowercaseUuid(match[2]))
  )
    return null;
  return match[2] ? { kind: "draft", id: match[2] } : { kind: "home" };
}

export function createWorkflowExtensionDefinition(
  scope: OpenSDLScope,
  title: () => string,
  icon?: string,
): CapsuleExtensionDefinition | null {
  const home = workflowAddress(scope);
  if (parseWorkflowAddress(home, scope) === null) {
    return null;
  }
  return {
    id: "workflow",
    kind: "workflow",
    ...(icon ? { icon } : {}),
    multiple: true,
    keepMounted: true,
    patterns: [home, `${home}/*`],
    autoOpenOnTools: ["save_experiment_workflow"],
    canOpen: (address) => parseWorkflowAddress(address, scope) !== null,
    title,
  };
}
