import { describe, expect, it } from 'vitest';
import { getCityData } from '../src/data';
import {
  applyCommand,
  createInitialGameState,
  decideBotCommand,
  DEFAULT_MATCH_SETTINGS,
  getExpectedActorIds,
} from '../src/engine';
import { GameSessionManager } from '../src/net';
import { isSfxMuted, setSfxMuted } from '../src/audio/sfx';
import { isHapticsEnabled, setHapticsEnabled } from '../src/audio/haptics';

describe('Bot AI, Offline Multi-Player Lobby, Resume & Preferences', () => {
  it('runs a multi-turn 3-bot match cleanly with zero invalid commands or deadlocks', () => {
    const city = getCityData('tudela');
    let state = createInitialGameState(
      [
        { id: 'b1', name: 'Bot Tudela', characterId: 'kaykit_knight', isBot: true },
        { id: 'b2', name: 'Bot Ebro', characterId: 'kaykit_mage', isBot: true },
        { id: 'b3', name: 'Bot Queiles', characterId: 'kaykit_rogue', isBot: true },
      ],
      { ...DEFAULT_MATCH_SETTINGS, maxPlayers: 3 },
      20261216,
    );

    let steps = 0;
    const maxSteps = 320;
    let totalBought = 0;

    while (state.phase !== 'game_over' && steps < maxSteps) {
      const actors = getExpectedActorIds(state);
      expect(actors.length).toBeGreaterThan(0);

      const cmd = decideBotCommand(state, actors[0], city);
      expect(cmd).not.toBeNull();

      const res = applyCommand(state, cmd!);
      expect(res.ok, `Bot command ${cmd!.type} failed: ${res.error ?? ''}`).toBe(true);
      state = res.state;
      if (res.newEvents.some((e) => e.type === 'property_bought' || e.type === 'auction_won')) {
        totalBought += 1;
      }
      steps += 1;
    }

    expect(steps).toBeGreaterThan(50);
    expect(state.turnNumber).toBeGreaterThan(10);
    expect(totalBought).toBeGreaterThan(3);
  });

  it('evaluates incoming bilateral trade offers reasonably (accepts fair, rejects lopsided)', () => {
    const city = getCityData('tudela');
    let state = createInitialGameState(
      [
        { id: 'h1', name: 'Gaizka', characterId: 'kaykit_knight' },
        { id: 'b2', name: 'Bot Tudela', characterId: 'kaykit_mage', isBot: true },
      ],
      DEFAULT_MATCH_SETTINGS,
      4242,
    );

    // Move directly to awaiting_roll for h1 and give b2 Calle Herrerías (price 60)
    state.phase = 'awaiting_roll';
    state.currentPlayerIndex = 0;
    state.properties[1].ownerId = 'b2';

    // 1. Unfair offer: human offers 10 € for a 60 € street -> bot rejects
    const unfairRes = applyCommand(state, {
      type: 'propose_trade',
      actorId: 'h1',
      toPlayerId: 'b2',
      offerCash: 10,
      requestCash: 0,
      offerTiles: [],
      requestTiles: [1],
      offerJailCards: 0,
      requestJailCards: 0,
    });
    expect(unfairRes.ok).toBe(true);
    const unfairDecision = decideBotCommand(unfairRes.state, 'b2', city);
    expect(unfairDecision).toEqual({ type: 'respond_trade', actorId: 'b2', accept: false });

    // 2. Generous offer: human offers 120 € for a 60 € street -> bot accepts
    const fairRes = applyCommand(state, {
      type: 'propose_trade',
      actorId: 'h1',
      toPlayerId: 'b2',
      offerCash: 120,
      requestCash: 0,
      offerTiles: [],
      requestTiles: [1],
      offerJailCards: 0,
      requestJailCards: 0,
    });
    expect(fairRes.ok).toBe(true);
    const fairDecision = decideBotCommand(fairRes.state, 'b2', city);
    expect(fairDecision).toEqual({ type: 'respond_trade', actorId: 'b2', accept: true });
  });

  it('auto-readies bots in offline custom lobby and supports resuming a saved offline match', () => {
    const session = new GameSessionManager();
    session.startOfflineLobbyCustom(
      { ...DEFAULT_MATCH_SETTINGS, maxPlayers: 3 },
      [
        { name: 'Gaizka', isBot: false },
        { name: 'Bot Tudela', isBot: true },
        { name: 'Bot Ebro', isBot: true },
      ],
    );

    const lobbySnap = session.getSnapshot();
    expect(lobbySnap.mode).toBe('offline');
    expect(lobbySnap.lobby?.players).toHaveLength(3);
    expect(lobbySnap.lobby?.players[0].ready).toBe(false);
    expect(lobbySnap.lobby?.players[1].ready).toBe(true);
    expect(lobbySnap.lobby?.players[2].ready).toBe(true);
    expect(lobbySnap.lobby?.players[1].isBot).toBe(true);

    // Distinct characters assigned across all 3 slots
    const uniqueChars = new Set(lobbySnap.lobby?.players.map((p) => p.characterId));
    expect(uniqueChars.size).toBe(3);

    // Human presses Ready once -> match launches immediately because bots are already ready!
    session.setReady(true);
    const started = session.getSnapshot();
    expect(started.gameState).not.toBeNull();
    expect(started.gameState?.players[1].isBot).toBe(true);

    // Resume into a brand-new session instance
    const savedGameState = started.gameState!;
    const resumedSession = new GameSessionManager();
    resumedSession.resumeOfflineMatch(savedGameState);
    expect(resumedSession.getSnapshot().mode).toBe('offline');
    expect(resumedSession.getSnapshot().gameState?.seed).toBe(savedGameState.seed);
    expect(resumedSession.getSnapshot().gameState?.players).toHaveLength(3);

    // One-tap rematch starts a fresh match with the exact same players, bots, and settings
    resumedSession.rematchOffline();
    const rematchState = resumedSession.getSnapshot().gameState!;
    expect(rematchState.phase).toBe('order_roll');
    expect(rematchState.turnNumber).toBe(1);
    expect(rematchState.players.map((p) => p.name)).toEqual(['Gaizka', 'Bot Tudela', 'Bot Ebro']);
    expect(rematchState.players.map((p) => Boolean(p.isBot))).toEqual([false, true, true]);
  });

  it('toggles global SFX mute and haptics preference cleanly', () => {
    setSfxMuted(true);
    expect(isSfxMuted()).toBe(true);
    setSfxMuted(false);
    expect(isSfxMuted()).toBe(false);

    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    expect(isHapticsEnabled()).toBe(true);
  });
});
