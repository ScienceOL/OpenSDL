import { Button } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { SimulationLifecycleState } from "../shared/core/simulationSelection";

const prefix = "capsule.simulation.builder";

export interface SimulationEnvironmentControlsProps {
  lifecycleState: SimulationLifecycleState;
  canOperate: boolean;
  canManage: boolean;
  hasScene: boolean;
  hasInstruments: boolean;
  pending: boolean;
  loading: boolean;
  dirty: boolean;
  revisionConflict?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hubOpen: boolean;
  canReset?: boolean;
  onEnterLayoutMode: () => void;
  onSaveLayout: () => void;
  onDiscardLayout: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onBuild: () => void;
  onStart: () => void;
  onStop: () => void;
  onReset?: () => void;
  onRequestStopToEdit: () => void;
}

export function SimulationEnvironmentControls({
  lifecycleState,
  canOperate,
  canManage,
  hasScene,
  hasInstruments,
  pending,
  loading,
  dirty,
  revisionConflict = false,
  canUndo,
  canRedo,
  hubOpen,
  canReset = false,
  onEnterLayoutMode,
  onSaveLayout,
  onDiscardLayout,
  onUndo,
  onRedo,
  onBuild,
  onStart,
  onStop,
  onReset,
  onRequestStopToEdit,
}: SimulationEnvironmentControlsProps) {
  const { t: translate } = useTranslation();
  if (lifecycleState === "editing") {
    if (!canManage) return null;
    return (
      <>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={!canUndo || pending}
          onPress={onUndo}
        >
          {translate("capsule.simulation.undo")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={!canRedo || pending}
          onPress={onRedo}
        >
          {translate("capsule.simulation.redo")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant={hubOpen ? "secondary" : "ghost"}
          disabled={pending || loading}
          onPress={onBuild}
        >
          {translate(prefix + ".title")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={pending}
          onPress={onDiscardLayout}
        >
          {translate("capsule.simulation.lifecycle.discardChanges")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="secondary"
          loading={pending}
          disabled={!dirty || pending || revisionConflict}
          onPress={onSaveLayout}
        >
          {translate("capsule.simulation.lifecycle.saveLayout")}
        </Button>
      </>
    );
  }
  if (lifecycleState === "running") {
    return (
      <>
        {canManage && (
          <Button
            size="sm"
            fullWidth={false}
            variant="ghost"
            disabled={pending || loading}
            onPress={onRequestStopToEdit}
          >
            {translate("capsule.simulation.lifecycle.adjustLayout")}
          </Button>
        )}
        {canOperate && canReset && onReset && (
          <Button
            size="sm"
            fullWidth={false}
            variant="ghost"
            testID="simulation-reset-button"
            disabled={pending}
            onPress={onReset}
          >
            {translate(prefix + ".reset")}
          </Button>
        )}
        {canOperate && (
          <Button
            size="sm"
            fullWidth={false}
            variant="secondary"
            loading={pending}
            disabled={pending}
            onPress={onStop}
          >
            {translate(prefix + ".stop")}
          </Button>
        )}
      </>
    );
  }
  return (
    <>
      {canManage && (
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={pending || loading || !hasScene}
          onPress={onEnterLayoutMode}
        >
          {translate("capsule.simulation.lifecycle.enterLayoutMode")}
        </Button>
      )}
      {canOperate && hasInstruments && (
        <Button
          size="sm"
          fullWidth={false}
          variant="secondary"
          loading={pending}
          disabled={pending || loading}
          onPress={onStart}
        >
          {translate(prefix + ".start")}
        </Button>
      )}
      {canOperate && canReset && onReset && (
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          testID="simulation-reset-button"
          disabled={pending}
          onPress={onReset}
        >
          {translate(prefix + ".reset")}
        </Button>
      )}
    </>
  );
}
