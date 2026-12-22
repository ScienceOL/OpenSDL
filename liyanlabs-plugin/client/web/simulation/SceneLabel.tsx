import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type LabelLayer = {
  register: (id: string, children: ReactNode) => () => void;
};
const LabelContext = createContext<LabelLayer | null>(null);

/** Labels are reconciled in the existing DOM root, never the Three renderer. */
export function SceneOverlay({ children }: { children: ReactNode }) {
  const [labels, setLabels] = useState(new Map<string, ReactNode>());

  const register = useCallback((id: string, node: ReactNode) => {
    setLabels((current) => new Map(current).set(id, node));
    return () =>
      setLabels((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
  }, []);
  const layer = useMemo(() => ({ register }), [register]);
  return (
    <LabelContext.Provider value={layer}>
      {children}
      <div
        aria-live="polite"
        className="osdl:pointer-events-none osdl:absolute osdl:bottom-14 osdl:left-3 osdl:z-10 osdl:max-w-[70%] osdl:space-y-1"
      >
        {[...labels].map(([id, node]) => (
          <div
            key={id}
            className="osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-foreground"
          >
            {node}
          </div>
        ))}
      </div>
    </LabelContext.Provider>
  );
}

export function SceneLabel({ children }: { children: ReactNode }) {
  const layer = useContext(LabelContext),
    id = useId();
  useEffect(() => layer?.register(id, children), [layer, id, children]);
  return null;
}
