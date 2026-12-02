package org.freedf.ocr;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** Resolves only the three fixed infrastructure hostnames used to open this handset's tunnel. */
final class TunnelDns {
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
        "api.trycloudflare.com","region1.v2.argotunnel.com","region2.v2.argotunnel.com"));
    private static final ExecutorService SYSTEM = new ThreadPoolExecutor(0,3,45,TimeUnit.SECONDS,
        new SynchronousQueue<>(), r -> { Thread t=new Thread(r,"Tunnel DNS"); t.setDaemon(true); return t; });
    private final PhoneTunnel.Progress progress;
    TunnelDns(PhoneTunnel.Progress progress) { this.progress=progress; }

    List<InetAddress> lookup(String host) throws UnknownHostException {
        if (!HOSTS.contains(host)) throw new UnknownHostException("Unexpected tunnel host");
        Future<InetAddress[]> nativeLookup=null;
        try {
            nativeLookup=SYSTEM.submit(()->InetAddress.getAllByName(host));
            InetAddress[] result=nativeLookup.get(1200,TimeUnit.MILLISECONDS);
            if(result.length>0)return Arrays.asList(result);
        } catch(InterruptedException stopped){
            Thread.currentThread().interrupt();
            throw new UnknownHostException("Tunnel resolution stopped");
        } catch(ExecutionException | TimeoutException | RejectedExecutionException unavailable){
            // Android's resolver can be blocked for tens of seconds even though HTTPS on the same route works.
        } finally { if(nativeLookup!=null)nativeLookup.cancel(true); }
        progress.update("Resolving tunnel through encrypted DNS","");
        for(String type:new String[]{"A","AAAA"}){
            try {
                List<InetAddress> result=doh(host,type);
                if(!result.isEmpty())return result;
            } catch(IOException | JSONException unavailable) { /* Keep the error free of private network details. */ }
        }
        throw new UnknownHostException("Could not resolve tunnel service");
    }

    private static List<InetAddress> doh(String host,String type) throws IOException,JSONException {
        // The literal HTTPS endpoint uses Android certificate and hostname verification and the current VPN route.
        HttpsURLConnection connection=(HttpsURLConnection)new URL(
            "https://1.1.1.1/dns-query?name="+host+"&type="+type).openConnection();
        try {
            connection.setConnectTimeout(3500);connection.setReadTimeout(4000);
            connection.setRequestProperty("Accept","application/dns-json");
            connection.setInstanceFollowRedirects(false);
            if(connection.getResponseCode()!=200)throw new IOException("DNS service unavailable");
            byte[] json;
            try(InputStream input=connection.getInputStream()){json=bounded(input,16384);}
            JSONObject response=new JSONObject(new String(json,StandardCharsets.UTF_8));
            if(response.optInt("Status",-1)!=0)return Collections.emptyList();
            JSONArray answers=response.optJSONArray("Answer");
            List<InetAddress> ips=new ArrayList<>();
            if(answers==null)return ips;
            for(int i=0;i<answers.length();i++){
                JSONObject answer=answers.optJSONObject(i);
                if(answer==null)continue;
                byte[] bytes=addressBytes(answer.optString("data"),answer.optInt("type",-1));
                if(bytes!=null)ips.add(InetAddress.getByAddress(host,bytes));
            }
            return ips;
        } finally { connection.disconnect(); }
    }

    static byte[] addressBytes(String text,int type) throws UnknownHostException {
        if(type==1){
            String[] parts=text.split("\\.",-1);
            if(parts.length!=4)return null;
            byte[] out=new byte[4];
            for(int i=0;i<4;i++){
                if(!parts[i].matches("[0-9]{1,3}"))return null;
                int value=Integer.parseInt(parts[i]);if(value>255)return null;
                out[i]=(byte)value;
            }
            return out;
        }
        // The colon and numeric-only alphabet guarantee an IPv6 literal, never a second hostname lookup.
        if(type==28&&text.contains(":")&&text.matches("[0-9A-Fa-f:]{2,39}")){
            InetAddress ip=InetAddress.getByName(text);if(ip instanceof Inet6Address)return ip.getAddress();
        }
        return null;
    }

    static byte[] bounded(InputStream input,int limit)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] chunk=new byte[2048];int n;
        while((n=input.read(chunk))!=-1){if(out.size()+n>limit)throw new IOException("Response too large");out.write(chunk,0,n);}
        return out.toByteArray();
    }
}

