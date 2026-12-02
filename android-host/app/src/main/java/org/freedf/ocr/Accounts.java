package org.freedf.ocr;

import android.content.Context;
import android.content.SharedPreferences;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.text.Normalizer;
import java.util.*;



final class Accounts {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static Accounts instance;

    private final SharedPreferences data;
    private final ArrayDeque<Long> failedReaders = new ArrayDeque<>();

    static synchronized Accounts get(Context context) {
        if (instance == null) instance = new Accounts(context.getApplicationContext());
        return instance;
    }
    private Accounts(Context context) {

        this(context.getSharedPreferences("accounts",Context.MODE_PRIVATE));
    }
    Accounts(SharedPreferences data) {
        this.data=data;
        if(data.contains("admin.hash")||data.contains("admin.salt")||data.contains("admin.retry")||data.contains("admin.fail")){
            if(!data.edit().remove("admin.hash").remove("admin.salt").remove("admin.retry").remove("admin.fail").commit())
                throw new IllegalStateException("Could not update local registration settings.");
        }
    }
    private static String base64(byte[] bytes) { return java.util.Base64.getEncoder().encodeToString(bytes); }
    private static byte[] random(int size) { byte[] bytes=new byte[size]; RANDOM.nextBytes(bytes); return bytes; }
    private static String readerKey(String name) { return "reader." + name; }
    static String name(String text) {
        if (text == null) throw new IllegalArgumentException("Enter the reader's name.");
        String value=Normalizer.normalize(text.trim(),Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        if (!value.matches("[\\p{L}\\p{N}][\\p{L}\\p{N} ._'-]{0,47}"))
            throw new IllegalArgumentException("Use a reader name of 1–48 letters, digits, spaces or simple punctuation.");
        return value;
    }
    synchronized List<String> readers() {
        ArrayList<String> users=new ArrayList<>();
        for (String key:data.getAll().keySet()) if (key.startsWith("reader.")) users.add(key.substring(7));
        Collections.sort(users); return users;
    }
    private static byte[] readerHash(byte[] salt,String password) {
        // Reader secrets are generated with 192 random bits. Only the generated secret verifier is stored.
        try { MessageDigest sha=MessageDigest.getInstance("SHA-256"); sha.update(salt); return sha.digest(password.getBytes(StandardCharsets.UTF_8)); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    synchronized String issue(String input,boolean reset) {

        String user=name(input),key=readerKey(user);
        boolean exists=data.contains(key);
        if (reset != exists) throw new IllegalArgumentException(exists ? "That name is registered already." : "Reader no longer exists.");
        byte[] salt=random(16);
        String password=java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(random(24));
        SharedPreferences.Editor save=data.edit();
        if(reset)removeSessions(save,user);
        if (!save.putString(key,base64(salt)+"."+base64(readerHash(salt,password))).commit())
            throw new IllegalStateException("Could not save this reader.");
        return password;
    }
    synchronized void revoke(String input) {
        String user=name(input);
        SharedPreferences.Editor save=data.edit().remove(readerKey(user));
        removeSessions(save,user);
        if(!save.commit())throw new IllegalStateException("Could not revoke this reader.");
    }
    private static final long DAY=86400, MAX_AGE=365*DAY, MAX_IDLE=90*DAY;
    private static final int SESSION_LIMIT=12;
    private static final class Session {
        final String key,user;final long created,seen;
        Session(String key,String data) {
            String[] fields=data.split("\\|",3);
            this.key=key;user=fields[0];created=Long.parseLong(fields[1]);seen=Long.parseLong(fields[2]);
        }
        long expires(){return Math.min(created+MAX_AGE,seen+MAX_IDLE);}
    }
    private static long seconds(){return System.currentTimeMillis()/1000;}
    private static String sessionKey(String token) {
        try {
            byte[] hash=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
            return "session."+Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        }catch(NoSuchAlgorithmException impossible){throw new AssertionError(impossible);}
    }
    private static String tokenFrom(String header) {
        if(header==null || !header.regionMatches(true,0,"Bearer ",0,7) || header.length()!=50)return null;
        String token=header.substring(7);
        return token.matches("[A-Za-z0-9_-]{43}") ? token : null;
    }
    private void removeSessions(SharedPreferences.Editor edit,String name){
        for(Map.Entry<String,?> e:data.getAll().entrySet())
            if(e.getKey().startsWith("session.") && e.getValue() instanceof String && ((String)e.getValue()).startsWith(name+"|"))edit.remove(e.getKey());
    }
    private Session session(String token,long now){
        String key=sessionKey(token);String stored=data.getString(key,null);
        if(stored==null)return null;
        Session record=new Session(key,stored);
        if(record.expires()<=now || !data.contains(readerKey(record.user))){data.edit().remove(key).apply();return null;}
        if(now-record.seen>=DAY){
            String refreshed=record.user+"|"+record.created+"|"+now;
            data.edit().putString(key,refreshed).apply();
            return new Session(key,refreshed);
        }
        return record;
    }
    synchronized DirectServer.Reply signIn(String method,String header){
        Auth login=authenticate(header);
        if(login.status!=200)return new DirectServer.Reply(login.status,"{\"error\":\"sign in required\"}");
        long now=seconds();String token=tokenFrom(header);
        try{
            if(method.equals("DELETE")){
                if(token==null)return new DirectServer.Reply(401,"{}");
                if(!data.edit().remove(sessionKey(token)).commit())return new DirectServer.Reply(503,"{}");
                return new DirectServer.Reply(200,"{\"ok\":true}");
            }
            org.json.JSONObject response=new org.json.JSONObject().put("ok",true);
            long expires;
            if(token!=null){
                Session stored=session(token,now);
                if(stored==null)return new DirectServer.Reply(401,"{}");
                expires=stored.expires();
            }else{
                SharedPreferences.Editor save=data.edit();
                List<Session> active=new ArrayList<>();
                for(Map.Entry<String,?> e:data.getAll().entrySet()){
                    if(!e.getKey().startsWith("session."))continue;
                    Session old=new Session(e.getKey(),(String)e.getValue());
                    if(old.expires()<=now)save.remove(old.key);
                    else if(old.user.equals(login.reader))active.add(old);
                }
                active.sort(Comparator.comparingLong(v->v.seen));
                for(int i=0;i<=active.size()-SESSION_LIMIT;i++)save.remove(active.get(i).key);
                String fresh=Base64.getUrlEncoder().withoutPadding().encodeToString(random(32));
                if(!save.putString(sessionKey(fresh),login.reader+"|"+now+"|"+now).commit())return new DirectServer.Reply(503,"{}");
                response.put("token",fresh);expires=now+MAX_IDLE;
            }
            return new DirectServer.Reply(200,response.put("expires",expires).toString());
        }catch(org.json.JSONException impossible){throw new AssertionError(impossible);}
    }
    static final class Auth {
        final String reader;
        final int status;
        Auth(String reader,int status) { this.reader=reader; this.status=status; }
    }
    synchronized Auth authenticate(String header) {
        // Missing credentials are ordinary first visits; only supplied invalid credentials count against the burst limit.
        if (header==null || header.isEmpty()) return new Auth(null,401);
        long now=java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime());
        while (!failedReaders.isEmpty() && now-failedReaders.peekFirst()>=10000) failedReaders.removeFirst();
        try {
            String bearer=tokenFrom(header);
            if(bearer!=null){
                Session existing=session(bearer,seconds());
                if(existing!=null)return new Auth(existing.user,200);
            }
            if (header.length()<=1024 && header.regionMatches(true,0,"Basic ",0,6)) {
                String decoded=new String(java.util.Base64.getDecoder().decode(header.substring(6)),StandardCharsets.UTF_8);
                int colon=decoded.indexOf(':');
                if (colon>0) {
                    String user=name(decoded.substring(0,colon));
                    String stored=data.getString(readerKey(user),null);
                    if (stored!=null) {
                        String[] parts=stored.split("\\.",2);
                        byte[] actual=readerHash(java.util.Base64.getDecoder().decode(parts[0]),decoded.substring(colon+1));
                        if (MessageDigest.isEqual(actual,java.util.Base64.getDecoder().decode(parts[1]))) return new Auth(user,200);
                    }
                }
            }
        } catch (IllegalArgumentException malformed) { /* Generic credential response. */ }
        if (failedReaders.size()>=20) return new Auth(null,429);
        failedReaders.addLast(now); return new Auth(null,401);
    }
}






