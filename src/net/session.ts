import { computeCompatibilityFingerprint, getAssetsCatalog } from '../data';
import {
  applyCommand,
  createInitialGameState,
  type GameCommand,
  type GameEvent,
  type GameState,
  type MatchSettings,
} from '../engine';
import { saveOfflineMatch } from '../storage/offlineSave';
import {
  LAN_GAME_PORT,
  PROTOCOL_VERSION,
  type ClientToHostMessage,
  type DiscoveredRoom,
  type HostToClientMessage,
  type LobbyPlayer,
  type LobbyState,
} from './protocol';
import { createDefaultLanTransport, type LanTransport } from './transport';

export interface OfflinePlayerSlotConfig {
  name: string;
  isBot?: boolean;
}

export type SessionMode = 'idle' | 'offline' | 'lan_host' | 'lan_client';

export interface SessionSnapshot {
  mode: SessionMode;
  localPlayerId: string | null;
  offlineActiveSelectorPlayerId: string | null;
  lobby: LobbyState | null;
  gameState: GameState | null;
  lastEvents: GameEvent[];
  discoveredRooms: DiscoveredRoom[];
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'disconnected';
  errorMessage: string | null;
}

type SessionListener = (snapshot: SessionSnapshot) => void;

export class GameSessionManager {
  private transport: LanTransport;
  private listeners = new Set<SessionListener>();
  private clientSocketToPlayerId = new Map<string, string>();
  private processedCmdIds = new Set<string>();
  private cmdCounter = 0;
  private playerCounter = 0;

  private snapshot: SessionSnapshot = {
    mode: 'idle',
    localPlayerId: null,
    offlineActiveSelectorPlayerId: null,
    lobby: null,
    gameState: null,
    lastEvents: [],
    discoveredRooms: [],
    connectionStatus: 'idle',
    errorMessage: null,
  };

  constructor(transport?: LanTransport) {
    this.transport = transport ?? createDefaultLanTransport();
  }

  getSnapshot(): SessionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(partial: Partial<SessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private getDefaultCharacterForSlot(index: number): string {
    const chars = getAssetsCatalog().characters;
    return chars[index % chars.length].id;
  }

  // ---------- OFFLINE MODE (2-4 PLAYERS, HUMAN & BOT) ----------

  startOfflineLobby(settings: MatchSettings, player1Name = 'Jugador 1', player2Name = 'Jugador 2'): void {
    this.startOfflineLobbyCustom(settings, [
      { name: player1Name.trim() || 'Jugador 1', isBot: false },
      { name: player2Name.trim() || 'Jugador 2', isBot: false },
    ]);
  }

  startOfflineLobbyCustom(settings: MatchSettings, slots: OfflinePlayerSlotConfig[]): void {
    const clampedSlots = slots.slice(0, 4);
    if (clampedSlots.length < 2) {
      clampedSlots.push({ name: 'Bot Tudela', isBot: true });
    }
    const maxPlayers = Math.min(4, Math.max(2, clampedSlots.length)) as 2 | 3 | 4;
    const fingerprint = computeCompatibilityFingerprint(settings.cityId);
    const offlineSettings: MatchSettings = {
      ...settings,
      maxPlayers,
      isPrivate: true,
    };

    const chars = getAssetsCatalog().characters;
    const usedCharIds = new Set<string>();
    const players: LobbyPlayer[] = clampedSlots.map((slot, idx) => {
      let charId = this.getDefaultCharacterForSlot(idx);
      if (slot.isBot && chars.length > 4) {
        // Give bots fun varied characters spaced across the 51-character roster
        const offset = Math.floor(Math.random() * chars.length);
        for (let step = 0; step < chars.length; step++) {
          const candidate = chars[(offset + step) % chars.length].id;
          if (!usedCharIds.has(candidate)) {
            charId = candidate;
            break;
          }
        }
      }
      usedCharIds.add(charId);
      return {
        id: `p_${idx + 1}`,
        name: slot.name.trim() || (slot.isBot ? `Bot ${idx + 1}` : `Jugador ${idx + 1}`),
        isHost: idx === 0,
        characterId: charId,
        // Bots arrive ready automatically so humans only pick their own character(s)
        ready: Boolean(slot.isBot),
        connected: true,
        ...(slot.isBot ? { isBot: true } : {}),
      };
    });

    const firstHuman = players.find((p) => !p.isBot) ?? players[0];

    const lobby: LobbyState = {
      roomId: `offline_${Date.now()}`,
      stage: 'character_select',
      settings: offlineSettings,
      fingerprint,
      hostIp: 'local',
      port: 0,
      players,
    };

    this.processedCmdIds.clear();
    this.emit({
      mode: 'offline',
      localPlayerId: firstHuman.id,
      offlineActiveSelectorPlayerId: firstHuman.id,
      lobby,
      gameState: null,
      lastEvents: [],
      connectionStatus: 'connected',
      errorMessage: null,
    });
  }

  resumeOfflineMatch(savedState: GameState): void {
    const fingerprint = computeCompatibilityFingerprint(savedState.cityId);
    const players: LobbyPlayer[] = savedState.players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      isHost: idx === 0,
      characterId: p.characterId,
      ready: true,
      connected: true,
      ...(p.isBot ? { isBot: true } : {}),
    }));
    const firstHuman = players.find((p) => !p.isBot) ?? players[0];
    const lobby: LobbyState = {
      roomId: `offline_resume_${Date.now()}`,
      stage: 'in_game',
      settings: savedState.settings,
      fingerprint,
      hostIp: 'local',
      port: 0,
      players,
    };

    this.processedCmdIds.clear();
    this.emit({
      mode: 'offline',
      localPlayerId: firstHuman.id,
      offlineActiveSelectorPlayerId: firstHuman.id,
      lobby,
      gameState: savedState,
      lastEvents: [],
      connectionStatus: 'connected',
      errorMessage: null,
    });
  }

  rematchOffline(): void {
    const prev = this.snapshot.gameState;
    if (this.snapshot.mode !== 'offline' || !prev) return;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) | 0;
    const nextState = createInitialGameState(
      prev.players.map((p, idx) => ({
        id: p.id,
        name: p.name,
        characterId: p.characterId,
        isHost: idx === 0,
        ...(p.isBot ? { isBot: true } : {}),
      })),
      prev.settings,
      seed,
    );
    saveOfflineMatch(nextState);
    this.processedCmdIds.clear();
    this.emit({
      gameState: nextState,
      lastEvents: nextState.events,
      errorMessage: null,
    });
  }

  setOfflineSelectorPlayer(playerId: string): void {
    if (this.snapshot.mode !== 'offline' || !this.snapshot.lobby) return;
    if (this.snapshot.lobby.players.some((p) => p.id === playerId)) {
      this.emit({ offlineActiveSelectorPlayerId: playerId });
    }
  }

  // ---------- LAN HOST MODE ----------

  async hostLanRoom(hostName: string, settings: MatchSettings, seed?: number): Promise<void> {
    await this.leaveSession();
    this.playerCounter = 1;
    this.processedCmdIds.clear();
    this.clientSocketToPlayerId.clear();

    const fingerprint = computeCompatibilityFingerprint(settings.cityId);
    const hostPlayerId = 'p_1';
    const roomId = `room_${Date.now().toString(36)}`;

    const { hostIp, port } = await this.transport.startHost(LAN_GAME_PORT, {
      onClientConnected: () => {
        // Wait for join_request handshake
      },
      onClientDisconnected: (clientId) => {
        this.handleClientDisconnectOnHost(clientId);
      },
      onClientMessage: (clientId, msg) => {
        this.handleClientMessageOnHost(clientId, msg as ClientToHostMessage, seed);
      },
    });

    const hostPlayer: LobbyPlayer = {
      id: hostPlayerId,
      name: hostName.trim() || 'Anfitrión',
      isHost: true,
      characterId: this.getDefaultCharacterForSlot(0),
      ready: false,
      connected: true,
    };

    const lobby: LobbyState = {
      roomId,
      stage: 'waiting_players',
      settings,
      fingerprint,
      hostIp,
      port,
      players: [hostPlayer],
    };

    this.emit({
      mode: 'lan_host',
      localPlayerId: hostPlayerId,
      offlineActiveSelectorPlayerId: null,
      lobby,
      gameState: null,
      lastEvents: [],
      connectionStatus: 'connected',
      errorMessage: null,
    });

    await this.refreshHostBroadcast();
  }

  private async refreshHostBroadcast(): Promise<void> {
    const lobby = this.snapshot.lobby;
    if (this.snapshot.mode !== 'lan_host' || !lobby) return;
    if (lobby.settings.isPrivate || lobby.stage === 'in_game') {
      await this.transport.updateBroadcast(null);
      return;
    }
    const host = lobby.players.find((p) => p.isHost);
    await this.transport.updateBroadcast({
      roomId: lobby.roomId,
      roomName: lobby.settings.roomName,
      hostName: host?.name ?? 'Anfitrión',
      cityId: lobby.settings.cityId,
      playerCount: lobby.players.length,
      maxPlayers: lobby.settings.maxPlayers,
      stage: lobby.stage,
      fingerprint: lobby.fingerprint,
      port: lobby.port,
    });
  }

  private handleClientDisconnectOnHost(clientId: string): void {
    const playerId = this.clientSocketToPlayerId.get(clientId);
    this.clientSocketToPlayerId.delete(clientId);
    if (!playerId || !this.snapshot.lobby) return;

    const lobby = JSON.parse(JSON.stringify(this.snapshot.lobby)) as LobbyState;

    if (lobby.stage !== 'in_game') {
      lobby.players = lobby.players.filter((p) => p.id !== playerId);
      // Spec: if someone leaves before starting, return to waiting_players and review ready states
      lobby.stage = 'waiting_players';
      for (const p of lobby.players) {
        p.ready = false;
      }
      this.emit({ lobby });
      void this.transport.broadcastToClients({ kind: 'lobby_state', lobby });
      void this.refreshHostBroadcast();
    } else {
      const player = lobby.players.find((p) => p.id === playerId);
      if (player) player.connected = false;
      const reason = `Se perdió la conexión con ${player?.name ?? 'un jugador'}. La partida queda detenida en un estado coherente.`;
      this.emit({
        lobby,
        connectionStatus: 'disconnected',
        errorMessage: reason,
      });
      void this.transport.broadcastToClients({
        kind: 'session_error',
        code: 'PEER_DISCONNECTED',
        reason,
      });
    }
  }

  private handleClientMessageOnHost(
    clientId: string,
    msg: ClientToHostMessage,
    forcedSeed?: number,
  ): void {
    const lobby = this.snapshot.lobby;
    if (!lobby) return;

    if (msg.kind === 'join_request') {
      if (msg.protocolVersion !== PROTOCOL_VERSION || msg.fingerprint !== lobby.fingerprint) {
        void this.transport.sendToClient(clientId, {
          kind: 'join_rejected',
          code: 'INCOMPATIBLE_VERSION',
          reason: 'Versión de reglas, ciudad o catálogo incompatible con la sala.',
        });
        return;
      }
      if (lobby.stage === 'in_game') {
        void this.transport.sendToClient(clientId, {
          kind: 'join_rejected',
          code: 'GAME_IN_PROGRESS',
          reason: 'La partida ya ha comenzado.',
        });
        return;
      }
      if (lobby.stage === 'character_select') {
        void this.transport.sendToClient(clientId, {
          kind: 'join_rejected',
          code: 'SELECTION_STARTED',
          reason: 'La sala ya está completa y en selección de personajes.',
        });
        return;
      }
      if (lobby.players.length >= lobby.settings.maxPlayers) {
        void this.transport.sendToClient(clientId, {
          kind: 'join_rejected',
          code: 'ROOM_FULL',
          reason: 'La sala está llena.',
        });
        return;
      }

      this.playerCounter += 1;
      const playerId = `p_${this.playerCounter}`;
      this.clientSocketToPlayerId.set(clientId, playerId);

      const nextLobby = JSON.parse(JSON.stringify(lobby)) as LobbyState;
      const taken = new Set(nextLobby.players.map((p) => p.characterId).filter(Boolean));
      const allChars = getAssetsCatalog().characters.map((c) => c.id);
      const freeChar = allChars.find((id) => !taken.has(id)) ?? allChars[0];

      nextLobby.players.push({
        id: playerId,
        name: msg.playerName.trim() || `Jugador ${nextLobby.players.length + 1}`,
        isHost: false,
        characterId: freeChar,
        ready: false,
        connected: true,
      });

      // Automatic transition to character selection when all slots are filled!
      if (nextLobby.players.length >= nextLobby.settings.maxPlayers) {
        nextLobby.stage = 'character_select';
      }

      this.emit({ lobby: nextLobby });
      void this.transport.sendToClient(clientId, {
        kind: 'join_accepted',
        playerId,
        lobby: nextLobby,
      });
      void this.transport.broadcastToClients({ kind: 'lobby_state', lobby: nextLobby });
      void this.refreshHostBroadcast();
      return;
    }

    const mappedPlayerId = this.clientSocketToPlayerId.get(clientId);
    if (!mappedPlayerId) return;

    if (msg.kind === 'select_character') {
      this.applyCharacterSelection(mappedPlayerId, msg.characterId);
      return;
    }

    if (msg.kind === 'set_ready') {
      this.applyReadyToggle(mappedPlayerId, msg.ready, forcedSeed);
      return;
    }

    if (msg.kind === 'leave_lobby') {
      this.handleClientDisconnectOnHost(clientId);
      return;
    }

    if (msg.kind === 'game_command') {
      if (msg.command.actorId !== mappedPlayerId) {
        void this.transport.sendToClient(clientId, {
          kind: 'command_rejected',
          clientCmdId: msg.clientCmdId,
          code: 'FORBIDDEN_ACTOR',
          reason: 'No puedes enviar comandos en nombre de otro jugador.',
        });
        return;
      }
      this.executeAuthoritativeCommand(msg.command, msg.clientCmdId, clientId);
    }
  }

  // ---------- LAN DISCOVERY & CLIENT MODE ----------

  async startRoomDiscovery(cityId = 'tudela'): Promise<void> {
    const fingerprint = computeCompatibilityFingerprint(cityId);
    this.emit({ discoveredRooms: [] });
    await this.transport.startDiscovery(fingerprint, (room) => {
      const existing = this.snapshot.discoveredRooms.filter((r) => r.roomId !== room.roomId);
      this.emit({ discoveredRooms: [...existing, room] });
    });
  }

  async stopRoomDiscovery(): Promise<void> {
    await this.transport.stopDiscovery();
  }

  async joinLanRoom(
    hostIp: string,
    port: number,
    playerName: string,
    cityId = 'tudela',
  ): Promise<void> {
    await this.leaveSession();
    const fingerprint = computeCompatibilityFingerprint(cityId);
    this.emit({
      mode: 'lan_client',
      connectionStatus: 'connecting',
      errorMessage: null,
    });

    try {
      await this.transport.connectToHost(hostIp.trim(), port || LAN_GAME_PORT, {
        onConnected: () => {
          void this.transport.sendToHost({
            kind: 'join_request',
            protocolVersion: PROTOCOL_VERSION,
            fingerprint,
            playerName: playerName.trim() || 'Invitado',
          });
        },
        onDisconnected: (reason) => {
          this.emit({
            connectionStatus: 'disconnected',
            errorMessage: reason || 'Se perdió la conexión con el anfitrión.',
          });
        },
        onMessage: (rawMsg) => {
          this.handleHostMessageOnClient(rawMsg as HostToClientMessage);
        },
      });
    } catch (err) {
      this.emit({
        mode: 'idle',
        connectionStatus: 'disconnected',
        errorMessage:
          err instanceof Error ? err.message : 'No se pudo conectar con la dirección IP indicada.',
      });
    }
  }

  private handleHostMessageOnClient(msg: HostToClientMessage): void {
    switch (msg.kind) {
      case 'join_accepted':
        this.emit({
          localPlayerId: msg.playerId,
          lobby: msg.lobby,
          connectionStatus: 'connected',
          errorMessage: null,
        });
        break;
      case 'join_rejected':
        void this.transport.disconnectClient();
        this.emit({
          mode: 'idle',
          localPlayerId: null,
          lobby: null,
          connectionStatus: 'disconnected',
          errorMessage: msg.reason,
        });
        break;
      case 'lobby_state':
        this.emit({ lobby: msg.lobby });
        break;
      case 'match_started':
        this.emit({
          lobby: msg.lobby,
          gameState: msg.gameState,
          lastEvents: msg.gameState.events,
          errorMessage: null,
        });
        break;
      case 'game_state_sync': {
        const prevCounter = this.snapshot.gameState?.eventCounter ?? 0;
        const deltaEvents = msg.gameState.events.filter((e) => e.id > prevCounter);
        this.emit({
          gameState: msg.gameState,
          lastEvents: deltaEvents,
        });
        break;
      }
      case 'command_rejected':
        this.emit({ errorMessage: msg.reason });
        break;
      case 'session_error':
        this.emit({
          connectionStatus: 'disconnected',
          errorMessage: msg.reason,
        });
        break;
    }
  }

  // ---------- LOBBY ACTIONS (SHARED HOST / CLIENT / OFFLINE) ----------

  selectCharacter(characterId: string, explicitOfflinePlayerId?: string): void {
    const mode = this.snapshot.mode;
    if (mode === 'lan_client') {
      void this.transport.sendToHost({ kind: 'select_character', characterId });
      return;
    }
    const actorId =
      mode === 'offline'
        ? explicitOfflinePlayerId ?? this.snapshot.offlineActiveSelectorPlayerId ?? 'p_1'
        : this.snapshot.localPlayerId;
    if (!actorId) return;
    this.applyCharacterSelection(actorId, characterId);
  }

  setReady(ready: boolean, explicitOfflinePlayerId?: string, forcedSeed?: number): void {
    const mode = this.snapshot.mode;
    if (mode === 'lan_client') {
      void this.transport.sendToHost({ kind: 'set_ready', ready });
      return;
    }
    const actorId =
      mode === 'offline'
        ? explicitOfflinePlayerId ?? this.snapshot.offlineActiveSelectorPlayerId ?? 'p_1'
        : this.snapshot.localPlayerId;
    if (!actorId) return;
    this.applyReadyToggle(actorId, ready, forcedSeed);
  }

  private applyCharacterSelection(playerId: string, characterId: string): void {
    const lobby = this.snapshot.lobby;
    if (!lobby || lobby.stage !== 'character_select') return;

    const validChar = getAssetsCatalog().characters.some((c) => c.id === characterId);
    if (!validChar) return;

    const takenByOther = lobby.players.some(
      (p) => p.id !== playerId && p.characterId === characterId,
    );
    if (takenByOther) return;

    const nextLobby = JSON.parse(JSON.stringify(lobby)) as LobbyState;
    const player = nextLobby.players.find((p) => p.id === playerId);
    if (!player) return;

    if (player.characterId !== characterId) {
      player.characterId = characterId;
      // Spec: changing character resets Ready state!
      player.ready = false;
    }

    this.emit({ lobby: nextLobby });
    if (this.snapshot.mode === 'lan_host') {
      void this.transport.broadcastToClients({ kind: 'lobby_state', lobby: nextLobby });
    }
  }

  private applyReadyToggle(playerId: string, ready: boolean, forcedSeed?: number): void {
    const lobby = this.snapshot.lobby;
    if (!lobby || lobby.stage !== 'character_select') return;

    const nextLobby = JSON.parse(JSON.stringify(lobby)) as LobbyState;
    const player = nextLobby.players.find((p) => p.id === playerId);
    if (!player || !player.characterId) return;

    player.ready = ready;

    // In offline mode, after P1 presses Ready, switch selector automatically to P2 if P2 isn't ready yet
    let nextOfflineSelector = this.snapshot.offlineActiveSelectorPlayerId;
    if (this.snapshot.mode === 'offline' && ready) {
      const notReadyOther = nextLobby.players.find((p) => p.id !== playerId && !p.ready);
      if (notReadyOther) {
        nextOfflineSelector = notReadyOther.id;
      }
    }

    const allReady =
      nextLobby.players.length === nextLobby.settings.maxPlayers &&
      nextLobby.players.every((p) => p.ready && p.characterId !== null);

    if (allReady) {
      nextLobby.stage = 'in_game';
      const seed = forcedSeed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) | 0);
      const gameState = createInitialGameState(
        nextLobby.players.map((p) => ({
          id: p.id,
          name: p.name,
          characterId: p.characterId!,
          isHost: p.isHost,
          ...(p.isBot ? { isBot: true } : {}),
        })),
        nextLobby.settings,
        seed,
      );

      if (this.snapshot.mode === 'offline') {
        saveOfflineMatch(gameState);
      }

      this.emit({
        lobby: nextLobby,
        gameState,
        lastEvents: gameState.events,
        offlineActiveSelectorPlayerId: nextOfflineSelector,
      });

      if (this.snapshot.mode === 'lan_host') {
        void this.refreshHostBroadcast();
        void this.transport.broadcastToClients({
          kind: 'match_started',
          lobby: nextLobby,
          seed,
          gameState,
        });
      }
      return;
    }

    this.emit({
      lobby: nextLobby,
      offlineActiveSelectorPlayerId: nextOfflineSelector,
    });
    if (this.snapshot.mode === 'lan_host') {
      void this.transport.broadcastToClients({ kind: 'lobby_state', lobby: nextLobby });
    }
  }

  // ---------- IN-GAME COMMAND DISPATCH ----------

  sendGameCommand(command: GameCommand): { ok: boolean; error?: string } {
    const mode = this.snapshot.mode;
    this.cmdCounter += 1;
    const clientCmdId = `${this.snapshot.localPlayerId ?? 'local'}_${this.cmdCounter}`;

    if (mode === 'lan_client') {
      if (this.snapshot.connectionStatus !== 'connected') {
        return { ok: false, error: 'Sin conexión con el anfitrión.' };
      }
      void this.transport.sendToHost({
        kind: 'game_command',
        clientCmdId,
        command,
      });
      return { ok: true };
    }

    if (mode === 'lan_host' || mode === 'offline') {
      return this.executeAuthoritativeCommand(command, clientCmdId);
    }

    return { ok: false, error: 'No hay partida activa.' };
  }

  private executeAuthoritativeCommand(
    command: GameCommand,
    clientCmdId: string,
    originClientSocketId?: string,
  ): { ok: boolean; error?: string } {
    const current = this.snapshot.gameState;
    if (!current) {
      return { ok: false, error: 'La partida aún no ha comenzado.' };
    }
    if (this.processedCmdIds.has(clientCmdId)) {
      return { ok: false, error: 'Comando duplicado ignorado.' };
    }

    const res = applyCommand(current, command);
    if (!res.ok) {
      if (originClientSocketId) {
        void this.transport.sendToClient(originClientSocketId, {
          kind: 'command_rejected',
          clientCmdId,
          code: res.code ?? 'INVALID_COMMAND',
          reason: res.error ?? 'Acción no permitida.',
        });
      } else {
        this.emit({ errorMessage: res.error ?? 'Acción no permitida.' });
      }
      return { ok: false, error: res.error };
    }

    this.processedCmdIds.add(clientCmdId);
    if (this.snapshot.mode === 'offline') {
      saveOfflineMatch(res.state);
    }
    this.emit({
      gameState: res.state,
      lastEvents: res.newEvents,
      errorMessage: null,
    });

    if (this.snapshot.mode === 'lan_host') {
      void this.transport.broadcastToClients({
        kind: 'game_state_sync',
        seq: res.state.seq,
        gameState: res.state,
        lastCommandId: clientCmdId,
      });
    }

    return { ok: true };
  }

  clearError(): void {
    this.emit({ errorMessage: null });
  }

  async leaveSession(): Promise<void> {
    if (this.snapshot.mode === 'lan_host') {
      await this.transport.updateBroadcast(null);
      await this.transport.stopHost();
    } else if (this.snapshot.mode === 'lan_client') {
      try {
        await this.transport.sendToHost({ kind: 'leave_lobby' });
      } catch {
        // Ignore if already closed
      }
      await this.transport.disconnectClient();
    }
    await this.transport.stopDiscovery();
    this.clientSocketToPlayerId.clear();
    this.processedCmdIds.clear();
    this.emit({
      mode: 'idle',
      localPlayerId: null,
      offlineActiveSelectorPlayerId: null,
      lobby: null,
      gameState: null,
      lastEvents: [],
      connectionStatus: 'idle',
      errorMessage: null,
    });
  }
}
