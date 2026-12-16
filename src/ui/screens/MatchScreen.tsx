import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCityData } from '../../data';
import { resourceManager } from '../../assets';
import {
  canBuildOnTile,
  decideBotCommand,
  getExpectedActorIds,
  getPlayerProperties,
  ownsFullGroup,
  type GameCommand,
  type GameEvent,
  type GameState,
} from '../../engine';
import {
  isSfxMuted,
  playAuctionWonSfx,
  playBuildHouseSfx,
  playBuyPropertySfx,
  playCardSlideSfx,
  playCashGainSfx,
  playCashLossSfx,
  playCoinCascadeSfx,
  playJailSfx,
  playPassedStartSfx,
  playSellOrMortgageSfx,
  playTurnPassSfx,
  playUiTapSfx,
  playUiToggleSfx,
  playVictoryFanfareSfx,
  setSfxMuted,
  unlockAudio,
} from '../../audio/sfx';
import { isHapticsEnabled, setHapticsEnabled, triggerHaptic } from '../../audio/haptics';
import {
  loadMatchUserPrefs,
  saveMatchUserPrefs,
  type MatchUserPrefs,
} from '../../storage/offlineSave';
import { BoardSceneController } from '../../scene';
import { ActionCardSheet } from '../components/ActionCardSheet';
import { AuctionModal } from '../components/AuctionModal';
import { CardPackModal } from '../components/CardPackModal';
import { DiceIcon, OverviewMapIcon } from '../components/Emblems';
import { ManagementPanel } from '../components/ManagementPanel';
import { MatchMenuModal } from '../components/MatchMenuModal';
import { TileInspectorModal } from '../components/TileInspectorModal';
import { TradeComposerModal, TradeOfferReviewModal } from '../components/TradeModal';
import {
  applyCashEntriesToSnapshot,
  buildPresentationPlan,
  type ArrivalNotice,
  type FloatingCashEntry,
} from '../presentationSequence';

interface Props {
  state: GameState;
  lastEvents: GameEvent[];
  mode: 'offline' | 'lan_host' | 'lan_client';
  localPlayerId: string;
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'disconnected';
  errorMessage: string | null;
  onDispatch: (cmd: GameCommand) => void;
  onRematch?: () => void;
  onLeave: () => void;
}

function formatRemainingTime(limitMinutes: number, elapsedSeconds: number): string {
  const totalSec = Math.max(0, limitMinutes * 60 - Math.floor(elapsedSeconds));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function extractCashMap(gs: GameState): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of gs.players) {
    map[p.id] = p.cash;
  }
  return map;
}

export const MatchScreen: React.FC<Props> = ({
  state,
  lastEvents,
  mode,
  localPlayerId,
  connectionStatus,
  errorMessage,
  onDispatch,
  onRematch,
  onLeave,
}) => {
  const city = useMemo(() => getCityData(state.cityId), [state.cityId]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<BoardSceneController | null>(null);

  const [overview, setOverview] = useState(false);
  const [mgmtOpen, setMgmtOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [inspectedTileIndex, setInspectedTileIndex] = useState<number | null>(null);
  const [tradeFromPlayerId, setTradeFromPlayerId] = useState<string | null>(null);
  const [sfxMutedState, setSfxMutedState] = useState<boolean>(() => isSfxMuted());
  const [hapticsOnState, setHapticsOnState] = useState<boolean>(() => isHapticsEnabled());
  const [userPrefs, setUserPrefs] = useState<MatchUserPrefs>(() => loadMatchUserPrefs());
  const [turnBanner, setTurnBanner] = useState<{ name: string; color: string; isBot?: boolean } | null>(null);
  const [animating, setAnimating] = useState(false);
  const [presentedState, setPresentedState] = useState<GameState>(state);
  const [displayedCash, setDisplayedCash] = useState<Record<string, number>>(() => extractCashMap(state));
  const [cashPulse, setCashPulse] = useState<Record<string, 'gain' | 'loss'>>({});
  const [diceToast, setDiceToast] = useState<{ d1: number; d2: number; sum: number; isDouble: boolean } | null>(null);
  const [arrivalNotice, setArrivalNotice] = useState<ArrivalNotice | null>(null);
  const [floatingCash, setFloatingCash] = useState<FloatingCashEntry[]>([]);
  const [flyingCoins, setFlyingCoins] = useState<
    Array<{ id: number; spreadX: number; delayMs: number; size: number }>
  >([]);
  const [celebrationBanner, setCelebrationBanner] = useState<{
    id: number;
    title: string;
    sub?: string;
    tone: 'gold' | 'mint' | 'cyan' | 'coral';
  } | null>(null);
  const [revealedPackKey, setRevealedPackKey] = useState<string | null>(null);

  const latestStateRef = useRef<GameState>(state);
  latestStateRef.current = state;

  const animatingRef = useRef<boolean>(false);
  const sequenceTokenRef = useRef<number>(0);
  const fxCounterRef = useRef<number>(1);
  const pendingTimersRef = useRef<Set<number>>(new Set());
  const shownCashIdsRef = useRef<Set<number>>(new Set());
  const displayedCashRef = useRef<Record<string, number>>(displayedCash);
  displayedCashRef.current = displayedCash;

  const lastRollIdRef = useRef<number>(state.lastDice?.rollId ?? 0);
  const lastProcessedEventIdRef = useRef<number>(0);
  const lastTurnBannerKeyRef = useRef<string>(`${state.turnNumber}:${state.currentPlayerIndex}:${state.phase}`);
  const boardPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastPinchDistRef = useRef<number | null>(null);
  const lastTapMsRef = useRef<number>(0);
  const overviewSingleTapTimerRef = useRef<number | null>(null);
  const pointerTravelRef = useRef<number>(0);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      pendingTimersRef.current.delete(id);
      fn();
    }, ms);
    pendingTimersRef.current.add(id);
    return id;
  }, []);

  const triggerFlyingCoins = useCallback(
    (amount: number) => {
      const count = Math.max(6, Math.min(12, Math.round(amount / 25) + 4));
      const batch = Array.from({ length: count }, (_, idx) => ({
        id: ++fxCounterRef.current,
        spreadX: (idx - (count - 1) / 2) * 28 + (idx % 2 === 0 ? -1 : 1) * 14,
        delayMs: idx * 52,
        size: idx % 3 === 0 ? 44 : 38,
      }));
      setFlyingCoins((prev) => [...prev.slice(-18), ...batch]);
      playCoinCascadeSfx(count);
      const ids = new Set(batch.map((b) => b.id));
      scheduleTimer(() => {
        setFlyingCoins((prev) => prev.filter((c) => !ids.has(c.id)));
      }, 1150 + count * 55);
    },
    [scheduleTimer],
  );

  const triggerCelebrationBanner = useCallback(
    (title: string, sub: string | undefined, tone: 'gold' | 'mint' | 'cyan' | 'coral') => {
      const id = ++fxCounterRef.current;
      setCelebrationBanner({ id, title, sub, tone });
      scheduleTimer(() => {
        setCelebrationBanner((cur) => (cur?.id === id ? null : cur));
      }, 1450);
    },
    [scheduleTimer],
  );

  const emitFloatingCash = useCallback(
    (entries: FloatingCashEntry[]) => {
      const fresh = entries.filter((item) => !shownCashIdsRef.current.has(item.id));
      if (fresh.length === 0) return;
      let maxGain = 0;
      for (const item of fresh) {
        shownCashIdsRef.current.add(item.id);
        if (item.amount > maxGain) maxGain = item.amount;
      }
      if (maxGain > 0) {
        triggerFlyingCoins(maxGain);
      }
      setFloatingCash((prev) => [...prev, ...fresh]);
      scheduleTimer(() => {
        const ids = new Set(fresh.map((a) => a.id));
        setFloatingCash((prev) => prev.filter((item) => !ids.has(item.id)));
      }, 1600);
    },
    [scheduleTimer, triggerFlyingCoins],
  );

  // Clean up all timers on unmount
  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => {
      sequenceTokenRef.current += 1;
      for (const id of timers) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);

  // Smoothly animate HUD cash numbers ONLY when presentedState commits (never prematurely during rolls!)
  useEffect(() => {
    const targetMap = extractCashMap(presentedState);
    const startMap = { ...displayedCashRef.current };
    const changed: Record<string, 'gain' | 'loss'> = {};
    let anyChange = false;

    for (const p of presentedState.players) {
      const from = startMap[p.id] ?? p.cash;
      const to = targetMap[p.id];
      if (from !== to) {
        anyChange = true;
        changed[p.id] = to > from ? 'gain' : 'loss';
      }
    }

    if (!anyChange) {
      setDisplayedCash(targetMap);
      return;
    }

    setCashPulse(changed);
    const clearPulseId = window.setTimeout(() => setCashPulse({}), 650);

    const startMs = performance.now();
    const durationMs = 420;
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - startMs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next: Record<string, number> = {};
      for (const p of presentedState.players) {
        const from = startMap[p.id] ?? p.cash;
        const to = targetMap[p.id];
        next[p.id] = t >= 1 ? to : Math.round(from + (to - from) * eased);
      }
      setDisplayedCash(next);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(clearPulseId);
    };
  }, [presentedState]);

  // Mount Three.js BoardSceneController once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = new BoardSceneController(canvas, state.cityId, state.settings.atmosphere);
    controllerRef.current = ctrl;
    ctrl.syncGameState(state);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        ctrl.resize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      ctrl.dispose();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Authoritative 1-second timer tick on host / offline when timeLimitMinutes > 0
  useEffect(() => {
    if (
      state.settings.timeLimitMinutes <= 0 ||
      state.phase === 'order_roll' ||
      state.phase === 'game_over' ||
      (mode !== 'offline' && mode !== 'lan_host')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      onDispatch({ type: 'tick_time', actorId: localPlayerId, deltaSeconds: 1 });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state.settings.timeLimitMinutes, state.phase, mode, localPlayerId, onDispatch]);

  // Orchestrate 3D dice -> 3D character travel -> arrival HUD commit & floating cash (ZERO early spoilers!)
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;

    const freshEvents = lastEvents.filter((ev) => ev.id > lastProcessedEventIdRef.current);
    if (freshEvents.length > 0) {
      lastProcessedEventIdRef.current = freshEvents[freshEvents.length - 1].id;
    }

    const newRoll =
      state.lastDice && state.lastDice.rollId !== lastRollIdRef.current ? state.lastDice : null;
    if (newRoll) {
      lastRollIdRef.current = newRoll.rollId;
    }

    const plan = buildPresentationPlan(state, freshEvents, Boolean(newRoll));

    // Background ticks (e.g. tick_time) while dice/movement are animating must NOT sync or spoil balances/position
    if (animatingRef.current && !plan.hasDiceRoll && plan.moves.length === 0) {
      return;
    }

    if (plan.hasDiceRoll || plan.moves.length > 0) {
      const seqToken = ++sequenceTokenRef.current;
      animatingRef.current = true;
      setAnimating(true);
      setOverview(false);
      setArrivalNotice(null);
      ctrl.setOverviewMode(false);

      const firstMoverId = plan.moves[0]?.playerId;
      ctrl.syncGameState(state, firstMoverId);

      let passStartTriggered = false;
      const triggerPassStart = () => {
        if (passStartTriggered || plan.passStartCash.length === 0) return;
        passStartTriggered = true;
        setPresentedState((prev) => applyCashEntriesToSnapshot(prev, plan.passStartCash));
        emitFloatingCash(plan.passStartCash);
        playPassedStartSfx();
        triggerCelebrationBanner('¡SALIDA!', '+200 €', 'gold');
        const moverId = plan.moves[0]?.playerId ?? state.players[state.currentPlayerIndex]?.id;
        if (moverId) ctrl.triggerCoinBurst(moverId, 10);
      };

      const finishSequence = () => {
        if (seqToken !== sequenceTokenRef.current) return;
        const latest = latestStateRef.current;
        ctrl.syncGameState(latest);
        setPresentedState(latest);
        if (!passStartTriggered && plan.passStartCash.length > 0) {
          passStartTriggered = true;
          emitFloatingCash(plan.passStartCash);
          playPassedStartSfx();
          triggerCelebrationBanner('¡SALIDA!', '+200 €', 'gold');
        }
        if (plan.arrivalCash.length > 0) {
          emitFloatingCash(plan.arrivalCash);
        }

        // Synced arrival SFX & 3D coin bursts (never fires before character lands!)
        if (latest.phase === 'game_over') {
          playVictoryFanfareSfx();
        } else if (plan.arrivalNotice?.tone === 'jail') {
          playJailSfx();
        } else if (plan.arrivalNotice?.tone === 'gain') {
          playPassedStartSfx();
          triggerCelebrationBanner('¡BOTE GANADO!', plan.arrivalNotice.detail, 'gold');
          const activeId = latest.players[latest.currentPlayerIndex]?.id;
          if (activeId) ctrl.triggerCoinBurst(activeId, 12);
        } else if (plan.arrivalNotice?.tone === 'loss') {
          playCashLossSfx();
        } else if (
          latest.phase === 'buy_decision' ||
          latest.phase === 'tax_choice' ||
          latest.phase === 'bonus_chest'
        ) {
          playCardSlideSfx();
        } else if (plan.arrivalCash.length > 0) {
          const hasPositive = plan.arrivalCash.some((c) => c.amount > 0);
          if (hasPositive) {
            playCashGainSfx();
            const activeId = latest.players[latest.currentPlayerIndex]?.id;
            if (activeId) ctrl.triggerCoinBurst(activeId, 8);
          } else {
            playCashLossSfx();
          }
        }

        if (plan.arrivalNotice) {
          const notice = plan.arrivalNotice;
          setArrivalNotice(notice);
          scheduleTimer(() => {
            setArrivalNotice((cur) => (cur?.id === notice.id ? null : cur));
          }, 2500);
        }
        animatingRef.current = false;
        setAnimating(false);
      };

      const runMoveChain = (idx: number) => {
        if (seqToken !== sequenceTokenRef.current) return;
        if (idx >= plan.moves.length) {
          finishSequence();
          return;
        }
        const step = plan.moves[idx];
        const isLastStep = idx === plan.moves.length - 1;
        ctrl.playCharacterMove({
          playerId: step.playerId,
          fromTile: step.fromTile,
          toTile: step.toTile,
          backward: step.backward,
          directToJail: step.directToJail,
          style: state.settings.movementStyle,
          useFinalOffset: isLastStep,
          onTileReached: (tileIdx) => {
            if (seqToken !== sequenceTokenRef.current) return;
            if (idx === 0 && tileIdx === 0) {
              triggerPassStart();
            }
          },
          onComplete: () => {
            if (seqToken !== sequenceTokenRef.current) return;
            if (isLastStep) {
              finishSequence();
            } else {
              scheduleTimer(() => runMoveChain(idx + 1), 280);
            }
          },
        });
      };

      if (newRoll) {
        ctrl.playDiceRoll({
          d1: newRoll.d1,
          d2: newRoll.d2,
          isDouble: newRoll.isDouble,
          onSettled: () => {
            if (seqToken !== sequenceTokenRef.current) return;
            setDiceToast({
              d1: newRoll.d1,
              d2: newRoll.d2,
              sum: newRoll.sum,
              isDouble: newRoll.isDouble,
            });
            if (newRoll.isDouble) {
              triggerCelebrationBanner('¡DOBLES! 🎲', '¡Vuelves a tirar!', 'cyan');
            }
            scheduleTimer(() => {
              if (seqToken !== sequenceTokenRef.current) return;
              setDiceToast(null);
              runMoveChain(0);
            }, 760);
          },
        });
      } else {
        runMoveChain(0);
      }
      return;
    }

    // Immediate non-travel updates (buy property, build, mortgage, choose tax, chest win, cash card, end turn, etc.)
    setPresentedState(state);
    ctrl.syncGameState(state);
    if (plan.arrivalCash.length > 0) {
      emitFloatingCash(plan.arrivalCash);
    }

    // Event-driven SFX, 3D celebration bursts, comic banners & subtle haptics for immediate non-travel actions
    if (freshEvents.length > 0) {
      if (freshEvents.some((e) => e.type === 'game_over')) {
        playVictoryFanfareSfx();
        triggerHaptic('victory');
      } else if (freshEvents.some((e) => e.type === 'chest_won')) {
        const chestEv = freshEvents.find((e) => e.type === 'chest_won');
        playPassedStartSfx();
        triggerHaptic('victory');
        if (chestEv?.amount) {
          triggerCelebrationBanner('¡TESORO! 🪙', `+${chestEv.amount} €`, 'gold');
        }
        const activeId = state.players[state.currentPlayerIndex]?.id;
        if (activeId) ctrl.triggerCoinBurst(activeId, 14);
      } else if (freshEvents.some((e) => e.type === 'auction_won')) {
        const aucEv = freshEvents.find((e) => e.type === 'auction_won');
        playAuctionWonSfx();
        triggerHaptic('success');
        if (aucEv?.tileIndex !== undefined) {
          ctrl.triggerTileCelebration(aucEv.tileIndex, '#FFD34E', true);
        }
      } else if (freshEvents.some((e) => e.type === 'property_bought' || e.type === 'trade_accepted')) {
        const buyEv = freshEvents.find((e) => e.type === 'property_bought');
        playBuyPropertySfx();
        triggerHaptic('success');
        if (buyEv?.tileIndex !== undefined) {
          ctrl.triggerTileCelebration(buyEv.tileIndex, '#2AD8A8', false);
          const boughtTile = city.tiles[buyEv.tileIndex];
          if (
            buyEv.actorId &&
            boughtTile?.group &&
            boughtTile.group !== 'rail' &&
            boughtTile.group !== 'utility' &&
            ownsFullGroup(state, city, buyEv.actorId, boughtTile.group)
          ) {
            triggerCelebrationBanner('¡GRUPO COMPLETO! ★', '¡Alquiler doble y puedes construir!', 'mint');
          }
        }
      } else if (freshEvents.some((e) => e.type === 'built')) {
        const builtEv = freshEvents.find((e) => e.type === 'built');
        const level =
          builtEv?.tileIndex !== undefined ? state.properties[builtEv.tileIndex]?.level ?? 1 : 1;
        playBuildHouseSfx(level >= 5);
        triggerHaptic('build');
        if (level >= 5) {
          triggerCelebrationBanner('¡HOTEL! 🏨', '¡Máximo alquiler!', 'gold');
        }
      } else if (freshEvents.some((e) => e.type === 'sold_building' || e.type === 'mortgaged')) {
        playSellOrMortgageSfx();
        triggerHaptic('tap');
      } else if (freshEvents.some((e) => e.type === 'sent_to_jail')) {
        playJailSfx();
        triggerHaptic('warning');
      } else if (freshEvents.some((e) => e.type === 'turn_started')) {
        playTurnPassSfx();
      } else if (plan.arrivalCash.length > 0) {
        const net = plan.arrivalCash.reduce((acc, c) => acc + c.amount, 0);
        if (net > 0) {
          playCashGainSfx();
          const activeId = state.players[state.currentPlayerIndex]?.id;
          if (activeId) ctrl.triggerCoinBurst(activeId, 8);
        } else if (net < 0) {
          playCashLossSfx();
        }
      }
    }
  }, [state, lastEvents, city, emitFloatingCash, scheduleTimer, triggerCelebrationBanner]);

  // Sync movement speed preference to 3D controller
  useEffect(() => {
    controllerRef.current?.setMoveSpeedMultiplier(userPrefs.fastMoveSpeed ? 1.5 : 1.0);
  }, [userPrefs.fastMoveSpeed]);

  // Clean up overview single-tap debounce timer on unmount
  useEffect(() => {
    return () => {
      if (overviewSingleTapTimerRef.current !== null) {
        window.clearTimeout(overviewSingleTapTimerRef.current);
      }
    };
  }, []);

  // Show brief non-blocking turn transition banner whenever turn passes to another player
  useEffect(() => {
    if (presentedState.phase === 'order_roll' || presentedState.phase === 'game_over') return;
    const key = `${presentedState.turnNumber}:${presentedState.currentPlayerIndex}`;
    if (lastTurnBannerKeyRef.current === key) return;
    lastTurnBannerKeyRef.current = key;

    const activeP = presentedState.players[presentedState.currentPlayerIndex];
    if (!activeP) return;
    const pChar = resourceManager.getCharacterById(activeP.characterId);
    setTurnBanner({ name: activeP.name, color: pChar.accent_color, isBot: activeP.isBot });
    const id = window.setTimeout(() => setTurnBanner(null), 1650);
    return () => window.clearTimeout(id);
  }, [presentedState.turnNumber, presentedState.currentPlayerIndex, presentedState.phase, presentedState.players]);

  const toggleOverview = () => {
    setOverview((prev) => {
      const next = !prev;
      playUiToggleSfx(next);
      controllerRef.current?.setOverviewMode(next);
      return next;
    });
  };

  const currentPlayer = state.players[state.currentPlayerIndex];
  const expectedActors = getExpectedActorIds(state);
  const expectedPrimaryId = expectedActors[0] ?? null;
  const expectedPrimaryPlayer = expectedPrimaryId
    ? state.players.find((p) => p.id === expectedPrimaryId) ?? null
    : null;
  const isBotTurnNow = Boolean(mode === 'offline' && expectedPrimaryPlayer?.isBot);

  const activeActorId =
    mode === 'offline'
      ? isBotTurnNow
        ? null
        : expectedActors[0] ?? currentPlayer.id
      : expectedActors.includes(localPlayerId)
        ? localPlayerId
        : null;
  const canLocalAct =
    !animating && !isBotTurnNow && activeActorId !== null && connectionStatus !== 'disconnected';

  const hudPlayer = presentedState.players[presentedState.currentPlayerIndex] ?? currentPlayer;
  const hudChar = resourceManager.getCharacterById(hudPlayer.characterId);
  const showModalOverlay =
    !animating &&
    (state.phase === 'buy_decision' ||
      state.phase === 'tax_choice' ||
      state.phase === 'bonus_chest' ||
      state.phase === 'card_roulette' ||
      state.phase === 'card_reveal' ||
      state.phase === 'auction' ||
      state.phase === 'mortgage_transfer' ||
      state.phase === 'trade_offer' ||
      state.phase === 'game_over');

  const activeCardPackKey = state.pendingCard
    ? `${state.pendingCard.deck}_${state.pendingCard.card.id}_${state.pendingCard.playerId}_${state.lastDice?.rollId ?? 0}`
    : null;

  const handleCardVisualRevealed = useCallback(() => {
    if (activeCardPackKey) {
      setRevealedPackKey(activeCardPackKey);
    }
  }, [activeCardPackKey]);

  // Automated Bot AI turn runner (offline mode)
  useEffect(() => {
    if (
      mode !== 'offline' ||
      animating ||
      menuOpen ||
      mgmtOpen ||
      !isBotTurnNow ||
      !expectedPrimaryId
    ) {
      return;
    }

    // For Luck/Community cards, wait until the pack rip + flip animation has actually shown the card face-up!
    if (state.phase === 'card_reveal' && activeCardPackKey && revealedPackKey !== activeCardPackKey) {
      return;
    }

    const cmd = decideBotCommand(state, expectedPrimaryId, city);
    if (!cmd) return;

    // Comfortable human-readable pacing for every bot card, choice, and turn action
    const delayMs =
      state.phase === 'card_reveal'
        ? 2800
        : state.phase === 'buy_decision' ||
            state.phase === 'tax_choice' ||
            state.phase === 'mortgage_transfer' ||
            state.phase === 'trade_offer'
          ? 2300
          : state.phase === 'bonus_chest'
            ? 1600
            : state.phase === 'debt'
              ? 1500
              : state.phase === 'turn_end'
                ? 1350
                : state.phase === 'auction'
                  ? 1150
                  : state.phase === 'card_roulette'
                    ? 950
                    : 1050;

    const timer = window.setTimeout(() => {
      if (animatingRef.current) return;
      onDispatch(cmd);
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    mode,
    animating,
    menuOpen,
    mgmtOpen,
    isBotTurnNow,
    expectedPrimaryId,
    activeCardPackKey,
    revealedPackKey,
    state,
    city,
    onDispatch,
  ]);

  // Optional Auto-End Turn when no actions or modals are open
  useEffect(() => {
    if (
      !userPrefs.autoEndTurn ||
      animating ||
      !canLocalAct ||
      state.phase !== 'turn_end' ||
      mgmtOpen ||
      menuOpen ||
      inspectedTileIndex !== null ||
      tradeFromPlayerId !== null ||
      !activeActorId
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      onDispatch({ type: 'end_turn', actorId: activeActorId });
    }, 950);

    return () => window.clearTimeout(timer);
  }, [
    userPrefs.autoEndTurn,
    animating,
    canLocalAct,
    state.phase,
    mgmtOpen,
    menuOpen,
    inspectedTileIndex,
    tradeFromPlayerId,
    activeActorId,
    onDispatch,
  ]);

  // Compute buildable/debt alert badge for Gestión button
  const mgmtBadge = useMemo(() => {
    const inspectPlayerId = mode === 'offline' ? currentPlayer.id : localPlayerId;
    if (state.debt && state.debt.debtorId === inspectPlayerId) {
      return { text: '!', tone: 'debt' as const };
    }
    const owned = getPlayerProperties(state, inspectPlayerId);
    const buildableCount = owned.filter(
      (p) => canBuildOnTile(state, city, inspectPlayerId, p.tileIndex).ok,
    ).length;
    if (buildableCount > 0) {
      return { text: `+🏠`, tone: 'build' as const };
    }
    return null;
  }, [mode, currentPlayer.id, localPlayerId, state, city]);

  const tryInspectTileAt = (clientX: number, clientY: number) => {
    if (animating || showModalOverlay || mgmtOpen || menuOpen || tradeFromPlayerId !== null) return;
    const hitTile = controllerRef.current?.pickTileAtClientPoint(clientX, clientY);
    if (hitTile !== null && hitTile !== undefined) {
      playUiTapSfx();
      triggerHaptic('tap');
      setInspectedTileIndex(hitTile);
    }
  };

  const handleBoardPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    boardPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pointerTravelRef.current = 0;

    if (!overview) return;

    if (boardPointersRef.current.size === 1) {
      controllerRef.current?.beginOverviewDrag();
      lastPinchDistRef.current = null;
    } else if (boardPointersRef.current.size === 2) {
      controllerRef.current?.endOverviewDrag();
      const [a, b] = Array.from(boardPointersRef.current.values());
      lastPinchDistRef.current = Math.hypot(b.x - a.x, b.y - a.y);
    }
  };

  const handleBoardPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!boardPointersRef.current.has(e.pointerId)) return;
    const prev = boardPointersRef.current.get(e.pointerId)!;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointerTravelRef.current += Math.hypot(dx, dy);
    boardPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (!overview) return;

    if (boardPointersRef.current.size === 1) {
      const h = canvasRef.current?.clientHeight || window.innerHeight;
      controllerRef.current?.panOverviewBy(dx, dy, h);
    } else if (boardPointersRef.current.size >= 2) {
      const [a, b] = Array.from(boardPointersRef.current.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (lastPinchDistRef.current && lastPinchDistRef.current > 10 && dist > 10) {
        controllerRef.current?.scaleOverviewZoom(dist / lastPinchDistRef.current);
      }
      lastPinchDistRef.current = dist;
    }
  };

  const handleBoardPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!boardPointersRef.current.has(e.pointerId)) return;
    boardPointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (boardPointersRef.current.size < 2) {
      lastPinchDistRef.current = null;
    }
    if (boardPointersRef.current.size === 0) {
      if (overview) {
        controllerRef.current?.endOverviewDrag();
        if (pointerTravelRef.current < 12) {
          const now = performance.now();
          if (now - lastTapMsRef.current < 280) {
            if (overviewSingleTapTimerRef.current !== null) {
              window.clearTimeout(overviewSingleTapTimerRef.current);
              overviewSingleTapTimerRef.current = null;
            }
            controllerRef.current?.toggleOverviewZoom();
            lastTapMsRef.current = 0;
          } else {
            lastTapMsRef.current = now;
            const cx = e.clientX;
            const cy = e.clientY;
            overviewSingleTapTimerRef.current = window.setTimeout(() => {
              overviewSingleTapTimerRef.current = null;
              tryInspectTileAt(cx, cy);
            }, 280);
          }
        }
      } else if (pointerTravelRef.current < 12) {
        tryInspectTileAt(e.clientX, e.clientY);
      }
    }
  };

  const handleBoardWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!overview) return;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    controllerRef.current?.scaleOverviewZoom(factor);
  };

  const handleRouletteFinished = useCallback(() => {
    if (state.phase === 'card_roulette' && state.pendingCard) {
      const actorId = mode === 'offline' ? state.pendingCard.playerId : localPlayerId;
      if (actorId === state.pendingCard.playerId) {
        onDispatch({ type: 'card_roulette_done', actorId });
      }
    }
  }, [state.phase, state.pendingCard, mode, localPlayerId, onDispatch]);

  const hideBottomControls =
    animating ||
    showModalOverlay ||
    mgmtOpen ||
    menuOpen ||
    inspectedTileIndex !== null ||
    tradeFromPlayerId !== null;

  // Brief contextual hint (never repeating full card prose)
  const hintText = useMemo(() => {
    if (animating) return '';
    if (overview) return 'Arrastra para mover · Toca una casilla para verla · Doble toque zoom';
    if (isBotTurnNow && expectedPrimaryPlayer) {
      return `🤖 Turno de ${expectedPrimaryPlayer.name}…`;
    }
    if (state.phase === 'order_roll' && state.orderRoll) {
      const nextId = expectedActors[0];
      const nextPlayer = state.players.find((p) => p.id === nextId);
      return `Sorteo de salida (Ronda ${state.orderRoll.round}): tira ${nextPlayer?.name ?? ''}`;
    }
    if (state.phase === 'debt' && state.debt) {
      const debtor = state.players.find((p) => p.id === state.debt!.debtorId);
      return `Deuda pendiente de ${debtor?.name}: ${state.debt.amount} €`;
    }
    if (state.phase === 'awaiting_roll') {
      if (currentPlayer.inJail) {
        return `${currentPlayer.name} está en prisión (intento ${currentPlayer.jailTurns + 1}/3)`;
      }
      return canLocalAct ? `Tu turno · Tira los dados o toca una casilla` : `Esperando a ${currentPlayer.name}…`;
    }
    if (state.phase === 'turn_end') {
      return canLocalAct ? `Gestiona propiedades o finaliza el turno` : `Turno de ${currentPlayer.name}`;
    }
    return '';
  }, [
    animating,
    overview,
    isBotTurnNow,
    expectedPrimaryPlayer,
    state.phase,
    state.orderRoll,
    state.debt,
    state.players,
    expectedActors,
    currentPlayer,
    canLocalAct,
  ]);

  const handleToggleSfx = () => {
    setSfxMutedState((prev) => {
      const next = !prev;
      setSfxMuted(next);
      return next;
    });
  };

  const handleToggleHaptics = () => {
    setHapticsOnState((prev) => {
      const next = !prev;
      setHapticsEnabled(next);
      return next;
    });
  };

  const updatePrefs = (patch: Partial<MatchUserPrefs>) => {
    setUserPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMatchUserPrefs(next);
      return next;
    });
  };

  return (
    <div className="match-root" onPointerDownCapture={unlockAudio}>
      <canvas
        ref={canvasRef}
        className={`board-canvas ${overview ? 'overview-interactive' : ''}`}
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerEnd}
        onPointerCancel={handleBoardPointerEnd}
        onWheel={handleBoardWheel}
      />

      {/* Top HUD Header (frozen during dice roll & character walk to prevent spoilers) */}
      <header className="hud-header">
        <div className="hud-top-row">
          <div
            style={{
              width: 'calc(56 * var(--u))',
              height: 'calc(56 * var(--u))',
              borderRadius: '50%',
              background: hudChar.accent_color,
              border: 'calc(4 * var(--u)) solid #FFFFFF',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'var(--font-display)',
              fontSize: 'calc(28 * var(--u))',
              color: '#FFFFFF',
              textShadow: '0 2px 0 rgba(48,36,82,0.35)',
            }}
          >
            {hudPlayer.isBot ? '🤖' : hudChar.display_name.charAt(0)}
          </div>

          <div className="hud-city-turn">
            <div className="hud-city-name">
              <span>{city.name}</span>
              {presentedState.settings.parkingPotEnabled && (
                <span className="hud-pot-pill">Bote: {presentedState.parkingPot} €</span>
              )}
              {state.settings.timeLimitMinutes > 0 && (
                <span className="hud-pot-pill" style={{ background: '#E9DBFF' }}>
                  ⏱ {formatRemainingTime(state.settings.timeLimitMinutes, state.elapsedSeconds)}
                </span>
              )}
            </div>
            <div className="hud-turn-line">
              Turno {presentedState.turnNumber} · {hudPlayer.name}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 'calc(8 * var(--u))', flexShrink: 0 }}>
            <button
              type="button"
              aria-label="Vista general del tablero"
              className={`hud-overview-btn ${overview ? 'active' : ''}`}
              onClick={toggleOverview}
            >
              <OverviewMapIcon size={28} />
            </button>
            <button
              type="button"
              aria-label="Menú y ajustes de partida"
              className={`hud-overview-btn hud-menu-btn ${menuOpen ? 'active' : ''}`}
              onClick={() => {
                playUiTapSfx();
                setMenuOpen(true);
              }}
            >
              ⚙
            </button>
          </div>
        </div>

        {/* Separated readable balances with smooth arrival transitions + compact property dots */}
        <div className="hud-balances-grid">
          {presentedState.players.map((p, idx) => {
            const pChar = resourceManager.getCharacterById(p.characterId);
            const isTurn = idx === presentedState.currentPlayerIndex && presentedState.phase !== 'order_roll';
            const pulse = cashPulse[p.id];
            const shownCash = displayedCash[p.id] ?? p.cash;
            const ownedList = getPlayerProperties(presentedState, p.id);
            return (
              <div
                key={p.id}
                className={`hud-balance-chip ${isTurn ? 'active-turn' : ''} ${p.bankrupt ? 'bankrupt' : ''}`}
                style={isTurn ? { borderColor: pChar.accent_color } : undefined}
              >
                <div className="hud-chip-top">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 'calc(6 * var(--u))', minWidth: 0 }}>
                    <span
                      style={{
                        width: 'calc(15 * var(--u))',
                        height: 'calc(15 * var(--u))',
                        borderRadius: '50%',
                        background: pChar.accent_color,
                        flexShrink: 0,
                      }}
                    />
                    <span className="hud-player-name">
                      {p.isBot ? `🤖 ${p.name}` : p.name}
                    </span>
                    {p.inJail && !p.bankrupt && (
                      <span className="hud-jail-mini" title="En prisión">
                        🔒
                      </span>
                    )}
                  </span>
                  <span
                    className={`hud-player-cash ${pulse === 'gain' ? 'cash-gain' : pulse === 'loss' ? 'cash-loss' : ''}`}
                  >
                    <span className="hud-coin-mini" aria-hidden="true">🪙</span>
                    {shownCash} €
                  </span>
                </div>

                {ownedList.length > 0 && (
                  <div className="hud-prop-dots" aria-label={`${ownedList.length} propiedades`}>
                    {ownedList.slice(0, 14).map((prop) => {
                      const tile = city.tiles[prop.tileIndex];
                      const dotColor = tile.group ? city.group_colors[tile.group] : '#8B2DF5';
                      return (
                        <span
                          key={prop.tileIndex}
                          className={`hud-prop-dot ${prop.mortgaged ? 'is-mortgaged' : ''} ${prop.level > 0 ? 'has-build' : ''}`}
                          style={{ background: dotColor }}
                        />
                      );
                    })}
                    {ownedList.length > 14 && (
                      <span className="hud-prop-more">+{ownedList.length - 14}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </header>

      {/* Brief Turn Transition Banner */}
      {turnBanner && !animating && !showModalOverlay && (
        <div className="turn-toast-banner" style={{ borderColor: turnBanner.color }}>
          <span className="turn-toast-dot" style={{ background: turnBanner.color }} />
          <span>
            {turnBanner.isBot ? `🤖 Turno de ${turnBanner.name}` : `Turno de ${turnBanner.name}`}
          </span>
        </div>
      )}

      {/* Dice Dreams Comic Celebration Splash Banner */}
      {celebrationBanner && (
        <div key={celebrationBanner.id} className={`comic-celebration-banner tone-${celebrationBanner.tone}`}>
          <div className="display-title comic-banner-title">{celebrationBanner.title}</div>
          {celebrationBanner.sub && <div className="comic-banner-sub">{celebrationBanner.sub}</div>}
        </div>
      )}

      {/* Dice Settled Toast */}
      {diceToast && (
        <div className="dice-banner">
          <div className="display-title" style={{ fontSize: 'calc(54 * var(--u))', color: '#FFD34E', textShadow: 'none' }}>
            {diceToast.d1} + {diceToast.d2} = {diceToast.sum}
          </div>
          {diceToast.isDouble && (
            <div className="display-title" style={{ fontSize: 'calc(32 * var(--u))', color: '#24CAFA', textShadow: 'none' }}>
              ¡DOBLES!
            </div>
          )}
        </div>
      )}

      {/* Arrival Outcome Banner (only shown after character reaches destination tile) */}
      {arrivalNotice && !animating && !showModalOverlay && (
        <div className={`arrival-notice-banner tone-${arrivalNotice.tone}`}>
          <div className="arrival-notice-title">{arrivalNotice.title}</div>
          <div className="arrival-notice-detail">{arrivalNotice.detail}</div>
        </div>
      )}

      {/* Dice Dreams Flying Gold Coins Arcing Up to the HUD Bank */}
      {flyingCoins.length > 0 && (
        <div className="flying-coins-layer" aria-hidden="true">
          {flyingCoins.map((c) => (
            <div
              key={c.id}
              className="flying-coin"
              style={
                {
                  width: `calc(${c.size} * var(--u))`,
                  height: `calc(${c.size} * var(--u))`,
                  animationDelay: `${c.delayMs}ms`,
                  '--spread-x': `calc(${c.spreadX} * var(--u))`,
                } as React.CSSProperties
              }
            >
              ★
            </div>
          ))}
        </div>
      )}

      {/* Floating Cash Deltas + Gold Coin Accent (deferred until tile crossing / arrival) */}
      <div className="float-cash-layer">
        {floatingCash.map((item, idx) => (
          <div
            key={item.id}
            className="float-cash-item"
            style={{
              color: item.amount >= 0 ? '#FFD34E' : '#FF7094',
              top: `calc(34% + ${idx * 52} * var(--u))`,
            }}
          >
            {item.amount >= 0 ? `🪙 ${item.label}` : item.label}
          </div>
        ))}
      </div>

      {/* Bottom Floating Actions (hidden during motion/modals) */}
      {!hideBottomControls && (
        <div className="hud-bottom-dock">
          {hintText && <div className="hud-hint-pill">{hintText}</div>}

          {/* Jail extra options */}
          {state.phase === 'awaiting_roll' && currentPlayer.inJail && canLocalAct && (
            <div className="choice-row choice-row-2">
              <button
                type="button"
                disabled={currentPlayer.cash < 50}
                className="toy-btn toy-btn-coral toy-btn-compact"
                onClick={() => onDispatch({ type: 'jail_pay', actorId: activeActorId! })}
              >
                Pagar 50 €
              </button>
              <button
                type="button"
                disabled={currentPlayer.jailCards.length === 0}
                className="toy-btn toy-btn-gold toy-btn-compact"
                onClick={() => onDispatch({ type: 'jail_use_card', actorId: activeActorId! })}
              >
                Usar pase ({currentPlayer.jailCards.length})
              </button>
            </div>
          )}

          <div className="hud-actions-row">
            {state.phase === 'order_roll' && (
              <button
                type="button"
                disabled={!canLocalAct}
                className={`toy-btn toy-btn-gold ${canLocalAct ? 'toy-btn-hero-roll' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  triggerHaptic('tap');
                  if (activeActorId) onDispatch({ type: 'roll_order', actorId: activeActorId });
                }}
              >
                <DiceIcon size={34} />
                ¡TIRA!
              </button>
            )}

            {state.phase === 'awaiting_roll' && (
              <button
                type="button"
                disabled={!canLocalAct}
                className={`toy-btn toy-btn-gold ${canLocalAct ? 'toy-btn-hero-roll' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  triggerHaptic('tap');
                  if (activeActorId) onDispatch({ type: 'roll_dice', actorId: activeActorId });
                }}
              >
                <DiceIcon size={34} />
                ¡TIRA!
              </button>
            )}

            {state.phase === 'turn_end' && (
              <button
                type="button"
                disabled={!canLocalAct}
                className="toy-btn toy-btn-purple"
                style={{ flex: 1, fontSize: 'calc(28 * var(--u))' }}
                onClick={() => {
                  triggerHaptic('tap');
                  if (activeActorId) onDispatch({ type: 'end_turn', actorId: activeActorId });
                }}
              >
                Finalizar turno
              </button>
            )}

            {state.phase === 'debt' && state.debt && (
              <button
                type="button"
                disabled={!canLocalAct}
                className="toy-btn toy-btn-coral"
                style={{ flex: 1, fontSize: 'calc(27 * var(--u))' }}
                onClick={() => {
                  playUiTapSfx();
                  setMgmtOpen(true);
                }}
              >
                Resolver deuda ({state.debt.amount} €)
              </button>
            )}

            {state.phase !== 'order_roll' && (
              <button
                type="button"
                className="toy-btn toy-btn-cyan"
                style={{
                  minWidth: 'calc(200 * var(--u))',
                  fontSize: 'calc(28 * var(--u))',
                  position: 'relative',
                }}
                onClick={() => {
                  playUiTapSfx();
                  setMgmtOpen(true);
                }}
              >
                Gestión
                {mgmtBadge && (
                  <span className={`mgmt-action-badge badge-${mgmtBadge.tone}`}>
                    {mgmtBadge.text}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Interactive Foil Booster Pack -> 3D Emerging & Flipping Card (Suerte & Comunidad) */}
      {!animating &&
        (state.phase === 'card_roulette' || state.phase === 'card_reveal') &&
        state.pendingCard &&
        activeCardPackKey && (
          <CardPackModal
            key={activeCardPackKey}
            pendingCard={state.pendingCard}
            phase={state.phase}
            canAct={canLocalAct}
            ownerName={
              state.players.find((p) => p.id === state.pendingCard!.playerId)?.name ??
              currentPlayer.name
            }
            onPackOpened={handleRouletteFinished}
            onVisualRevealed={handleCardVisualRevealed}
            onResolveCard={(choice) =>
              activeActorId && onDispatch({ type: 'resolve_card', actorId: activeActorId, choice })
            }
          />
        )}

      {/* Modular Action Card Bottom Sheets & Minigames */}
      {!animating && (
        <ActionCardSheet
          state={state}
          canAct={canLocalAct}
          onBuy={() => activeActorId && onDispatch({ type: 'buy_property', actorId: activeActorId })}
          onStartAuction={() => activeActorId && onDispatch({ type: 'start_auction', actorId: activeActorId })}
          onChooseTax={(modeChoice, tier) =>
            activeActorId &&
            onDispatch({ type: 'choose_tax', actorId: activeActorId, mode: modeChoice, tier })
          }
          onPickChest={(chestIndex) =>
            activeActorId && onDispatch({ type: 'pick_chest', actorId: activeActorId, chestIndex })
          }
          onResolveMortgageTransfer={(tileIndex, unmortgageNow) =>
            activeActorId &&
            onDispatch({
              type: 'resolve_mortgage_transfer',
              actorId: activeActorId,
              tileIndex,
              unmortgageNow,
            })
          }
          onRematch={onRematch}
          onExitGameOver={onLeave}
        />
      )}

      {/* Auction Modal */}
      {!animating && state.phase === 'auction' && (
        <AuctionModal
          state={state}
          canLocalAct={canLocalAct}
          onBid={(actorId, amount) => onDispatch({ type: 'auction_bid', actorId, amount })}
          onPass={(actorId) => onDispatch({ type: 'auction_pass', actorId })}
        />
      )}

      {/* Incoming Trade Offer Review Modal */}
      {!animating && state.phase === 'trade_offer' && (
        <TradeOfferReviewModal
          state={state}
          canRespond={canLocalAct}
          onRespond={(actorId, accept) => onDispatch({ type: 'respond_trade', actorId, accept })}
        />
      )}

      {/* Tapped 3D Tile Inspector */}
      {inspectedTileIndex !== null && !showModalOverlay && !mgmtOpen && !menuOpen && (
        <TileInspectorModal
          state={presentedState}
          tileIndex={inspectedTileIndex}
          onClose={() => setInspectedTileIndex(null)}
        />
      )}

      {/* In-Match Quick Menu (SFX, Haptics, Speed, Auto-End Turn, Activity Log, Confirm Leave) */}
      {menuOpen && (
        <MatchMenuModal
          sfxMuted={sfxMutedState}
          hapticsEnabled={hapticsOnState}
          fastMoveSpeed={userPrefs.fastMoveSpeed}
          autoEndTurn={userPrefs.autoEndTurn}
          events={presentedState.events}
          onToggleSfx={handleToggleSfx}
          onToggleHaptics={handleToggleHaptics}
          onToggleFastMove={() => updatePrefs({ fastMoveSpeed: !userPrefs.fastMoveSpeed })}
          onToggleAutoEndTurn={() => updatePrefs({ autoEndTurn: !userPrefs.autoEndTurn })}
          onClose={() => setMenuOpen(false)}
          onConfirmLeave={onLeave}
        />
      )}

      {/* Property Management Panel */}
      {mgmtOpen && (
        <ManagementPanel
          state={state}
          mode={mode}
          localPlayerId={localPlayerId}
          onClose={() => setMgmtOpen(false)}
          onOpenTrade={(fromId) => {
            setMgmtOpen(false);
            setTradeFromPlayerId(fromId);
          }}
          onBuild={(actorId, tileIndex) => onDispatch({ type: 'build_property', actorId, tileIndex })}
          onSell={(actorId, tileIndex) => onDispatch({ type: 'sell_building', actorId, tileIndex })}
          onMortgage={(actorId, tileIndex) => onDispatch({ type: 'mortgage_property', actorId, tileIndex })}
          onUnmortgage={(actorId, tileIndex) => onDispatch({ type: 'unmortgage_property', actorId, tileIndex })}
          onPayDebt={(actorId) => onDispatch({ type: 'pay_debt', actorId })}
          onDeclareBankruptcy={(actorId) => onDispatch({ type: 'declare_bankruptcy', actorId })}
        />
      )}

      {/* Trade Composer Modal */}
      {tradeFromPlayerId && (
        <TradeComposerModal
          state={state}
          fromPlayerId={tradeFromPlayerId}
          onCancel={() => setTradeFromPlayerId(null)}
          onPropose={(payload) => {
            onDispatch({
              type: 'propose_trade',
              actorId: tradeFromPlayerId,
              ...payload,
            });
            setTradeFromPlayerId(null);
          }}
        />
      )}

      {/* Network Disconnection Coherent Overlay */}
      {connectionStatus === 'disconnected' && (
        <div className="card-sheet-backdrop" style={{ justifyContent: 'center', zIndex: 60 }}>
          <div className="action-card">
            <div className="action-card-header" style={{ background: 'var(--coral)' }}>
              <h3 className="action-card-title" style={{ fontSize: 'calc(32 * var(--u))' }}>
                CONEXIÓN INTERRUMPIDA
              </h3>
            </div>
            <div className="action-card-body">
              <p style={{ margin: 0, fontWeight: 700, fontSize: 'calc(24 * var(--u))' }}>
                {errorMessage || 'Se perdió la conexión en red local.'}
              </p>
              <button type="button" className="toy-btn toy-btn-purple" onClick={onLeave}>
                Volver al inicio
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
