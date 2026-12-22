import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { StatefulButton } from "@liyanlabs/plugin-ui";
import type { SimulationSceneError } from "../../shared/core/simulationSceneBridge";
import {
  loadLaboratoryKit,
  type LaboratoryKit,
} from "./laboratoryKitResources";

const KitContext = createContext<LaboratoryKit | null>(null);
export function useLaboratoryKit(): LaboratoryKit {
  const kit = useContext(KitContext);
  if (!kit) throw new Error("Laboratory kit requires its scene owner");
  return kit;
}

export function LaboratoryKitBoundary({
  children,
  onError,
}: {
  children: ReactNode;
  onError?: (code: SimulationSceneError) => void;
}) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    { status: "loading" | "failed" } | { status: "ready"; kit: LaboratoryKit }
  >({ status: "loading" });
  const errorCallback = useRef(onError);
  useEffect(() => {
    errorCallback.current = onError;
  }, [onError]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true,
      owned: LaboratoryKit | undefined;
    void loadLaboratoryKit(controller.signal)
      .then((kit) => {
        if (!active) {
          kit.dispose();
          return;
        }
        owned = kit;
        setState({ status: "ready", kit });
      })
      .catch(() => {
        if (!active) return;
        setState({ status: "failed" });
        errorCallback.current?.("render-failed");
      });
    return () => {
      active = false;
      controller.abort();
      owned?.dispose();
    };
  }, [attempt]);
  if (state.status === "ready")
    return (
      <KitContext.Provider value={state.kit}>{children}</KitContext.Provider>
    );
  return (
    <div
      role="status"
      className="osdl:absolute osdl:inset-0 osdl:z-20 osdl:flex osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-3 osdl:bg-background/95 osdl:p-6 osdl:text-center osdl:text-sm osdl:text-muted-foreground"
    >
      <p>
        {t(
          state.status === "loading"
            ? "capsule.simulation.kitLoading"
            : "capsule.simulation.kitFailed",
        )}
      </p>
      {(state.status === "failed" || attempt > 0) && (
        <StatefulButton
          state={state.status === "loading" ? "loading" : "error"}
          loadingText={t("capsule.simulation.kitLoading")}
          errorText={t("common.retry")}
          variant="outline"
          size="sm"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          {t("common.retry")}
        </StatefulButton>
      )}
    </div>
  );
}
