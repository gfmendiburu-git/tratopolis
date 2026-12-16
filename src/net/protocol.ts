import type { GameCommand, GameState, MatchSettings } from '../engine';

export const LAN_DISCOVERY_PORT = 41234;
export const LAN_GAME_PORT = 41235;
export const PROTOCOL_VERSION = 1;

export type LobbyStage = 'waiting_players' | 'character_select' | 'in_game';

export interface LobbyPlayer {
  id: string;
  name: string;
  isHost: boolean;
  characterId: string | null;
  ready: boolean;
  connected: boolean;
  isBot?: boolean;
}

export interface LobbyState {
  roomId: string;
  stage: LobbyStage;
  settings: MatchSettings;
  fingerprint: string;
  hostIp: string;
  port: number;
  players: LobbyPlayer[];
}

export interface DiscoveredRoom {
  roomId: string;
  roomName: string;
  hostName: string;
  hostIp: string;
  port: number;
  cityId: string;
  playerCount: number;
  maxPlayers: number;
  stage: LobbyStage;
  fingerprint: string;
  compatible: boolean;
  lastSeenMs: number;
}

export type ClientToHostMessage =
  | {
      kind: 'join_request';
      protocolVersion: number;
      fingerprint: string;
      playerName: string;
    }
  | {
      kind: 'select_character';
      characterId: string;
    }
  | {
      kind: 'set_ready';
      ready: boolean;
    }
  | {
      kind: 'leave_lobby';
    }
  | {
      kind: 'game_command';
      clientCmdId: string;
      command: GameCommand;
    };

export type HostToClientMessage =
  | {
      kind: 'join_accepted';
      playerId: string;
      lobby: LobbyState;
    }
  | {
      kind: 'join_rejected';
      code: 'ROOM_FULL' | 'SELECTION_STARTED' | 'INCOMPATIBLE_VERSION' | 'GAME_IN_PROGRESS';
      reason: string;
    }
  | {
      kind: 'lobby_state';
      lobby: LobbyState;
    }
  | {
      kind: 'match_started';
      lobby: LobbyState;
      seed: number;
      gameState: GameState;
    }
  | {
      kind: 'game_state_sync';
      seq: number;
      gameState: GameState;
      lastCommandId?: string;
    }
  | {
      kind: 'command_rejected';
      clientCmdId: string;
      code: string;
      reason: string;
    }
  | {
      kind: 'session_error';
      code: 'HOST_DISCONNECTED' | 'PEER_DISCONNECTED' | 'NETWORK_ERROR';
      reason: string;
    };

export type WireMessage = ClientToHostMessage | HostToClientMessage;
