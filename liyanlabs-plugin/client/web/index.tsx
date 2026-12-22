import { WorkflowTab } from "./workflow/WorkflowTab";
import { createWorkflowExtensionDefinition } from "../shared/workflow/resources";
import { getLocale } from "@liyanlabs/plugin-ui";
import { viewTitle } from "../shared/translations";
import type { ComponentType } from "react";
import { RuntimeSettings } from "./RuntimeSettings";
import type {
  CapsuleExtensionProps,
  ClientModuleContext,
} from "@liyanlabs/plugin-sdk";
import { Presentation } from "../shared/Presentation";
import { callOpenSDLTool } from "../shared/core/opensdlClient";
import { registerResources } from "../shared/runtime";
import { bootstrapHubOrigin } from "../shared/hooks/useHubConfig";
import {
  laboratoryResourceAddress,
  readOpenSDLAccessSnapshot,
  resolveOpenSDLScope,
} from "../shared/core/openSDLScope";
import { scenePreviewReader } from "../shared/scenePreview";
import { configureAssets } from "./assets";
import { bindDeviceModelThumbnailLifetime } from "./deviceModelThumbnails";
import { bindLaboratoryPosterLifetime } from "./laboratoryPosterRenderer";
import { LaboratoryView } from "./LaboratoryView";
export async function apply(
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
  const readScenePreview = scenePreviewReader((args, signal) =>
    callOpenSDLTool(context, "simulation.preview", args, { signal }),
  );
  configureAssets(
    (path, signal) => context.files.read(path, { signal }),
    context.signal,
    readScenePreview,
  );
  bindDeviceModelThumbnailLifetime(context.signal);
  bindLaboratoryPosterLifetime(context.signal);
  const css = await context.files.read("client/dist/style.css");
  if (context.signal.aborted) return;
  context.effect(() => {
    const style = document.createElement("style");
    style.textContent = new TextDecoder().decode(css.bytes);
    document.head.append(style);
    return () => style.remove();
  });
  if (accessSnapshot.mode !== "shared") {
    context.settings.register(() => (
      <div className="opensdl-plugin osdl:min-w-0">
        <Presentation context={context}>
          <RuntimeSettings />
        </Presentation>
      </div>
    ));
  }
  if (laboratoryAddress !== null) {
    const laboratoryContent = <LaboratoryView />;
    function LaboratoryCapsuleBody({ active, visible }: CapsuleExtensionProps) {
      return (
        <div className="opensdl-plugin osdl:h-full">
          <Presentation context={context} visible={visible} active={active}>
            {laboratoryContent}
          </Presentation>
        </div>
      );
    }
    context.sidebarRightTabs.register(
      {
        id: "laboratory",
        kind: "laboratory",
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
  );
  if (workflowDefinition) {
    function WorkflowCapsuleBody(props: CapsuleExtensionProps) {
      return (
        <div className="opensdl-plugin osdl:h-full osdl:min-w-0">
          <Presentation
            context={context}
            visible={props.visible}
            active={props.active}
          >
            <WorkflowTab {...props} />
          </Presentation>
        </div>
      );
    }
    context.sidebarRightTabs.register(workflowDefinition, WorkflowCapsuleBody);
  }
}
