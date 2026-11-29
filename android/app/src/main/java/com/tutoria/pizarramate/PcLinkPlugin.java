package com.tutoria.pizarramate;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servidor HTTP mínimo dentro del teléfono para recibir imágenes y PDF desde la PC
 * (misma red Wi-Fi). La PC abre http://IP:PUERTO, escribe el PIN y sube archivos.
 */
@CapacitorPlugin(name = "PcLink")
public class PcLinkPlugin extends Plugin {

    private static final long MAX_UPLOAD = 80L * 1024 * 1024;
    private ServerSocket server;
    private ExecutorService pool;
    private String pin;
    private int port;
    private volatile long lastPing = 0;

    @PluginMethod
    public void start(PluginCall call) {
        if (server == null || server.isClosed()) {
            pin = String.format(Locale.US, "%04d", new SecureRandom().nextInt(10000));
            server = null;
            for (int p = 8642; p <= 8652 && server == null; p++) {
                try {
                    ServerSocket s = new ServerSocket();
                    s.setReuseAddress(true);
                    s.bind(new InetSocketAddress(p));
                    server = s;
                    port = p;
                } catch (IOException ignored) {
                }
            }
            if (server == null) {
                call.reject("No se pudo abrir el puerto");
                return;
            }
            pool = Executors.newCachedThreadPool();
            Thread t = new Thread(this::acceptLoop, "pclink");
            t.setDaemon(true);
            t.start();
        }
        call.resolve(info());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        shutdown();
        call.resolve(info());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(info());
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path", "");
        File f = new File(path);
        File inbox = inboxDir();
        boolean ok = false;
        try {
            if (f.getCanonicalPath().startsWith(inbox.getCanonicalPath())) ok = f.delete();
        } catch (IOException ignored) {
        }
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }

    @Override
    protected void handleOnDestroy() {
        shutdown();
    }

    private void shutdown() {
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        server = null;
        if (pool != null) pool.shutdownNow();
        pool = null;
    }

    private JSObject info() {
        JSObject r = new JSObject();
        boolean running = server != null && !server.isClosed();
        String ip = localIp();
        r.put("running", running);
        r.put("ip", ip);
        r.put("port", port);
        r.put("pin", running ? pin : "");
        r.put("url", (running && ip != null) ? "http://" + ip + ":" + port : "");
        r.put("lastPing", lastPing);
        return r;
    }

    private File inboxDir() {
        File d = new File(getContext().getFilesDir(), "inbox");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static String localIp() {
        String fallback = null;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName().toLowerCase(Locale.US);
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    if (name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap") || name.startsWith("eth")) return ip;
                    if (fallback == null) fallback = ip;
                }
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private void acceptLoop() {
        ServerSocket s = server;
        while (s != null && !s.isClosed()) {
            try {
                final Socket client = s.accept();
                ExecutorService p = pool;
                if (p != null) p.execute(() -> handle(client));
                else client.close();
            } catch (IOException e) {
                break;
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') buf.write(c);
            if (buf.size() > 16384) throw new IOException("Línea demasiado larga");
        }
        if (c == -1 && buf.size() == 0) return null;
        return buf.toString("UTF-8");
    }

    private static Map<String, String> query(String q) {
        Map<String, String> m = new HashMap<>();
        if (q == null) return m;
        for (String part : q.split("&")) {
            int i = part.indexOf('=');
            try {
                if (i > 0) m.put(URLDecoder.decode(part.substring(0, i), "UTF-8"), URLDecoder.decode(part.substring(i + 1), "UTF-8"));
            } catch (Exception ignored) {
            }
        }
        return m;
    }

    private void handle(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(60000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            String line = readLine(in);
            if (line == null) return;
            String[] parts = line.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String target = parts[1];
            String path = target;
            String qs = null;
            int qi = target.indexOf('?');
            if (qi >= 0) {
                path = target.substring(0, qi);
                qs = target.substring(qi + 1);
            }
            Map<String, String> headers = new HashMap<>();
            String h;
            while ((h = readLine(in)) != null && !h.isEmpty()) {
                int ci = h.indexOf(':');
                if (ci > 0) headers.put(h.substring(0, ci).trim().toLowerCase(Locale.US), h.substring(ci + 1).trim());
            }

            if ("GET".equals(method) && ("/".equals(path) || "/index.html".equals(path))) {
                byte[] page = readAsset("public/pc.html");
                respond(out, 200, "text/html; charset=utf-8", page);
                return;
            }
            if ("GET".equals(method) && "/ping".equals(path)) {
                if (!pinOk(query(qs).get("pin"))) {
                    respond(out, 401, "application/json", "{\"ok\":false}".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                boolean wasIdle = System.currentTimeMillis() - lastPing > 15000;
                lastPing = System.currentTimeMillis();
                if (wasIdle) {
                    JSObject ev = new JSObject();
                    ev.put("connected", true);
                    notifyListeners("pc", ev);
                }
                respond(out, 200, "application/json", "{\"ok\":true,\"app\":\"Pizarra Mate\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if ("POST".equals(method) && "/upload".equals(path)) {
                if (!pinOk(headers.get("x-pin"))) {
                    respond(out, 401, "application/json", "{\"ok\":false,\"error\":\"PIN incorrecto\"}".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                long len;
                try {
                    len = Long.parseLong(headers.getOrDefault("content-length", "-1"));
                } catch (NumberFormatException e) {
                    len = -1;
                }
                if (len <= 0 || len > MAX_UPLOAD) {
                    respond(out, 413, "application/json", "{\"ok\":false,\"error\":\"Archivo vacío o demasiado grande\"}".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                String name = "archivo";
                try {
                    name = URLDecoder.decode(headers.getOrDefault("x-name", "archivo"), "UTF-8");
                } catch (Exception ignored) {
                }
                name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
                if (name.length() > 80) name = name.substring(name.length() - 80);
                String mime = headers.getOrDefault("content-type", "application/octet-stream");
                File f = new File(inboxDir(), System.currentTimeMillis() + "_" + name);
                try (FileOutputStream fo = new FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    long left = len;
                    while (left > 0) {
                        int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                        if (n < 0) throw new IOException("Conexión cortada");
                        fo.write(buf, 0, n);
                        left -= n;
                    }
                }
                lastPing = System.currentTimeMillis();
                JSObject ev = new JSObject();
                ev.put("path", f.getAbsolutePath());
                ev.put("name", name);
                ev.put("mime", mime);
                ev.put("size", len);
                notifyListeners("received", ev);
                respond(out, 200, "application/json", "{\"ok\":true}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            respond(out, 404, "text/plain", "No encontrado".getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }

    private boolean pinOk(String p) {
        return pin != null && pin.equals(p);
    }

    private byte[] readAsset(String name) throws IOException {
        try (InputStream a = getContext().getAssets().open(name)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = a.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    private static void respond(OutputStream out, int code, String type, byte[] body) throws IOException {
        String msg = code == 200 ? "OK" : code == 401 ? "Unauthorized" : code == 404 ? "Not Found" : code == 413 ? "Payload Too Large" : "Error";
        String head = "HTTP/1.1 " + code + " " + msg + "\r\n"
            + "Content-Type: " + type + "\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }
}
