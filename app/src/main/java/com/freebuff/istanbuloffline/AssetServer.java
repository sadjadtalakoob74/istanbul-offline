package com.freebuff.istanbuloffline;

import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Serves the app's bundled assets over a private loopback HTTP server.
 * Supports byte ranges (needed by the PMTiles map reader) and the gzip
 * Content-Encoding used by the compressed JSON data files.
 */
final class AssetServer {
    private final AssetManager assets;
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private Thread acceptThread;
    private volatile boolean running;

    AssetServer(AssetManager assets) {
        this.assets = assets;
    }

    void start() throws IOException {
        // Browser storage belongs to one address, so keep the same port to remember settings such as the theme.
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        try {
            serverSocket = new ServerSocket(47831, 96, loopback);
        } catch (IOException busy) {
            serverSocket = new ServerSocket(0, 96, loopback);
        }
        pool = Executors.newCachedThreadPool();
        running = true;
        acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "istanbul-asset-server");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    int getPort() {
        return serverSocket == null ? 0 : serverSocket.getLocalPort();
    }

    void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {
        }
        if (pool != null) pool.shutdownNow();
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket client = serverSocket.accept();
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        handle(client);
                    }
                });
            } catch (IOException e) {
                if (!running) break;
            } catch (RuntimeException e) {
                if (!running) break;
            }
        }
    }

    private void handle(Socket client) {
        try {
            client.setSoTimeout(15000);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream(), 8192);
            String headers = readHeaders(in);
            if (headers == null || headers.isEmpty()) return;
            String[] lines = headers.split("\r\n");
            String[] requestLine = lines[0].split(" ");
            if (requestLine.length < 2) {
                writeError(client.getOutputStream(), 400, "Bad request");
                return;
            }
            String method = requestLine[0];
            boolean headOnly = "HEAD".equals(method);
            if (!headOnly && !"GET".equals(method)) {
                writeError(client.getOutputStream(), 405, "Method not allowed");
                return;
            }

            String target = requestLine[1];
            int cut = target.indexOf('?');
            if (cut >= 0) target = target.substring(0, cut);
            cut = target.indexOf('#');
            if (cut >= 0) target = target.substring(0, cut);
            String path;
            try {
                path = URLDecoder.decode(target, "UTF-8");
            } catch (Exception e) {
                path = target;
            }
            while (path.startsWith("/")) path = path.substring(1);
            if (path.isEmpty() || path.endsWith("/")) path = path + "index.html";
            if (path.contains("..") || path.indexOf('\\') >= 0 || path.indexOf('\0') >= 0) {
                writeError(client.getOutputStream(), 403, "Forbidden");
                return;
            }

            boolean exists = true;
            try {
                InputStream probe = assets.open(path, AssetManager.ACCESS_STREAMING);
                probe.close();
            } catch (IOException e) {
                exists = false;
            }
            if (!exists) {
                writeError(client.getOutputStream(), 404, "Not found");
                return;
            }

            String rangeHeader = null;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0 && lines[i].substring(0, colon).trim().equalsIgnoreCase("Range")) {
                    rangeHeader = lines[i].substring(colon + 1).trim();
                    break;
                }
            }

            String contentType = contentTypeFor(path);
            String contentEncoding = path.toLowerCase(Locale.US).endsWith(".gz") ? "gzip" : null;

            // Assets we disabled compression for (the PMTiles archive) expose their length through openFd.
            long total = -1;
            try {
                AssetFileDescriptor fd = assets.openFd(path);
                total = fd.getLength();
                fd.close();
            } catch (IOException ignored) {
                total = -1;
            }

            OutputStream out = client.getOutputStream();
            if (total < 0) {
                // Small compressed asset: load it, then answer a full or partial request from memory.
                byte[] data = readAsset(path);
                if (data == null) {
                    writeError(out, 404, "Not found");
                    return;
                }
                long[] span = parseRange(rangeHeader, data.length);
                if (span == null) {
                    writeRangeNotSatisfiable(out, data.length);
                    return;
                }
                int start = (int) span[0], end = (int) span[1];
                boolean partial = rangeHeader != null;
                StringBuilder h = new StringBuilder();
                h.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
                h.append("Content-Type: ").append(contentType).append("\r\n");
                if (contentEncoding != null) h.append("Content-Encoding: ").append(contentEncoding).append("\r\n");
                h.append("Content-Length: ").append(end - start + 1).append("\r\n");
                h.append("Accept-Ranges: bytes\r\n");
                if (partial) h.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(data.length).append("\r\n");
                h.append("Cache-Control: no-store\r\n");
                h.append("Connection: close\r\n\r\n");
                out.write(h.toString().getBytes("US-ASCII"));
                if (!headOnly) out.write(data, start, end - start + 1);
                out.flush();
                return;
            }

            long[] span = parseRange(rangeHeader, total);
            if (span == null) {
                writeRangeNotSatisfiable(out, total);
                return;
            }
            long start = span[0], end = span[1];
            boolean partial = rangeHeader != null;
            StringBuilder h = new StringBuilder();
            h.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            h.append("Content-Type: ").append(contentType).append("\r\n");
            if (contentEncoding != null) h.append("Content-Encoding: ").append(contentEncoding).append("\r\n");
            h.append("Content-Length: ").append(end - start + 1).append("\r\n");
            h.append("Accept-Ranges: bytes\r\n");
            if (partial) h.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(total).append("\r\n");
            h.append("Cache-Control: no-store\r\n");
            h.append("Connection: close\r\n\r\n");
            out.write(h.toString().getBytes("US-ASCII"));
            if (!headOnly) {
                InputStream stream = assets.open(path, AssetManager.ACCESS_STREAMING);
                try {
                    skipFully(stream, start);
                    copyExactly(stream, out, end - start + 1);
                } finally {
                    stream.close();
                }
            }
            out.flush();
        } catch (Exception ignored) {
            // A dropped connection is normal while the map reads tiles.
        } finally {
            try {
                client.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static String readHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(1024);
        int state = 0, b;
        while ((b = in.read()) != -1) {
            buf.write(b);
            if (buf.size() > 65536) return null;
            if (state == 0 && b == '\r') state = 1;
            else if (state == 1 && b == '\n') state = 2;
            else if (state == 2 && b == '\r') state = 3;
            else if (state == 3 && b == '\n') break;
            else state = (b == '\r') ? 1 : 0;
        }
        if (buf.size() == 0) return null;
        return buf.toString("ISO-8859-1");
    }

    /** Returns {start, end} inclusive, or null when the range cannot be satisfied. rangeHeader may be null. */
    private static long[] parseRange(String rangeHeader, long size) {
        if (size <= 0) return new long[]{0, -1};
        if (rangeHeader == null) return new long[]{0, size - 1};
        String v = rangeHeader.trim();
        if (!v.toLowerCase(Locale.US).startsWith("bytes=")) return new long[]{0, size - 1};
        v = v.substring(6).trim();
        int comma = v.indexOf(',');
        if (comma >= 0) v = v.substring(0, comma).trim();
        int dash = v.indexOf('-');
        if (dash < 0) return null;
        String a = v.substring(0, dash).trim();
        String b = v.substring(dash + 1).trim();
        try {
            long start, end;
            if (a.isEmpty()) {
                long suffix = Long.parseLong(b);
                if (suffix <= 0) return null;
                start = Math.max(0, size - suffix);
                end = size - 1;
            } else {
                start = Long.parseLong(a);
                end = b.isEmpty() ? size - 1 : Long.parseLong(b);
            }
            if (start < 0 || start >= size) return null;
            if (end >= size) end = size - 1;
            if (end < start) return null;
            return new long[]{start, end};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private byte[] readAsset(String path) {
        InputStream in = null;
        try {
            in = assets.open(path);
            ByteArrayOutputStream out = new ByteArrayOutputStream(16384);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (IOException e) {
            return null;
        } finally {
            try {
                if (in != null) in.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static void skipFully(InputStream in, long bytes) throws IOException {
        long left = bytes;
        while (left > 0) {
            long skipped = in.skip(left);
            if (skipped <= 0) {
                if (in.read() == -1) break;
                skipped = 1;
            }
            left -= skipped;
        }
    }

    private static void copyExactly(InputStream in, OutputStream out, long count) throws IOException {
        byte[] buf = new byte[65536];
        long left = count;
        while (left > 0) {
            int want = (int) Math.min(buf.length, left);
            int n = in.read(buf, 0, want);
            if (n <= 0) break;
            out.write(buf, 0, n);
            left -= n;
        }
    }

    private static void writeError(OutputStream out, int code, String message) throws IOException {
        byte[] body = message.getBytes("UTF-8");
        String head = "HTTP/1.1 " + code + " " + message + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes("US-ASCII"));
        out.write(body);
        out.flush();
    }

    private static void writeRangeNotSatisfiable(OutputStream out, long size) throws IOException {
        String head = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + size + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes("US-ASCII"));
        out.flush();
    }

    private static String contentTypeFor(String path) {
        String p = path.toLowerCase(Locale.US);
        String ext;
        if (p.endsWith(".json.gz")) return "application/json; charset=utf-8";
        int slash = p.lastIndexOf('/');
        int dot = p.lastIndexOf('.');
        ext = (dot > slash) ? p.substring(dot + 1) : "";
        if (ext.equals("html") || ext.equals("htm")) return "text/html; charset=utf-8";
        if (ext.equals("css")) return "text/css; charset=utf-8";
        if (ext.equals("js") || ext.equals("mjs")) return "application/javascript; charset=utf-8";
        if (ext.equals("json") || ext.equals("geojson")) return "application/json; charset=utf-8";
        if (ext.equals("pbf")) return "application/x-protobuf";
        if (ext.equals("png")) return "image/png";
        if (ext.equals("jpg") || ext.equals("jpeg")) return "image/jpeg";
        if (ext.equals("webp")) return "image/webp";
        if (ext.equals("svg")) return "image/svg+xml";
        if (ext.equals("woff2")) return "font/woff2";
        if (ext.equals("woff")) return "font/woff";
        if (ext.equals("gz")) return "application/octet-stream";
        return "application/octet-stream";
    }
}
