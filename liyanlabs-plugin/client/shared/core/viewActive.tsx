import { createContext, useContext, type ReactNode } from "react";
import { useDocumentVisible } from "./documentVisibility";

const ViewVisibleContext = createContext<boolean>(true);
const ViewActiveContext = createContext<boolean>(true);

export function ViewActiveProvider({
  visible = true,
  active = true,
  children,
}: {
  visible?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <ViewVisibleContext.Provider value={visible}>
      <ViewActiveContext.Provider value={active}>
        {children}
      </ViewActiveContext.Provider>
    </ViewVisibleContext.Provider>
  );
}

export function useSurfacePaneVisible(): boolean {
  return useContext(ViewVisibleContext);
}

export function useSurfacePaneActive(): boolean {
  return useContext(ViewActiveContext);
}

export function useSurfaceVisible(): boolean {
  const visible = useContext(ViewVisibleContext);
  const documentVisible = useDocumentVisible();
  return visible && documentVisible;
}

export function useSurfaceActive(): boolean {
  const visible = useContext(ViewVisibleContext);
  const active = useContext(ViewActiveContext);
  const documentVisible = useDocumentVisible();
  return visible && active && documentVisible;
}
