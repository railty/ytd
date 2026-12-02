import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  clampSidebarWidth,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useAppStore,
} from "../store/useAppStore";

export function ResizableSidebar({ children }: { children: ReactNode }) {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const resetSidebarWidth = useAppStore((s) => s.resetSidebarWidth);

  const [isResizing, setIsResizing] = useState(false);
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(
    null,
  );

  useEffect(() => {
    const handleWindowResize = () => {
      const current = useAppStore.getState().sidebarWidth;
      const clamped = clampSidebarWidth(current);
      if (clamped !== current) {
        setSidebarWidth(clamped);
      }
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, [setSidebarWidth]);

  useEffect(() => {
    if (!isResizing) return;

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const delta = e.clientX - drag.startX;
      setSidebarWidth(drag.startWidth + delta);
    };

    const stopResizing = () => {
      dragStateRef.current = null;
      setIsResizing(false);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);

    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };
  }, [isResizing, setSidebarWidth]);

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragStateRef.current = {
      startX: e.clientX,
      startWidth: sidebarWidth,
    };
    setIsResizing(true);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSidebarWidth(sidebarWidth - 16);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setSidebarWidth(sidebarWidth + 16);
    } else if (e.key === "Home") {
      e.preventDefault();
      resetSidebarWidth();
    }
  };

  if (!sidebarOpen) return null;

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="relative flex shrink-0 flex-col border-r border-zinc-200 bg-zinc-50/90 dark:border-zinc-800/80 dark:bg-zinc-900/60"
    >
      {children}

      {/* Draggable resize divider */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title="Drag to resize sidebar (double-click to reset)"
        onPointerDown={handleDividerPointerDown}
        onDoubleClick={resetSidebarWidth}
        onKeyDown={handleDividerKeyDown}
        className="group/divider absolute inset-y-0 -right-1 z-20 flex w-2 cursor-col-resize touch-none items-center justify-center focus:outline-none"
      >
        <div
          className={`h-full w-0.5 transition-colors ${
            isResizing
              ? "bg-indigo-500"
              : "bg-transparent group-hover/divider:bg-indigo-500/70 group-focus-visible/divider:bg-indigo-500"
          }`}
        />
      </div>
    </aside>
  );
}
