package org.freedf.ocr;

import android.content.Context;
import java.io.*;
import java.util.Locale;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Owns one public HTTPS tunnel to the authenticated server on this handset. */
final class PhoneTunnel implements AutoCloseable {
    interface Progress { void update(String message,String verifiedUrl); }
    interface Launcher {
        Process start() throws IOException;
        default Process start(Progress progress) throws IOException { return start(); }
    }
    static boolean validPublicAddress(String url) {
        return url.matches("https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.trycloudflare\\.com") && !url.equals("https://api.trycloudflare.com");
    }
    private static final Pattern ADDRESS = Pattern.compile("\\bhttps://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\\.trycloudflare\\.com(?=[\\s/|]|$)");
    private final Launcher launcher;
    private final long retryMillis;
    private final ExecutorService runner = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();
    private Process process;
    private boolean started, closed;
    private String address = "", status = "Public tunnel stopped";
    private long lastDisconnected;
    private boolean registered;

    PhoneTunnel(Context context) { this(new HandsetConnector(context.getApplicationContext()), 2_000); }
    PhoneTunnel(Launcher launcher, long retryMillis) { this.launcher = launcher; this.retryMillis = retryMillis; }
    synchronized String address() { return address; }
    synchronized String status() { return status; }

    synchronized void start() {
        if (closed || started) return;
        started = true;
        status = "Opening public HTTPS tunnel";
        runner.execute(this::supervise);
        watchdog.scheduleWithFixedDelay(this::checkConnection, 10, 10, TimeUnit.SECONDS);
    }

    private synchronized void checkConnection() {
        if (process != null && !registered && System.nanoTime() - lastDisconnected > TimeUnit.SECONDS.toNanos(90)) {
            process.destroyForcibly();
        }
    }

    private void supervise() {
        long delay = retryMillis;
        while (!Thread.currentThread().isInterrupted()) {
            Process current = null;
            boolean wasReady = false;
            try {
                synchronized (this) {
                    if (closed) return;
                    status = "Opening public HTTPS tunnel";
                }
                String[] upstreamAddress={""};
                current = launcher.start((message,url)->{
                    synchronized(this){if(!closed){status=message;if(validPublicAddress(url))upstreamAddress[0]=url;}}
                });
                synchronized (this) {
                    if (closed) return;
                    process = current;
                    registered = false;
                    lastDisconnected = System.nanoTime();
                }
                // Parse only status lines. Never forward raw connector logs to disk or Android logcat.
                try (BufferedReader output = new BufferedReader(new InputStreamReader(current.getInputStream()))) {
                    String candidate = upstreamAddress[0], line;
                    while ((line = output.readLine()) != null) {
                        Matcher match = ADDRESS.matcher(line);
                        if (candidate.isEmpty() && line.contains("INF |") && match.find() && !match.group(1).equals("api")
                                && line.substring(match.end()).trim().equals("|")) candidate = match.group();
                        String event = line.toLowerCase(Locale.ROOT);
                        synchronized (this) {
                            if (closed || process != current) return;
                            if (event.contains("registered tunnel connection") && !event.contains("unregistered")) {
                                registered = true;
                                wasReady = true;
                            } else if (event.contains("unregistered tunnel connection") || event.contains("connection terminated")
                                    || event.contains("retrying connection") || event.contains("failed to serve tunnel connection")) {
                                if (registered) lastDisconnected = System.nanoTime();
                                registered = false;
                                address = "";
                                status = "Reconnecting public tunnel";
                            }
                            if (registered && !candidate.isEmpty()) {
                                address = candidate;
                                status = "Public HTTPS tunnel connected";
                            }
                        }
                    }
                }
            } catch (IOException | RuntimeException ignored) {
                // Status stays short and contains no registration material.
            } finally {
                if (current != null && current.isAlive()) current.destroyForcibly();
                synchronized (this) {
                    process = null;
                    registered = false;
                    address = "";
                    if (!closed) status = "Retrying public tunnel (" + status + ")";
                }
            }
            synchronized (this) { if (closed) return; }
            if (wasReady) delay = retryMillis;
            try { Thread.sleep(delay); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); return; }
            delay = Math.min(60_000, delay * 2);
        }
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        status = "Public tunnel stopped";
        address = "";
        if (process != null) process.destroyForcibly();
        runner.shutdownNow();
        watchdog.shutdownNow();
    }
}

