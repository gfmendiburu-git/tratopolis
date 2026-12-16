import type { GameState } from '../engine';

const OFFLINE_SAVE_KEY = 'tratopolis_offline_save_v1';
const MATCH_PREFS_KEY = 'tratopolis_match_prefs_v1';

export interface SavedOfflineMatch {
  version: 1;
  savedAtMs: number;
  gameState: GameState;
}

export interface MatchUserPrefs {
  autoEndTurn: boolean;
  fastMoveSpeed: boolean;
}

const DEFAULT_PREFS: MatchUserPrefs = {
  autoEndTurn: false,
  fastMoveSpeed: false,
};

export function saveOfflineMatch(gameState: GameState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (gameState.phase === 'game_over') {
      clearSavedOfflineMatch();
      return;
    }
    const payload: SavedOfflineMatch = {
      version: 1,
      savedAtMs: Date.now(),
      gameState,
    };
    window.localStorage.setItem(OFFLINE_SAVE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / security errors
  }
}

export function loadSavedOfflineMatch(): SavedOfflineMatch | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(OFFLINE_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedOfflineMatch>;
    if (
      parsed.version !== 1 ||
      !parsed.gameState ||
      !Array.isArray(parsed.gameState.players) ||
      parsed.gameState.players.length < 2 ||
      parsed.gameState.phase === 'game_over'
    ) {
      return null;
    }
    return parsed as SavedOfflineMatch;
  } catch {
    return null;
  }
}

export function clearSavedOfflineMatch(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(OFFLINE_SAVE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadMatchUserPrefs(): MatchUserPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_PREFS };
    const raw = window.localStorage.getItem(MATCH_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<MatchUserPrefs>;
    return {
      autoEndTurn: Boolean(parsed.autoEndTurn),
      fastMoveSpeed: Boolean(parsed.fastMoveSpeed),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveMatchUserPrefs(prefs: MatchUserPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(MATCH_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}
