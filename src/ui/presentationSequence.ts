import type { GameEvent, GameState } from '../engine';

export interface MoveAnimationStep {
  playerId: string;
  fromTile: number;
  toTile: number;
  backward: boolean;
  directToJail: boolean;
}

export interface FloatingCashEntry {
  id: number;
  actorId?: string;
  amount: number;
  label: string;
}

export interface ArrivalNotice {
  id: number;
  tone: 'gain' | 'loss' | 'jail' | 'info';
  title: string;
  detail: string;
}

export interface RollPresentationPlan {
  hasDiceRoll: boolean;
  moves: MoveAnimationStep[];
  passStartCash: FloatingCashEntry[];
  arrivalCash: FloatingCashEntry[];
  arrivalNotice: ArrivalNotice | null;
}

const MODAL_PHASES = new Set<GameState['phase']>([
  'buy_decision',
  'tax_choice',
  'bonus_chest',
  'card_roulette',
  'card_reveal',
  'auction',
  'mortgage_transfer',
  'trade_offer',
  'game_over',
]);

function toFloatingCash(ev: GameEvent): FloatingCashEntry {
  const amt = ev.amount ?? 0;
  return {
    id: ev.id,
    actorId: ev.actorId,
    amount: amt,
    label: amt > 0 ? `+${amt} €` : `${amt} €`,
  };
}

/**
 * Classifies engine events produced by a command into staged visual milestones so that
 * balances, floating cash popups, and landing outcomes NEVER spoil a dice roll or walk
 * before the character actually passes Salida or arrives at the destination tile.
 */
export function buildPresentationPlan(
  nextState: GameState,
  freshEvents: GameEvent[],
  hasNewDiceRoll: boolean,
): RollPresentationPlan {
  const moves: MoveAnimationStep[] = [];
  for (const ev of freshEvents) {
    if (
      (ev.type === 'player_moved' || ev.type === 'sent_to_jail') &&
      ev.actorId !== undefined &&
      ev.fromTile !== undefined &&
      ev.toTile !== undefined &&
      ev.fromTile !== ev.toTile
    ) {
      moves.push({
        playerId: ev.actorId,
        fromTile: ev.fromTile,
        toTile: ev.toTile,
        backward: Boolean(ev.backward),
        directToJail: Boolean(ev.directToJail),
      });
    }
  }

  const passedStartEvent = freshEvents.find((ev) => ev.type === 'passed_start');
  const passStartCash: FloatingCashEntry[] = [];
  const arrivalCash: FloatingCashEntry[] = [];

  for (const ev of freshEvents) {
    if (ev.type !== 'cash_delta' || typeof ev.amount !== 'number') continue;
    const isPassStartCash =
      passedStartEvent !== undefined &&
      ev.actorId === passedStartEvent.actorId &&
      ev.amount === passedStartEvent.amount &&
      ev.id > passedStartEvent.id &&
      passStartCash.length === 0 &&
      moves.length > 0 &&
      !moves[0].backward &&
      !moves[0].directToJail;

    if (isPassStartCash) {
      passStartCash.push(toFloatingCash(ev));
    } else {
      arrivalCash.push(toFloatingCash(ev));
    }
  }

  // Only show an automatic arrival toast when no interactive modal is taking over the screen
  let arrivalNotice: ArrivalNotice | null = null;
  if (!MODAL_PHASES.has(nextState.phase) && (hasNewDiceRoll || moves.length > 0)) {
    const potWin = freshEvents.find((e) => e.type === 'parking_pot_won');
    const rentPaid = freshEvents.find((e) => e.type === 'rent_paid');
    const taxPaid = freshEvents.find((e) => e.type === 'tax_paid');
    const jailEv = freshEvents.find((e) => e.type === 'sent_to_jail');

    if (potWin) {
      arrivalNotice = {
        id: potWin.id,
        tone: 'gain',
        title: `¡Bote de Aparcamiento! +${potWin.amount ?? 0} €`,
        detail: potWin.message,
      };
    } else if (rentPaid) {
      arrivalNotice = {
        id: rentPaid.id,
        tone: 'loss',
        title: `Alquiler · -${rentPaid.amount ?? 0} €`,
        detail: rentPaid.message,
      };
    } else if (taxPaid) {
      arrivalNotice = {
        id: taxPaid.id,
        tone: 'loss',
        title: `Impuesto · -${taxPaid.amount ?? 0} €`,
        detail: taxPaid.message,
      };
    } else if (jailEv) {
      arrivalNotice = {
        id: jailEv.id,
        tone: 'jail',
        title: '¡A prisión!',
        detail: jailEv.message,
      };
    }
  }

  return {
    hasDiceRoll: hasNewDiceRoll,
    moves,
    passStartCash,
    arrivalCash,
    arrivalNotice,
  };
}

/**
 * Applies intermediate cash deltas (such as +200 € when crossing Salida mid-walk)
 * onto the frozen HUD snapshot without leaking any post-landing balance changes.
 */
export function applyCashEntriesToSnapshot(
  snapshot: GameState,
  entries: FloatingCashEntry[],
): GameState {
  if (entries.length === 0) return snapshot;
  const deltas = new Map<string, number>();
  for (const item of entries) {
    if (!item.actorId) continue;
    deltas.set(item.actorId, (deltas.get(item.actorId) ?? 0) + item.amount);
  }
  if (deltas.size === 0) return snapshot;

  return {
    ...snapshot,
    players: snapshot.players.map((p) => {
      const d = deltas.get(p.id);
      return d ? { ...p, cash: p.cash + d } : p;
    }),
  };
}
