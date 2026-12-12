package es.tratopolis.game;

import android.content.Context;
import android.net.wifi.WifiManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Native Android LAN multiplayer transport for Tratópolis.
 * Provides UDP Wi-Fi room discovery (public rooms only) and an embedded
 * newline-delimited TCP JSON host/client channel with no external server required.
 */
@CapacitorPlugin(name = "TratoLan")
public class TratoLanPlugin extends Plugin {
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private final Map<String, ClientConnection> hostClients = new ConcurrentHashMap<>();
    private final AtomicInteger clientIdSeq = new AtomicInteger(0);

    private volatile ServerSocket serverSocket;
    private final AtomicBoolean hostRunning = new AtomicBoolean(false);
    private volatile boolean broadcastEnabled = false;
    private volatile String broadcastPayloadJson = "";
    private volatile int hostDiscoveryPort = 41234;

    private volatile DatagramSocket discoverySocket;
    private final AtomicBoolean discoveryRunning = new AtomicBoolean(false);
    private WifiManager.MulticastLock multicastLock;

    private volatile Socket clientSocket;
    private volatile BufferedWriter clientWriter;
    private final AtomicBoolean clientRunning = new AtomicBoolean(false);

    private static class ClientConnection {
        final String id;
        final Socket socket;
        final BufferedWriter writer;

        ClientConnection(String id, Socket socket, BufferedWriter writer) {
            this.id = id;
            this.socket = socket;
            this.writer = writer;
        }
    }

    @PluginMethod
    public void startHost(PluginCall call) {
        int port = call.getInt("port", 41235);
        int discoveryPort = call.getInt("discoveryPort", 41234);
        stopHostInternal();

        hostDiscoveryPort = discoveryPort;
        ioPool.execute(() -> {
            try {
                ServerSocket ss = new ServerSocket();
                ss.setReuseAddress(true);
                ss.bind(new InetSocketAddress(port));
                serverSocket = ss;
                hostRunning.set(true);

                String ip = resolveLocalWifiIpv4();
                JSObject result = new JSObject();
                result.put("hostIp", ip);
                result.put("port", port);
                call.resolve(result);

                // Broadcast loop for public rooms
                ioPool.execute(this::runBroadcastLoop);

                // Accept loop
                while (hostRunning.get() && !ss.isClosed()) {
                    try {
                        Socket accepted = ss.accept();
                        accepted.setTcpNoDelay(true);
                        String cid = "lan_" + clientIdSeq.incrementAndGet();
                        BufferedWriter writer = new BufferedWriter(
                            new OutputStreamWriter(accepted.getOutputStream(), StandardCharsets.UTF_8)
                        );
                        ClientConnection conn = new ClientConnection(cid, accepted, writer);
                        hostClients.put(cid, conn);

                        JSObject ev = new JSObject();
                        ev.put("clientId", cid);
                        notifyListeners("hostClientConnected", ev);

                        ioPool.execute(() -> readFromHostClient(conn));
                    } catch (IOException acceptErr) {
                        if (hostRunning.get()) {
                            // Continue accepting unless stopped
                        }
                    }
                }
            } catch (IOException e) {
                call.reject("No se pudo abrir el servidor LAN: " + e.getMessage());
            }
        });
    }

    private void runBroadcastLoop() {
        try (DatagramSocket udp = new DatagramSocket()) {
            udp.setBroadcast(true);
            InetAddress broadcastAddr = InetAddress.getByName("255.255.255.255");
            while (hostRunning.get()) {
                if (broadcastEnabled && broadcastPayloadJson != null && !broadcastPayloadJson.isEmpty()) {
                    byte[] bytes = broadcastPayloadJson.getBytes(StandardCharsets.UTF_8);
                    DatagramPacket pkt = new DatagramPacket(bytes, bytes.length, broadcastAddr, hostDiscoveryPort);
                    try {
                        udp.send(pkt);
                    } catch (IOException ignored) {
                        // Wi-Fi temporarily unavailable
                    }
                }
                try {
                    Thread.sleep(1200);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
        } catch (IOException ignored) {
            // Broadcast socket failed
        }
    }

    private void readFromHostClient(ClientConnection conn) {
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(conn.socket.getInputStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while (hostRunning.get() && (line = reader.readLine()) != null) {
                if (line.isEmpty()) continue;
                JSObject ev = new JSObject();
                ev.put("clientId", conn.id);
                ev.put("payloadJson", line);
                notifyListeners("hostMessage", ev);
            }
        } catch (IOException ignored) {
            // Disconnected
        } finally {
            hostClients.remove(conn.id);
            closeQuietly(conn.socket);
            JSObject ev = new JSObject();
            ev.put("clientId", conn.id);
            notifyListeners("hostClientDisconnected", ev);
        }
    }

    @PluginMethod
    public void updateBroadcast(PluginCall call) {
        broadcastEnabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        broadcastPayloadJson = call.getString("payloadJson", "");
        call.resolve();
    }

    @PluginMethod
    public void sendToClient(PluginCall call) {
        String clientId = call.getString("clientId", "");
        String payload = call.getString("payloadJson", "");
        ClientConnection conn = hostClients.get(clientId);
        if (conn != null) {
            ioPool.execute(() -> writeLine(conn.writer, payload));
        }
        call.resolve();
    }

    @PluginMethod
    public void broadcastToClients(PluginCall call) {
        String payload = call.getString("payloadJson", "");
        for (ClientConnection conn : hostClients.values()) {
            ioPool.execute(() -> writeLine(conn.writer, payload));
        }
        call.resolve();
    }

    @PluginMethod
    public void stopHost(PluginCall call) {
        stopHostInternal();
        call.resolve();
    }

    private void stopHostInternal() {
        hostRunning.set(false);
        broadcastEnabled = false;
        broadcastPayloadJson = "";
        for (ClientConnection conn : hostClients.values()) {
            closeQuietly(conn.socket);
        }
        hostClients.clear();
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {}
            serverSocket = null;
        }
    }

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        int port = call.getInt("discoveryPort", 41234);
        stopDiscoveryInternal();
        acquireMulticastLock();

        ioPool.execute(() -> {
            try {
                DatagramSocket socket = new DatagramSocket(null);
                socket.setReuseAddress(true);
                socket.setBroadcast(true);
                socket.bind(new InetSocketAddress(port));
                discoverySocket = socket;
                discoveryRunning.set(true);
                call.resolve();

                byte[] buf = new byte[4096];
                while (discoveryRunning.get() && !socket.isClosed()) {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    try {
                        socket.receive(pkt);
                        String json = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                        JSObject ev = new JSObject();
                        ev.put("hostIp", pkt.getAddress().getHostAddress());
                        ev.put("payloadJson", json);
                        notifyListeners("roomDiscovered", ev);
                    } catch (IOException ignored) {
                        if (!discoveryRunning.get()) break;
                    }
                }
            } catch (IOException e) {
                call.reject("No se pudo iniciar el descubrimiento LAN: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        stopDiscoveryInternal();
        call.resolve();
    }

    private void stopDiscoveryInternal() {
        discoveryRunning.set(false);
        if (discoverySocket != null) {
            discoverySocket.close();
            discoverySocket = null;
        }
        releaseMulticastLock();
    }

    @PluginMethod
    public void connectToHost(PluginCall call) {
        String hostIp = call.getString("hostIp", "");
        int port = call.getInt("port", 41235);
        disconnectClientInternal();

        ioPool.execute(() -> {
            try {
                Socket sock = new Socket();
                sock.connect(new InetSocketAddress(hostIp, port), 5000);
                sock.setTcpNoDelay(true);
                clientSocket = sock;
                clientWriter = new BufferedWriter(
                    new OutputStreamWriter(sock.getOutputStream(), StandardCharsets.UTF_8)
                );
                clientRunning.set(true);
                call.resolve();

                notifyListeners("clientConnected", new JSObject());

                try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while (clientRunning.get() && (line = reader.readLine()) != null) {
                        if (line.isEmpty()) continue;
                        JSObject ev = new JSObject();
                        ev.put("payloadJson", line);
                        notifyListeners("clientMessage", ev);
                    }
                }
            } catch (IOException e) {
                if (!clientRunning.get()) {
                    call.reject("No se pudo conectar con " + hostIp + ":" + port);
                    return;
                }
            } finally {
                if (clientRunning.getAndSet(false)) {
                    closeQuietly(clientSocket);
                    clientSocket = null;
                    clientWriter = null;
                    JSObject ev = new JSObject();
                    ev.put("reason", "Se perdió la conexión con el anfitrión.");
                    notifyListeners("clientDisconnected", ev);
                }
            }
        });
    }

    @PluginMethod
    public void sendToHost(PluginCall call) {
        String payload = call.getString("payloadJson", "");
        BufferedWriter writer = clientWriter;
        if (writer != null) {
            ioPool.execute(() -> writeLine(writer, payload));
        }
        call.resolve();
    }

    @PluginMethod
    public void disconnectClient(PluginCall call) {
        disconnectClientInternal();
        call.resolve();
    }

    private void disconnectClientInternal() {
        clientRunning.set(false);
        closeQuietly(clientSocket);
        clientSocket = null;
        clientWriter = null;
    }

    private void writeLine(BufferedWriter writer, String payload) {
        synchronized (writer) {
            try {
                writer.write(payload);
                writer.newLine();
                writer.flush();
            } catch (IOException ignored) {
                // Socket closed
            }
        }
    }

    private void closeQuietly(Socket socket) {
        if (socket != null) {
            try {
                socket.close();
            } catch (IOException ignored) {}
        }
    }

    private void acquireMulticastLock() {
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null && multicastLock == null) {
                multicastLock = wifi.createMulticastLock("TratoLanDiscovery");
                multicastLock.setReferenceCounted(true);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {}
    }

    private void releaseMulticastLock() {
        try {
            if (multicastLock != null && multicastLock.isHeld()) {
                multicastLock.release();
            }
            multicastLock = null;
        } catch (Exception ignored) {}
    }

    private String resolveLocalWifiIpv4() {
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        return addr.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "127.0.0.1";
    }

    @Override
    protected void handleOnDestroy() {
        stopHostInternal();
        stopDiscoveryInternal();
        disconnectClientInternal();
        super.handleOnDestroy();
    }
}
