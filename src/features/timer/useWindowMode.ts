import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  availableMonitors,
  currentMonitor,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  type Monitor,
} from "@tauri-apps/api/window";
import type { WindowMode } from "../../types";

export const NORMAL_WINDOW_DEFAULT_SIZE = { width: 980, height: 720 } as const;
export const NORMAL_WINDOW_MIN_SIZE = { width: 780, height: 620 } as const;
export const MINI_WINDOW_SIZE = { width: 290, height: 76 } as const;
export const MINI_POSITION_STORAGE_KEY = "intervalis_mini_position_v1";

const MINIMIZED_COORD_THRESHOLD = -30000;
const FALLBACK_MARGIN_LOGICAL = 24;
const MOVE_SAVE_DEBOUNCE_MS = 250;

interface SavedPosition {
  x: number;
  y: number;
}

interface SavedNormalWindowBounds {
  logicalWidth: number;
  logicalHeight: number;
  position: SavedPosition | null;
  wasMaximized: boolean;
}

export interface WindowModeController {
  windowMode: WindowMode;
  isMiniMode: boolean;
  isTransitioning: boolean;
  enterMiniMode: () => Promise<void>;
  exitMiniMode: () => Promise<void>;
  toggleWindowMode: () => Promise<void>;
  startDragging: () => Promise<void>;
}

function isValidPhysicalCoord(x: number, y: number): boolean {
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x > MINIMIZED_COORD_THRESHOLD &&
    y > MINIMIZED_COORD_THRESHOLD
  );
}

function loadMiniPosition(): SavedPosition | null {
  try {
    const raw = window.localStorage.getItem(MINI_POSITION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPosition>;
    if (
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      isValidPhysicalCoord(parsed.x, parsed.y)
    ) {
      return {
        x: Math.round(parsed.x),
        y: Math.round(parsed.y),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveMiniPosition(pos: SavedPosition): void {
  if (!isValidPhysicalCoord(pos.x, pos.y)) return;
  try {
    window.localStorage.setItem(
      MINI_POSITION_STORAGE_KEY,
      JSON.stringify({
        x: Math.round(pos.x),
        y: Math.round(pos.y),
      }),
    );
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

function isPointInsideMonitor(monitor: Monitor, px: number, py: number): boolean {
  const left = monitor.position.x;
  const top = monitor.position.y;
  const right = left + monitor.size.width;
  const bottom = top + monitor.size.height;
  return px >= left && px < right && py >= top && py < bottom;
}

function clampToWorkArea(
  x: number,
  y: number,
  widthPhys: number,
  heightPhys: number,
  monitor: Monitor,
): SavedPosition {
  const wa = monitor.workArea;
  const minX = wa.position.x;
  const maxX = Math.max(wa.position.x, wa.position.x + wa.size.width - widthPhys);
  const minY = wa.position.y;
  const maxY = Math.max(wa.position.y, wa.position.y + wa.size.height - heightPhys);

  return {
    x: Math.round(Math.min(Math.max(x, minX), maxX)),
    y: Math.round(Math.min(Math.max(y, minY), maxY)),
  };
}

function resolveSafeMiniPosition(
  saved: SavedPosition,
  monitors: Monitor[],
  fallbackMonitor: Monitor | null,
): { position: PhysicalPosition; targetScaleFactor: number } | null {
  for (const monitor of monitors) {
    const scale = monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
    const miniW = Math.round(MINI_WINDOW_SIZE.width * scale);
    const miniH = Math.round(MINI_WINDOW_SIZE.height * scale);
    const centerX = saved.x + miniW / 2;
    const centerY = saved.y + miniH / 2;

    if (isPointInsideMonitor(monitor, centerX, centerY)) {
      const clamped = clampToWorkArea(saved.x, saved.y, miniW, miniH, monitor);
      return {
        position: new PhysicalPosition(clamped.x, clamped.y),
        targetScaleFactor: scale,
      };
    }
  }

  // Fallback when previously used monitor is disconnected or out of bounds
  const target = fallbackMonitor ?? monitors[0] ?? null;
  if (!target) return null;

  const scale = target.scaleFactor > 0 ? target.scaleFactor : 1;
  const miniW = Math.round(MINI_WINDOW_SIZE.width * scale);
  const miniH = Math.round(MINI_WINDOW_SIZE.height * scale);
  const margin = Math.round(FALLBACK_MARGIN_LOGICAL * scale);
  const wa = target.workArea;

  const fallbackX = Math.max(
    wa.position.x,
    wa.position.x + wa.size.width - miniW - margin,
  );
  const fallbackY =
    wa.position.y + Math.min(margin, Math.max(0, wa.size.height - miniH));

  return {
    position: new PhysicalPosition(Math.round(fallbackX), Math.round(fallbackY)),
    targetScaleFactor: scale,
  };
}

function resolveSafeNormalPosition(
  saved: SavedPosition,
  logicalWidth: number,
  logicalHeight: number,
  monitors: Monitor[],
): PhysicalPosition | null {
  const probeX = saved.x + 80;
  const probeY = saved.y + 30;

  for (const monitor of monitors) {
    if (isPointInsideMonitor(monitor, probeX, probeY)) {
      const scale = monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
      const widthPhys = Math.round(logicalWidth * scale);
      const heightPhys = Math.round(logicalHeight * scale);
      const clamped = clampToWorkArea(saved.x, saved.y, widthPhys, heightPhys, monitor);
      return new PhysicalPosition(clamped.x, clamped.y);
    }
  }

  return null;
}

async function restoreDefaultNormalWindow(): Promise<void> {
  const appWindow = getCurrentWindow();
  await appWindow.setAlwaysOnTop(false);
  await appWindow.setDecorations(true);
  await appWindow.setResizable(true);
  await appWindow.setSize(
    new LogicalSize(NORMAL_WINDOW_DEFAULT_SIZE.width, NORMAL_WINDOW_DEFAULT_SIZE.height),
  );
  await appWindow.setMinSize(
    new LogicalSize(NORMAL_WINDOW_MIN_SIZE.width, NORMAL_WINDOW_MIN_SIZE.height),
  );
}

export function useWindowMode(): WindowModeController {
  // Always boot in normal mode; never restore mini mode across app restarts
  const [windowMode, setWindowMode] = useState<WindowMode>("normal");
  const [isTransitioning, setIsTransitioning] = useState<boolean>(false);

  const windowModeRef = useRef<WindowMode>("normal");
  const transitioningRef = useRef<boolean>(false);
  const normalBoundsRef = useRef<SavedNormalWindowBounds | null>(null);
  const moveSaveTimerRef = useRef<number | null>(null);

  const clearMoveSaveTimer = useCallback(() => {
    if (moveSaveTimerRef.current !== null) {
      window.clearTimeout(moveSaveTimerRef.current);
      moveSaveTimerRef.current = null;
    }
  }, []);

  // Defensive mount check: recover normal window state if WebView reloaded while in mini mode
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;

    const ensureNormalOnMount = async () => {
      try {
        const appWindow = getCurrentWindow();
        const [decorated, alwaysOnTop, resizable] = await Promise.all([
          appWindow.isDecorated(),
          appWindow.isAlwaysOnTop(),
          appWindow.isResizable(),
        ]);
        if (cancelled) return;
        if (!decorated || alwaysOnTop || !resizable) {
          await restoreDefaultNormalWindow();
        }
      } catch (err) {
        console.warn("Failed to verify normal window state on mount:", err);
      }
    };

    void ensureNormalOnMount();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist dragged mini position with debounce so closing directly in mini mode still remembers it
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    const bindMoveListener = async () => {
      try {
        const fn = await getCurrentWindow().onMoved(({ payload }) => {
          if (
            !active ||
            windowModeRef.current !== "mini" ||
            transitioningRef.current ||
            !isValidPhysicalCoord(payload.x, payload.y)
          ) {
            return;
          }
          clearMoveSaveTimer();
          moveSaveTimerRef.current = window.setTimeout(() => {
            moveSaveTimerRef.current = null;
            if (windowModeRef.current === "mini" && !transitioningRef.current) {
              saveMiniPosition({ x: payload.x, y: payload.y });
            }
          }, MOVE_SAVE_DEBOUNCE_MS);
        });
        if (!active) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch (err) {
        console.warn("Failed to subscribe to window move events:", err);
      }
    };

    void bindMoveListener();
    return () => {
      active = false;
      clearMoveSaveTimer();
      unlisten?.();
    };
  }, [clearMoveSaveTimer]);

  const enterMiniMode = useCallback(async () => {
    if (windowModeRef.current === "mini" || transitioningRef.current) return;

    transitioningRef.current = true;
    setIsTransitioning(true);

    if (!isTauri()) {
      windowModeRef.current = "mini";
      setWindowMode("mini");
      transitioningRef.current = false;
      setIsTransitioning(false);
      return;
    }

    try {
      const appWindow = getCurrentWindow();

      // 1. Capture maximize state; unmaximize first so resizing works and unmaximized bounds are readable
      const wasMaximized = await appWindow.isMaximized();
      if (wasMaximized) {
        await appWindow.unmaximize();
      }

      const [innerSize, outerPos, scaleFactor] = await Promise.all([
        appWindow.innerSize(),
        appWindow.outerPosition(),
        appWindow.scaleFactor(),
      ]);

      const safeScale = scaleFactor > 0 ? scaleFactor : 1;
      const logical = innerSize.toLogical(safeScale).round();
      const logicalWidth =
        logical.width > 0
          ? Math.max(NORMAL_WINDOW_MIN_SIZE.width, logical.width)
          : NORMAL_WINDOW_DEFAULT_SIZE.width;
      const logicalHeight =
        logical.height > 0
          ? Math.max(NORMAL_WINDOW_MIN_SIZE.height, logical.height)
          : NORMAL_WINDOW_DEFAULT_SIZE.height;

      normalBoundsRef.current = {
        logicalWidth,
        logicalHeight,
        position: isValidPhysicalCoord(outerPos.x, outerPos.y)
          ? { x: outerPos.x, y: outerPos.y }
          : null,
        wasMaximized,
      };

      // Switch React view before shrinking to avoid normal UI flash inside 290x76
      windowModeRef.current = "mini";
      setWindowMode("mini");

      // 2. Apply mini window constraints and attributes in safe Windows order
      await appWindow.setMinSize(
        new LogicalSize(MINI_WINDOW_SIZE.width, MINI_WINDOW_SIZE.height),
      );
      await appWindow.setDecorations(false);
      await appWindow.setResizable(false);
      await appWindow.setSize(
        new LogicalSize(MINI_WINDOW_SIZE.width, MINI_WINDOW_SIZE.height),
      );
      await appWindow.setAlwaysOnTop(true);

      // 3. Restore previously saved mini position if valid on connected monitors
      const savedMiniPos = loadMiniPosition();
      if (savedMiniPos) {
        const [monitors, currMon] = await Promise.all([
          availableMonitors(),
          currentMonitor(),
        ]);
        const resolved = resolveSafeMiniPosition(savedMiniPos, monitors, currMon);
        if (resolved) {
          await appWindow.setPosition(resolved.position);
          if (Math.abs(resolved.targetScaleFactor - safeScale) > 0.01) {
            await appWindow.setSize(
              new LogicalSize(MINI_WINDOW_SIZE.width, MINI_WINDOW_SIZE.height),
            );
          }
        }
      }
    } catch (err) {
      console.error("Failed to enter mini mode:", err);
      windowModeRef.current = "normal";
      setWindowMode("normal");
      try {
        await restoreDefaultNormalWindow();
      } catch {
        // Best-effort rollback
      }
    } finally {
      transitioningRef.current = false;
      setIsTransitioning(false);
    }
  }, []);

  const exitMiniMode = useCallback(async () => {
    if (windowModeRef.current === "normal" || transitioningRef.current) return;

    transitioningRef.current = true;
    setIsTransitioning(true);
    clearMoveSaveTimer();

    if (!isTauri()) {
      windowModeRef.current = "normal";
      setWindowMode("normal");
      transitioningRef.current = false;
      setIsTransitioning(false);
      return;
    }

    try {
      const appWindow = getCurrentWindow();

      // 1. Save current mini position to localStorage
      try {
        const currentPos = await appWindow.outerPosition();
        if (isValidPhysicalCoord(currentPos.x, currentPos.y)) {
          saveMiniPosition({ x: currentPos.x, y: currentPos.y });
        }
      } catch {
        // Proceed with restore even if position read fails
      }

      const scaleBeforeMove = await appWindow.scaleFactor();
      const saved = normalBoundsRef.current;
      const targetWidth = Math.max(
        NORMAL_WINDOW_MIN_SIZE.width,
        saved?.logicalWidth ?? NORMAL_WINDOW_DEFAULT_SIZE.width,
      );
      const targetHeight = Math.max(
        NORMAL_WINDOW_MIN_SIZE.height,
        saved?.logicalHeight ?? NORMAL_WINDOW_DEFAULT_SIZE.height,
      );

      // 2. Restore normal window flags, size, min-size, position, and maximize state
      await appWindow.setAlwaysOnTop(false);
      await appWindow.setDecorations(true);
      await appWindow.setResizable(true);
      await appWindow.setSize(new LogicalSize(targetWidth, targetHeight));
      await appWindow.setMinSize(
        new LogicalSize(NORMAL_WINDOW_MIN_SIZE.width, NORMAL_WINDOW_MIN_SIZE.height),
      );

      if (saved?.position) {
        const monitors = await availableMonitors();
        const safeNormalPos = resolveSafeNormalPosition(
          saved.position,
          targetWidth,
          targetHeight,
          monitors,
        );
        if (safeNormalPos) {
          await appWindow.setPosition(safeNormalPos);
          const scaleAfterMove = await appWindow.scaleFactor();
          if (Math.abs(scaleAfterMove - scaleBeforeMove) > 0.01) {
            await appWindow.setSize(new LogicalSize(targetWidth, targetHeight));
          }
        }
      }

      if (saved?.wasMaximized) {
        await appWindow.maximize();
      }

      windowModeRef.current = "normal";
      setWindowMode("normal");
    } catch (err) {
      console.error("Failed to exit mini mode:", err);
      try {
        await restoreDefaultNormalWindow();
      } catch {
        // Best-effort recovery
      }
      windowModeRef.current = "normal";
      setWindowMode("normal");
    } finally {
      transitioningRef.current = false;
      setIsTransitioning(false);
    }
  }, [clearMoveSaveTimer]);

  const toggleWindowMode = useCallback(async () => {
    if (windowModeRef.current === "mini") {
      await exitMiniMode();
    } else {
      await enterMiniMode();
    }
  }, [enterMiniMode, exitMiniMode]);

  const startDragging = useCallback(async () => {
    if (!isTauri()) return;
    try {
      await getCurrentWindow().startDragging();
    } catch (err) {
      console.warn("Failed to start window dragging:", err);
    }
  }, []);

  return {
    windowMode,
    isMiniMode: windowMode === "mini",
    isTransitioning,
    enterMiniMode,
    exitMiniMode,
    toggleWindowMode,
    startDragging,
  };
}
