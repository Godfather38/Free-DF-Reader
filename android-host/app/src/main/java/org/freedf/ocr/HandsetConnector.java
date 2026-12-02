package org.freedf.ocr;

import android.content.Context;
import javax.net.ssl.*;
import org.json.JSONObject;
import org.json.JSONException;
import okhttp3.*;
import java.util.concurrent.TimeUnit;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.*;

/** Supplies Android DNS and certificate trust to the pinned, unmodified Linux/ARM64 connector. */
final class HandsetConnector implements PhoneTunnel.Launcher {
    private static final int PROVISION_LIMIT = 16_384;
    private final Context context;
    HandsetConnector(Context context) { this.context = context; }

    @Override public Process start() throws IOException { return start((s,u)->{}); }
    @Override public Process start(PhoneTunnel.Progress progress) throws IOException {
        File executable = new File(context.getApplicationInfo().nativeLibraryDir, "libfreedf_tunnel.so");
        if (!executable.isFile() || !executable.canExecute()) throw new IOException("Tunnel executable unavailable");
        progress.update("Preparing Android trust roots","");
        return launch(executable, context.getFilesDir(), trustRoots(), "http://127.0.0.1:8788",progress);
    }

    // The fixture harness uses another loopback port so it never reaches an installed OCR host.
    static Process launch(File executable, File privateDirectory, File roots, String origin) throws IOException {
        return launch(executable,privateDirectory,roots,origin,(s,u)->{});
    }
    static Process launch(File executable, File privateDirectory, File roots, String origin, PhoneTunnel.Progress progress) throws IOException {
        TunnelDns dns=new TunnelDns(progress);
        List<String> args = new ArrayList<>(Arrays.asList(executable.toString(), "tunnel",
            "--no-autoupdate", "--protocol", "http2", "--metrics", "127.0.0.1:0"));
        progress.update("Resolving public tunnel edge","");
        addEdgeAddresses(args,dns);
        progress.update("Registering the public HTTPS address","");
        byte[] registration = provision(dns);
        try {
            String name = new JSONObject(new String(registration,StandardCharsets.UTF_8)).getJSONObject("result").getString("hostname");
            String address = name.startsWith("https://") ? name : "https://"+name;
            if(!PhoneTunnel.validPublicAddress(address))throw new IOException("Invalid tunnel address");
            progress.update("Connecting phone to tunnel edge",address);
        } catch(JSONException e){Arrays.fill(registration,(byte)0);throw new IOException("Invalid tunnel registration");}
        try {
            OneShot bootstrap = new OneShot(registration);
            try {
                args.addAll(Arrays.asList("--quick-service", bootstrap.baseUrl(), "--url", origin));
                ProcessBuilder builder = new ProcessBuilder(args).directory(privateDirectory).redirectErrorStream(true);
                if (roots != null) builder.environment().put("SSL_CERT_FILE", roots.getAbsolutePath());
                Process child = builder.start();
                bootstrap.serve();
                return child;
            } catch (IOException | RuntimeException error) { bootstrap.close(); throw error; }
        } finally { Arrays.fill(registration, (byte)0); }
    }

    static void addEdgeAddresses(List<String> args, TunnelDns dns) throws IOException {
        // Android's libc resolver follows Wi-Fi, VPN and private DNS; the Linux Go binary expects /etc/resolv.conf.
        List<InetAddress> edges = new ArrayList<>();
        for (String host : Arrays.asList("region1.v2.argotunnel.com","region2.v2.argotunnel.com")) {
            try {
                InetAddress[] candidates = dns.lookup(host).toArray(new InetAddress[0]);
                InetAddress selected = Arrays.stream(candidates).filter(a -> a instanceof Inet4Address).findFirst()
                    .orElse(candidates.length == 0 ? null : candidates[0]);
                if (selected != null) edges.add(selected);
            } catch (UnknownHostException ignored) { /* Another region may resolve. */ }
        }
        if (edges.isEmpty()) throw new UnknownHostException("No tunnel edge addresses");
        for (InetAddress edge : edges) {
            String ip = edge.getHostAddress();
            args.add("--edge");
            args.add((edge instanceof Inet6Address ? "["+ip+"]" : ip) + ":7844");
        }
    }

    private File trustRoots() throws IOException {
        File output = new File(context.getCacheDir(), "tunnel-system-roots.pem");
        File temp = File.createTempFile("tunnel-roots-", ".pem", context.getCacheDir());
        try {
            TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init((KeyStore)null);
            int count = 0;
            try (Writer writer = new OutputStreamWriter(new FileOutputStream(temp), StandardCharsets.US_ASCII)) {
                for (TrustManager manager : factory.getTrustManagers()) {
                    if (!(manager instanceof X509TrustManager)) continue;
                    for (X509Certificate cert : ((X509TrustManager)manager).getAcceptedIssuers()) {
                        writer.write("-----BEGIN CERTIFICATE-----\n");
                        writer.write(Base64.getMimeEncoder(64, new byte[]{10}).encodeToString(cert.getEncoded()));
                        writer.write("\n-----END CERTIFICATE-----\n");
                        count++;
                    }
                }
            }
            if (count == 0 || !temp.renameTo(output)) throw new IOException("Could not prepare Android trust roots");
            return output;
        } catch (java.security.GeneralSecurityException error) { throw new IOException("Android trust roots unavailable",error); }
        finally { if (temp.exists()) temp.delete(); }
    }

    private static byte[] provision(TunnelDns dns) throws IOException {
        // The custom resolver changes only address discovery. TLS, SNI, and hostname checks use the API hostname.
        OkHttpClient client=new OkHttpClient.Builder().dns(dns::lookup)
            .connectTimeout(6,TimeUnit.SECONDS).readTimeout(10,TimeUnit.SECONDS).callTimeout(28,TimeUnit.SECONDS)
            .followRedirects(false).followSslRedirects(false).build();
        Request request=new Request.Builder().url("https://api.trycloudflare.com/tunnel")
            .header("User-Agent","cloudflared/2026.11.2")
            .post(RequestBody.create(new byte[0],MediaType.get("application/json"))).build();
        try(Response result=client.newCall(request).execute()){
            if(!result.isSuccessful()||result.body()==null)throw new IOException("Tunnel registration unavailable");
            if(result.body().contentLength()>PROVISION_LIMIT)throw new IOException("Registration too large");
            return TunnelDns.bounded(result.body().byteStream(),PROVISION_LIMIT);
        } finally { client.connectionPool().evictAll(); }
    }

    /** Single-use loopback handoff of the upstream registration to cloudflared. No OCR traffic passes here. */
    static final class OneShot implements AutoCloseable {
        private final ServerSocket socket;
        private final String ticket = UUID.randomUUID().toString();
        private final byte[] registration;
        OneShot(byte[] response) throws IOException {
            socket = new ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"));
            registration = response.clone();
        }
        String baseUrl() { return "http://127.0.0.1:"+socket.getLocalPort()+"/"+ticket; }
        void serve() {
            Thread thread = new Thread(this::accept, "OCR tunnel bootstrap");
            thread.setDaemon(true);
            thread.start();
        }
        private void accept() {
            long deadline = System.nanoTime()+15_000_000_000L;
            try {
                while (System.nanoTime()<deadline) {
                    int remaining=(int)Math.max(1,(deadline-System.nanoTime())/1_000_000L);
                    socket.setSoTimeout(remaining);
                    try (Socket client=socket.accept()) {
                        client.setSoTimeout(Math.min(2000,remaining));
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                        InputStream input=client.getInputStream();
                        int suffix=0;
                        while(bytes.size()<8192 && suffix!=0x0d0a0d0a) {
                            int b=input.read();
                            if(b==-1) break;
                            bytes.write(b);
                            suffix=suffix<<8 | b;
                        }
                        String lines = new String(bytes.toByteArray(),StandardCharsets.US_ASCII);
                        if(suffix!=0x0d0a0d0a || !lines.startsWith("POST /"+ticket+"/tunnel HTTP/1.1\r\n")) continue;
                        OutputStream out=client.getOutputStream();
                        out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nContent-Length: "
                            +registration.length+"\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                        out.write(registration);
                        return;
                    } catch(SocketTimeoutException timeout) { /* Bound by overall deadline. */ }
                }
            } catch(IOException ignored) { /* The connector retries after bootstrap failure. */ }
            finally { close(); }
        }
        @Override public void close() {
            try { socket.close(); } catch(IOException ignored) {}
            Arrays.fill(registration,(byte)0);
        }
    }
}

