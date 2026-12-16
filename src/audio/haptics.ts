/**
 * Subtle cross-platform haptic feedback helper for Tratópolis.
 * Uses Android WebView / browser Vibration API safely, respecting user preference.
 */

const HAPTICS_DISABLED_KEY = 'tratopolis_haptics_disabled';

export type HapticPatternKind =
  | 'tap'
  | 'impact'
  | 'heavy'
  | 'rip'
  | 'success'
  | 'warning'
  | 'build'
  | 'victory';

let hapticsEnabledCache: boolean | null = null;

export function isHapticsEnabled(): boolean {
  if (hapticsEnabledCache !== null) return hapticsEnabledCache;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      hapticsEnabledCache = window.localStorage.getItem(HAPTICS_DISABLED_KEY) !== '1';
      return hapticsEnabledCache;
    }
  } catch {
    // Ignore storage access errors
  }
  hapticsEnabledCache = true;
  return true;
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabledCache = enabled;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(HAPTICS_DISABLED_KEY, enabled ? '0' : '1');
    }
  } catch {
    // Ignore storage access errors
  }
}

const PATTERNS: Record<HapticPatternKind, number | number[]> = {
  tap: 10,
  impact: 16,
  heavy: 32,
  rip: [14, 24, 26],
  success: [16, 36, 22],
  warning: [28, 42, 34],
  build: [18, 28, 18],
  victory: [22, 40, 22, 40, 55],
};

export function triggerHaptic(kind: HapticPatternKind): void {
  if (!isHapticsEnabled()) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(PATTERNS[kind]);
    }
  } catch {
    // Safe no-op on platforms without vibration
  }
}
