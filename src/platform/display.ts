import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { REFERENCE_CANVAS } from '../data/palette';

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ViewportMetrics {
  widthPx: number;
  heightPx: number;
  aspectRatio: number; // height / width
  /**
   * Logical scale factor: 1 logical unit = (widthPx / 720) CSS px in portrait,
   * clamped sensibly on wide desktop viewports so controls keep mobile proportions.
   */
  unitPx: number;
  safeInsetsPx: SafeAreaInsets;
  safeInsetsLogical: SafeAreaInsets;
}

interface ImmersiveDisplayNativePlugin {
  enableImmersiveFullscreen(): Promise<SafeAreaInsets>;
  getSafeAreaInsets(): Promise<SafeAreaInsets>;
  addListener(
    eventName: 'insetsChanged',
    listenerFunc: (insets: SafeAreaInsets) => void,
  ): Promise<PluginListenerHandle>;
}

const ImmersiveDisplayNative = registerPlugin<ImmersiveDisplayNativePlugin>('ImmersiveDisplay');

export function computeViewportMetrics(
  widthPx: number,
  heightPx: number,
  safeInsetsPx: SafeAreaInsets,
): ViewportMetrics {
  const safeW = Math.max(320, widthPx);
  const safeH = Math.max(480, heightPx);
  const effectiveWidthForScale = Math.min(safeW, (safeH * REFERENCE_CANVAS.width) / 1100);
  const unitPx = effectiveWidthForScale / REFERENCE_CANVAS.width;

  return {
    widthPx: safeW,
    heightPx: safeH,
    aspectRatio: safeH / safeW,
    unitPx,
    safeInsetsPx,
    safeInsetsLogical: {
      top: safeInsetsPx.top / unitPx,
      right: safeInsetsPx.right / unitPx,
      bottom: safeInsetsPx.bottom / unitPx,
      left: safeInsetsPx.left / unitPx,
    },
  };
}

export function applyViewportCssVars(metrics: ViewportMetrics, root: HTMLElement): void {
  root.style.setProperty('--u', `${metrics.unitPx.toFixed(4)}px`);
  root.style.setProperty('--safe-top', `${metrics.safeInsetsPx.top.toFixed(1)}px`);
  root.style.setProperty('--safe-bottom', `${metrics.safeInsetsPx.bottom.toFixed(1)}px`);
  root.style.setProperty('--safe-left', `${metrics.safeInsetsPx.left.toFixed(1)}px`);
  root.style.setProperty('--safe-right', `${metrics.safeInsetsPx.right.toFixed(1)}px`);
  root.style.setProperty('--vw-px', `${metrics.widthPx.toFixed(1)}px`);
  root.style.setProperty('--vh-px', `${metrics.heightPx.toFixed(1)}px`);
}

export async function initImmersiveDisplay(
  onUpdate: (metrics: ViewportMetrics) => void,
): Promise<() => void> {
  let nativeInsets: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  let pluginHandle: PluginListenerHandle | null = null;

  const refresh = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const metrics = computeViewportMetrics(w, h, nativeInsets);
    applyViewportCssVars(metrics, document.documentElement);
    onUpdate(metrics);
  };

  const syncNativeInsets = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        nativeInsets = await ImmersiveDisplayNative.enableImmersiveFullscreen();
      } catch {
        try {
          nativeInsets = await ImmersiveDisplayNative.getSafeAreaInsets();
        } catch {
          // Keep current insets
        }
      }
    }
    refresh();
  };

  if (Capacitor.isNativePlatform()) {
    try {
      pluginHandle = await ImmersiveDisplayNative.addListener('insetsChanged', (insets) => {
        nativeInsets = insets;
        refresh();
      });
    } catch {
      // Ignore on web
    }
  }

  const onResize = () => refresh();
  const onFocusOrVisible = () => {
    if (document.visibilityState === 'visible') {
      void syncNativeInsets();
    }
  };

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  window.addEventListener('focus', onFocusOrVisible);
  document.addEventListener('visibilitychange', onFocusOrVisible);

  await syncNativeInsets();

  return () => {
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
    window.removeEventListener('focus', onFocusOrVisible);
    document.removeEventListener('visibilitychange', onFocusOrVisible);
    void pluginHandle?.remove();
  };
}
