import { WorkflowTab } from "./workflow/WorkflowTab";
import { createWorkflowExtensionDefinition } from "../shared/workflow/resources";
import { getLocale } from "@liyanlabs/plugin-ui";
import { viewTitle } from "../shared/translations";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { AppState } from "react-native";
import { RuntimeSettings } from "./RuntimeSettings";
import type {
  CapsuleExtensionProps,
  ClientModuleContext,
} from "@liyanlabs/plugin-sdk";
import { Presentation } from "../shared/Presentation";
import { registerResources, type OpenSDLContext } from "../shared/runtime";
import { bootstrapHubOrigin } from "../shared/hooks/useHubConfig";
import {
  laboratoryResourceAddress,
  readOpenSDLAccessSnapshot,
  resolveOpenSDLScope,
} from "../shared/core/openSDLScope";
import { laboratoryIcon } from "./LaboratoryHeader";
import { LaboratoryView } from "./LaboratoryView";

function useNativeAppActive(): boolean {
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active",
  );
  useEffect(() => {
    setAppActive(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => subscription.remove();
  }, []);
  return appActive;
}

function NativePresentation({
  context,
  visible = true,
  active = true,
  children,
}: {
  context: OpenSDLContext;
  visible?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  const appActive = useNativeAppActive();
  return (
    <Presentation
      context={context}
      visible={visible && appActive}
      active={active && appActive}
    >
      {children}
    </Presentation>
  );
}

export function apply(
  context: ClientModuleContext<
    ComponentType<CapsuleExtensionProps>,
    ComponentType
  >,
) {
  const accessSnapshot = readOpenSDLAccessSnapshot(context.access);
  const scope = resolveOpenSDLScope(context);
  const laboratoryAddress = laboratoryResourceAddress(scope);
  registerResources(context);
  if (
    laboratoryAddress !== null &&
    !(accessSnapshot.mode === "shared" && accessSnapshot.deviceOnline === false)
  ) {
    void bootstrapHubOrigin(context);
  }
  if (accessSnapshot.mode !== "shared") {
    context.settings.register(() => (
      <NativePresentation context={context}>
        <RuntimeSettings />
      </NativePresentation>
    ));
  }
  if (laboratoryAddress !== null) {
    const laboratoryContent = <LaboratoryView />;
    function LaboratoryCapsuleBody({ active, visible }: CapsuleExtensionProps) {
      return (
        <NativePresentation context={context} visible={visible} active={active}>
          {laboratoryContent}
        </NativePresentation>
      );
    }
    context.sidebarRightTabs.register(
      {
        id: "laboratory",
        kind: "laboratory",
        icon: laboratoryIcon,
        initialAddress: laboratoryAddress,
        workspaceAddress: laboratoryAddress,
        canOpen: (value) => value === laboratoryAddress,
        title: () => viewTitle("laboratory", getLocale()),
      },
      LaboratoryCapsuleBody,
    );
  }
  const workflowDefinition = createWorkflowExtensionDefinition(
    scope,
    () => viewTitle("workflow", getLocale()),
    laboratoryIcon,
  );
  if (workflowDefinition) {
    function WorkflowCapsuleBody(props: CapsuleExtensionProps) {
      return (
        <NativePresentation
          context={context}
          visible={props.visible}
          active={props.active}
        >
          <WorkflowTab {...props} />
        </NativePresentation>
      );
    }
    context.sidebarRightTabs.register(workflowDefinition, WorkflowCapsuleBody);
  }
}
