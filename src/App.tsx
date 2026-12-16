import React, { useEffect, useMemo, useState } from 'react';
import { resourceManager } from './assets';
import type { MatchSettings } from './engine';
import {
  GameSessionManager,
  type OfflinePlayerSlotConfig,
  type SessionSnapshot,
} from './net';
import { initImmersiveDisplay } from './platform/display';
import { loadSavedOfflineMatch, type SavedOfflineMatch } from './storage/offlineSave';
import { CreateMatchScreen } from './ui/screens/CreateMatchScreen';
import { HomeScreen } from './ui/screens/HomeScreen';
import { JoinMatchScreen } from './ui/screens/JoinMatchScreen';
import { LobbyScreen } from './ui/screens/LobbyScreen';
import { MatchScreen } from './ui/screens/MatchScreen';

type ScreenRoute = 'home' | 'create_lan' | 'create_offline' | 'join_lan';

export const App: React.FC = () => {
  const session = useMemo(() => new GameSessionManager(), []);
  const [snap, setSnap] = useState<SessionSnapshot>(() => session.getSnapshot());
  const [route, setRoute] = useState<ScreenRoute>('home');
  const [savedOffline, setSavedOffline] = useState<SavedOfflineMatch | null>(() =>
    loadSavedOfflineMatch(),
  );

  useEffect(() => {
    const unsub = session.subscribe(setSnap);
    void resourceManager.loadOptionalCustomManifest();

    let cleanupDisplay: (() => void) | null = null;
    void initImmersiveDisplay(() => {
      // CSS vars --u and --safe-* updated live on :root
    }).then((cleanup) => {
      cleanupDisplay = cleanup;
    });

    return () => {
      unsub();
      cleanupDisplay?.();
    };
  }, [session]);

  const handleLeaveToHome = () => {
    void session.leaveSession();
    setSavedOffline(loadSavedOfflineMatch());
    setRoute('home');
  };

  // Active Match Screen
  if (snap.gameState && snap.mode !== 'idle') {
    return (
      <MatchScreen
        state={snap.gameState}
        lastEvents={snap.lastEvents}
        mode={snap.mode}
        localPlayerId={snap.localPlayerId ?? snap.gameState.players[0].id}
        connectionStatus={snap.connectionStatus}
        errorMessage={snap.errorMessage}
        onDispatch={(cmd) => {
          session.sendGameCommand(cmd);
        }}
        onRematch={snap.mode === 'offline' ? () => session.rematchOffline() : undefined}
        onLeave={handleLeaveToHome}
      />
    );
  }

  // Active Lobby / Character Select Screen
  if (snap.lobby && snap.mode !== 'idle') {
    const activeSelectorId =
      snap.mode === 'offline'
        ? snap.offlineActiveSelectorPlayerId ?? snap.lobby.players[0].id
        : snap.localPlayerId ?? snap.lobby.players[0].id;

    return (
      <LobbyScreen
        lobby={snap.lobby}
        mode={snap.mode}
        activePlayerId={activeSelectorId}
        onSelectCharacter={(charId) => session.selectCharacter(charId)}
        onToggleReady={(ready) => session.setReady(ready)}
        onSwitchOfflinePlayer={
          snap.mode === 'offline'
            ? (playerId) => session.setOfflineSelectorPlayer(playerId)
            : undefined
        }
        onLeave={handleLeaveToHome}
      />
    );
  }

  // Create LAN Match
  if (route === 'create_lan') {
    return (
      <CreateMatchScreen
        offlineMode={false}
        onBack={() => setRoute('home')}
        onSubmit={(hostName: string, settings: MatchSettings) => {
          void session.hostLanRoom(hostName, settings);
        }}
      />
    );
  }

  // Create Offline Match (2-4 players, Human / Bot AI)
  if (route === 'create_offline') {
    return (
      <CreateMatchScreen
        offlineMode
        onBack={() => setRoute('home')}
        onSubmit={(
          p1Name: string,
          settings: MatchSettings,
          offlineSlots?: OfflinePlayerSlotConfig[],
        ) => {
          if (offlineSlots && offlineSlots.length >= 2) {
            session.startOfflineLobbyCustom(settings, offlineSlots);
          } else {
            session.startOfflineLobby(settings, p1Name, 'Jugador 2');
          }
        }}
      />
    );
  }

  // Join LAN Match
  if (route === 'join_lan') {
    return (
      <JoinMatchScreen
        discoveredRooms={snap.discoveredRooms}
        errorMessage={snap.errorMessage}
        connecting={snap.connectionStatus === 'connecting'}
        onBack={() => {
          session.clearError();
          setRoute('home');
        }}
        onStartDiscovery={() => {
          void session.startRoomDiscovery('tudela');
        }}
        onStopDiscovery={() => {
          void session.stopRoomDiscovery();
        }}
        onJoin={(ip, port, playerName) => {
          void session.joinLanRoom(ip, port, playerName, 'tudela');
        }}
      />
    );
  }

  return (
    <HomeScreen
      savedMatch={savedOffline}
      onResumeOffline={
        savedOffline
          ? () => {
              session.resumeOfflineMatch(savedOffline.gameState);
            }
          : undefined
      }
      onCreateMatch={() => setRoute('create_lan')}
      onJoinMatch={() => setRoute('join_lan')}
      onOfflineTest={() => setRoute('create_offline')}
    />
  );
};
