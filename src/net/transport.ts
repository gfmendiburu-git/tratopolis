import { registerPlugin, Capacitor } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import {
  LAN_DISCOVERY_PORT,
  LAN_GAME_PORT,
  type DiscoveredRoom,
  type WireMessage,
} from './protocol';

export interface LanTransportHostCallbacks {
  onClientConnected: (clientId: string) => void;
  onClientDisconnected: (clientId: string) => void;
  onClientMessage: (clientId: string, msg: WireMessage) => void;
}

export interface LanTransportClientCallbacks {
  onConnected: () => void;
  onDisconnected: (reason: string) => void;
  onMessage: (msg: WireMessage) => void;
}

export interface RoomBroadcastPayload {
  roomId: string;
  roomName: string;
  hostName: string;
  cityId: string;
  playerCount: number;
  maxPlayers: number;
  stage: string;
  fingerprint: string;
  port: number;
}

export interface LanTransport {
  readonly isNative: boolean;
  startHost(port: number, callbacks: LanTransportHostCallbacks): Promise<{ hostIp: string; port: number }>;
  updateBroadcast(payload: RoomBroadcastPayload | null): Promise<void>;
  sendToClient(clientId: string, msg: WireMessage): Promise<void>;
  broadcastToClients(msg: WireMessage): Promise<void>;
  stopHost(): Promise<void>;

  startDiscovery(
    localFingerprint: string,
    onRoom: (room: DiscoveredRoom) => void,
  ): Promise<void>;
  stopDiscovery(): Promise<void>;

  connectToHost(
    hostIp: string,
    port: number,
    callbacks: LanTransportClientCallbacks,
  ): Promise<void>;
  sendToHost(msg: WireMessage): Promise<void>;
  disconnectClient(): Promise<void>;
}

interface TratoLanNativePlugin {
  startHost(options: { port: number; discoveryPort: number }): Promise<{ hostIp: string; port: number }>;
  updateBroadcast(options: { enabled: boolean; payloadJson: string }): Promise<void>;
  sendToClient(options: { clientId: string; payloadJson: string }): Promise<void>;
  broadcastToClients(options: { payloadJson: string }): Promise<void>;
  stopHost(): Promise<void>;
  startDiscovery(options: { discoveryPort: number }): Promise<void>;
  stopDiscovery(): Promise<void>;
  connectToHost(options: { hostIp: string; port: number }): Promise<void>;
  sendToHost(options: { payloadJson: string }): Promise<void>;
  disconnectClient(): Promise<void>;
  addListener(eventName: string, listenerFunc: (event: Record<string, unknown>) => void): Promise<PluginListenerHandle>;
}

const TratoLanNative = registerPlugin<TratoLanNativePlugin>('TratoLan');

export class CapacitorLanTransport implements LanTransport {
  readonly isNative = true;
  private handles: PluginListenerHandle[] = [];

  private async clearHandles(): Promise<void> {
    for (const h of this.handles) {
      try {
        await h.remove();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.handles = [];
  }

  async startHost(
    port: number,
    callbacks: LanTransportHostCallbacks,
  ): Promise<{ hostIp: string; port: number }> {
    await this.clearHandles();
    this.handles.push(
      await TratoLanNative.addListener('hostClientConnected', (ev) => {
        callbacks.onClientConnected(String(ev.clientId ?? ''));
      }),
      await TratoLanNative.addListener('hostClientDisconnected', (ev) => {
        callbacks.onClientDisconnected(String(ev.clientId ?? ''));
      }),
      await TratoLanNative.addListener('hostMessage', (ev) => {
        try {
          const msg = JSON.parse(String(ev.payloadJson ?? '{}')) as WireMessage;
          callbacks.onClientMessage(String(ev.clientId ?? ''), msg);
        } catch {
          // Ignore malformed JSON
        }
      }),
    );
    return TratoLanNative.startHost({ port, discoveryPort: LAN_DISCOVERY_PORT });
  }

  async updateBroadcast(payload: RoomBroadcastPayload | null): Promise<void> {
    await TratoLanNative.updateBroadcast({
      enabled: payload !== null,
      payloadJson: payload ? JSON.stringify(payload) : '',
    });
  }

  async sendToClient(clientId: string, msg: WireMessage): Promise<void> {
    await TratoLanNative.sendToClient({ clientId, payloadJson: JSON.stringify(msg) });
  }

  async broadcastToClients(msg: WireMessage): Promise<void> {
    await TratoLanNative.broadcastToClients({ payloadJson: JSON.stringify(msg) });
  }

  async stopHost(): Promise<void> {
    await TratoLanNative.stopHost();
    await this.clearHandles();
  }

  async startDiscovery(
    localFingerprint: string,
    onRoom: (room: DiscoveredRoom) => void,
  ): Promise<void> {
    this.handles.push(
      await TratoLanNative.addListener('roomDiscovered', (ev) => {
        try {
          const data = JSON.parse(String(ev.payloadJson ?? '{}')) as RoomBroadcastPayload;
          const hostIp = String(ev.hostIp ?? '127.0.0.1');
          onRoom({
            roomId: data.roomId,
            roomName: data.roomName,
            hostName: data.hostName,
            hostIp,
            port: data.port || LAN_GAME_PORT,
            cityId: data.cityId,
            playerCount: data.playerCount,
            maxPlayers: data.maxPlayers,
            stage: data.stage as DiscoveredRoom['stage'],
            fingerprint: data.fingerprint,
            compatible: data.fingerprint === localFingerprint,
            lastSeenMs: Date.now(),
          });
        } catch {
          // Ignore invalid broadcast packet
        }
      }),
    );
    await TratoLanNative.startDiscovery({ discoveryPort: LAN_DISCOVERY_PORT });
  }

  async stopDiscovery(): Promise<void> {
    await TratoLanNative.stopDiscovery();
  }

  async connectToHost(
    hostIp: string,
    port: number,
    callbacks: LanTransportClientCallbacks,
  ): Promise<void> {
    await this.clearHandles();
    this.handles.push(
      await TratoLanNative.addListener('clientConnected', () => {
        callbacks.onConnected();
      }),
      await TratoLanNative.addListener('clientDisconnected', (ev) => {
        callbacks.onDisconnected(String(ev.reason ?? 'Conexión perdida con el anfitrión.'));
      }),
      await TratoLanNative.addListener('clientMessage', (ev) => {
        try {
          const msg = JSON.parse(String(ev.payloadJson ?? '{}')) as WireMessage;
          callbacks.onMessage(msg);
        } catch {
          // Ignore malformed message
        }
      }),
    );
    await TratoLanNative.connectToHost({ hostIp, port });
  }

  async sendToHost(msg: WireMessage): Promise<void> {
    await TratoLanNative.sendToHost({ payloadJson: JSON.stringify(msg) });
  }

  async disconnectClient(): Promise<void> {
    await TratoLanNative.disconnectClient();
    await this.clearHandles();
  }
}

/**
 * In-memory LAN hub used for deterministic unit/integration tests and browser-only previews.
 * Mirrors exact host/client discovery, private rooms, manual IP connection, and disconnects.
 */
interface MemoryHostRecord {
  hostIp: string;
  port: number;
  callbacks: LanTransportHostCallbacks;
  broadcast: RoomBroadcastPayload | null;
  clients: Map<string, LanTransportClientCallbacks>;
}

export class MemoryLanHub {
  private hosts = new Map<string, MemoryHostRecord>();
  private discoverers = new Set<{
    localFingerprint: string;
    onRoom: (room: DiscoveredRoom) => void;
  }>();
  private clientCounter = 0;

  registerHost(hostIp: string, port: number, callbacks: LanTransportHostCallbacks): MemoryHostRecord {
    const key = `${hostIp}:${port}`;
    const record: MemoryHostRecord = {
      hostIp,
      port,
      callbacks,
      broadcast: null,
      clients: new Map(),
    };
    this.hosts.set(key, record);
    return record;
  }

  unregisterHost(hostIp: string, port: number): void {
    const key = `${hostIp}:${port}`;
    const record = this.hosts.get(key);
    if (!record) return;
    for (const cb of record.clients.values()) {
      cb.onDisconnected('El anfitrión cerró la sala.');
    }
    record.clients.clear();
    this.hosts.delete(key);
  }

  updateBroadcast(hostIp: string, port: number, payload: RoomBroadcastPayload | null): void {
    const key = `${hostIp}:${port}`;
    const record = this.hosts.get(key);
    if (!record) return;
    record.broadcast = payload;
    if (payload) {
      for (const d of this.discoverers) {
        d.onRoom(this.toDiscovered(record.hostIp, payload, d.localFingerprint));
      }
    }
  }

  private toDiscovered(
    hostIp: string,
    payload: RoomBroadcastPayload,
    localFingerprint: string,
  ): DiscoveredRoom {
    return {
      roomId: payload.roomId,
      roomName: payload.roomName,
      hostName: payload.hostName,
      hostIp,
      port: payload.port,
      cityId: payload.cityId,
      playerCount: payload.playerCount,
      maxPlayers: payload.maxPlayers,
      stage: payload.stage as DiscoveredRoom['stage'],
      fingerprint: payload.fingerprint,
      compatible: payload.fingerprint === localFingerprint,
      lastSeenMs: Date.now(),
    };
  }

  addDiscoverer(localFingerprint: string, onRoom: (room: DiscoveredRoom) => void): () => void {
    const entry = { localFingerprint, onRoom };
    this.discoverers.add(entry);
    for (const host of this.hosts.values()) {
      if (host.broadcast) {
        onRoom(this.toDiscovered(host.hostIp, host.broadcast, localFingerprint));
      }
    }
    return () => {
      this.discoverers.delete(entry);
    };
  }

  connect(
    hostIp: string,
    port: number,
    callbacks: LanTransportClientCallbacks,
  ): { clientId: string; host: MemoryHostRecord } {
    const key = `${hostIp}:${port}`;
    const host = this.hosts.get(key);
    if (!host) {
      throw new Error(`No se encontró ninguna sala en ${hostIp}:${port}`);
    }
    this.clientCounter += 1;
    const clientId = `mem_client_${this.clientCounter}`;
    host.clients.set(clientId, callbacks);
    host.callbacks.onClientConnected(clientId);
    return { clientId, host };
  }
}

export class MemoryLanTransport implements LanTransport {
  readonly isNative = false;
  private hostIp: string;
  private hostPort = LAN_GAME_PORT;
  private hostRecord: MemoryHostRecord | null = null;
  private clientConn: { clientId: string; host: MemoryHostRecord } | null = null;
  private stopDiscoverFn: (() => void) | null = null;

  constructor(
    private hub: MemoryLanHub,
    hostIp = '192.168.1.10',
  ) {
    this.hostIp = hostIp;
  }

  async startHost(
    port: number,
    callbacks: LanTransportHostCallbacks,
  ): Promise<{ hostIp: string; port: number }> {
    this.hostPort = port;
    this.hostRecord = this.hub.registerHost(this.hostIp, port, callbacks);
    return { hostIp: this.hostIp, port };
  }

  async updateBroadcast(payload: RoomBroadcastPayload | null): Promise<void> {
    this.hub.updateBroadcast(this.hostIp, this.hostPort, payload);
  }

  async sendToClient(clientId: string, msg: WireMessage): Promise<void> {
    const cb = this.hostRecord?.clients.get(clientId);
    if (cb) {
      cb.onMessage(JSON.parse(JSON.stringify(msg)) as WireMessage);
    }
  }

  async broadcastToClients(msg: WireMessage): Promise<void> {
    if (!this.hostRecord) return;
    const cloned = JSON.stringify(msg);
    for (const cb of this.hostRecord.clients.values()) {
      cb.onMessage(JSON.parse(cloned) as WireMessage);
    }
  }

  async stopHost(): Promise<void> {
    if (this.hostRecord) {
      this.hub.unregisterHost(this.hostIp, this.hostPort);
      this.hostRecord = null;
    }
  }

  async startDiscovery(
    localFingerprint: string,
    onRoom: (room: DiscoveredRoom) => void,
  ): Promise<void> {
    this.stopDiscoverFn?.();
    this.stopDiscoverFn = this.hub.addDiscoverer(localFingerprint, onRoom);
  }

  async stopDiscovery(): Promise<void> {
    this.stopDiscoverFn?.();
    this.stopDiscoverFn = null;
  }

  async connectToHost(
    hostIp: string,
    port: number,
    callbacks: LanTransportClientCallbacks,
  ): Promise<void> {
    this.clientConn = this.hub.connect(hostIp, port, callbacks);
    callbacks.onConnected();
  }

  async sendToHost(msg: WireMessage): Promise<void> {
    if (!this.clientConn) throw new Error('Sin conexión con el anfitrión.');
    this.clientConn.host.callbacks.onClientMessage(
      this.clientConn.clientId,
      JSON.parse(JSON.stringify(msg)) as WireMessage,
    );
  }

  async disconnectClient(): Promise<void> {
    if (!this.clientConn) return;
    const { clientId, host } = this.clientConn;
    this.clientConn = null;
    host.clients.delete(clientId);
    host.callbacks.onClientDisconnected(clientId);
  }
}

const defaultMemoryHub = new MemoryLanHub();

export function createDefaultLanTransport(): LanTransport {
  if (Capacitor.isNativePlatform()) {
    return new CapacitorLanTransport();
  }
  return new MemoryLanTransport(defaultMemoryHub, '127.0.0.1');
}
