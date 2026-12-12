import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_SETTINGS } from '../src/engine';
import {
  GameSessionManager,
  LAN_GAME_PORT,
  MemoryLanHub,
  MemoryLanTransport,
} from '../src/net';

describe('Local LAN Multiplayer: Discovery, Selection, Authority, and 2-Player Sync', () => {
  it('discovers public rooms, hides private rooms, auto-advances to selection, syncs 2 players, and enforces authority', async () => {
    const hub = new MemoryLanHub();
    const hostSession = new GameSessionManager(new MemoryLanTransport(hub, '192.168.1.20'));
    const guestSession = new GameSessionManager(new MemoryLanTransport(hub, '192.168.1.21'));
    const lateSession = new GameSessionManager(new MemoryLanTransport(hub, '192.168.1.22'));

    // 1. Host opens public 2-player room
    await hostSession.hostLanRoom(
      'Gaizka',
      { ...DEFAULT_MATCH_SETTINGS, roomName: 'Tudela LAN', maxPlayers: 2, isPrivate: false },
      9999,
    );
    expect(hostSession.getSnapshot().lobby?.stage).toBe('waiting_players');

    // 2. Guest discovers public room
    await guestSession.startRoomDiscovery('tudela');
    expect(guestSession.getSnapshot().discoveredRooms).toHaveLength(1);
    expect(guestSession.getSnapshot().discoveredRooms[0].compatible).toBe(true);

    // 3. Guest joins -> lobby automatically transitions to character_select!
    await guestSession.joinLanRoom('192.168.1.20', LAN_GAME_PORT, 'Nerea', 'tudela');
    expect(hostSession.getSnapshot().lobby?.stage).toBe('character_select');
    expect(guestSession.getSnapshot().lobby?.stage).toBe('character_select');

    // 4. Late 3rd player trying to join once selection started is rejected cleanly
    await lateSession.joinLanRoom('192.168.1.20', LAN_GAME_PORT, 'Tarde', 'tudela');
    expect(lateSession.getSnapshot().lobby).toBeNull();
    expect(lateSession.getSnapshot().errorMessage).toContain('selección');

    // 5. Character selection: cannot pick already taken character; changing character resets Ready!
    const hostChar = hostSession.getSnapshot().lobby!.players[0].characterId!;
    guestSession.selectCharacter(hostChar); // Blocked because host owns it
    expect(guestSession.getSnapshot().lobby!.players[1].characterId).not.toBe(hostChar);

    hostSession.setReady(true, undefined, 9999);
    expect(hostSession.getSnapshot().lobby!.players[0].ready).toBe(true);
    hostSession.selectCharacter('kaykit_magical_girl'); // Switching character resets Ready!
    expect(hostSession.getSnapshot().lobby!.players[0].ready).toBe(false);
    expect(guestSession.getSnapshot().lobby!.players[0].ready).toBe(false);

    // 6. Both ready -> automatic match start with identical GameState!
    hostSession.setReady(true, undefined, 9999);
    guestSession.setReady(true);

    const hostState = hostSession.getSnapshot().gameState!;
    const guestState = guestSession.getSnapshot().gameState!;
    expect(hostState).not.toBeNull();
    expect(guestState).not.toBeNull();
    expect(hostState.seed).toBe(guestState.seed);
    expect(hostState.phase).toBe('order_roll');

    // 7. Spoofed actor command from guest trying to act as host is rejected!
    guestSession.sendGameCommand({ type: 'roll_order', actorId: hostSession.getSnapshot().localPlayerId! });
    expect(guestSession.getSnapshot().errorMessage).toContain('otro jugador');

    // 8. Complete order roll + first dice roll across both devices -> identical seq, positions & cash!
    let guard = 0;
    while (hostSession.getSnapshot().gameState!.phase === 'order_roll' && guard < 15) {
      const gs = hostSession.getSnapshot().gameState!;
      const nextId = gs.orderRoll!.contenders.find((id) => !gs.orderRoll!.rolls[id])!;
      if (nextId === hostSession.getSnapshot().localPlayerId) {
        hostSession.sendGameCommand({ type: 'roll_order', actorId: nextId });
      } else {
        guestSession.sendGameCommand({ type: 'roll_order', actorId: nextId });
      }
      guard++;
    }

    const activeId =
      hostSession.getSnapshot().gameState!.players[
        hostSession.getSnapshot().gameState!.currentPlayerIndex
      ].id;
    if (activeId === hostSession.getSnapshot().localPlayerId) {
      hostSession.sendGameCommand({ type: 'roll_dice', actorId: activeId });
    } else {
      guestSession.sendGameCommand({ type: 'roll_dice', actorId: activeId });
    }

    expect(hostSession.getSnapshot().gameState!.seq).toBe(guestSession.getSnapshot().gameState!.seq);
    expect(hostSession.getSnapshot().gameState!.players).toEqual(
      guestSession.getSnapshot().gameState!.players,
    );

    // 9. Disconnect leaves coherent disconnected status
    await hostSession.leaveSession();
    expect(guestSession.getSnapshot().connectionStatus).toBe('disconnected');
  });

  it('does not broadcast private rooms and reverts to waiting_players when a guest leaves before start', async () => {
    const hub = new MemoryLanHub();
    const host = new GameSessionManager(new MemoryLanTransport(hub, '192.168.1.50'));
    const guest = new GameSessionManager(new MemoryLanTransport(hub, '192.168.1.51'));

    await host.hostLanRoom('Anfitrión', {
      ...DEFAULT_MATCH_SETTINGS,
      maxPlayers: 2,
      isPrivate: true,
    });
    await guest.startRoomDiscovery('tudela');
    expect(guest.getSnapshot().discoveredRooms).toHaveLength(0); // Private room NOT broadcast

    // Direct manual IP join succeeds
    await guest.joinLanRoom('192.168.1.50', LAN_GAME_PORT, 'Invitado', 'tudela');
    expect(host.getSnapshot().lobby?.stage).toBe('character_select');
    host.setReady(true);
    expect(host.getSnapshot().lobby?.players[0].ready).toBe(true);

    // Guest leaves before match starts -> host returns to waiting_players & ready reset!
    await guest.leaveSession();
    expect(host.getSnapshot().lobby?.stage).toBe('waiting_players');
    expect(host.getSnapshot().lobby?.players[0].ready).toBe(false);
  });
});
