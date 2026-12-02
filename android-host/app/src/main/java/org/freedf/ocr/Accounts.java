package org.freedf.ocr;

import android.content.Context;
import android.content.SharedPreferences;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.text.Normalizer;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

final class Accounts {
    private static final int ROUNDS = 210000;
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
    Accounts(SharedPreferences data) { this.data=data; }
    private static String base64(byte[] bytes) { return java.util.Base64.getEncoder().encodeToString(bytes); }
    private static byte[] random(int size) { byte[] bytes=new byte[size]; RANDOM.nextBytes(bytes); return bytes; }
    private static String readerKey(String name) { return "reader." + name; }
    static String name(String text) {
        if (text == null) throw new IllegalArgumentException("Enter the reader's name.");
        String value=Normalizer.normalize(text.trim(),Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        if (!value.matches("[\\p{L}\\p{N}][\\p{L}\\p{N} ._'-]{0,47}") || value.equals("admin") || value.equals("administrator"))
            throw new IllegalArgumentException("Use a reader name of 1–48 letters, digits, spaces or simple punctuation. Admin is reserved.");
        return value;
    }
    private static byte[] derive(char[] value,byte[] salt) {
        PBEKeySpec key=new PBEKeySpec(value,salt,ROUNDS,256);
        try { return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(key).getEncoded(); }
        catch (GeneralSecurityException ex) { throw new IllegalStateException("Password protection is unavailable",ex); }
        finally { key.clearPassword(); }
    }
    synchronized boolean ready() { return data.contains("admin.hash"); }
    synchronized void createAdmin(char[] password) {
        if (ready()) throw new IllegalStateException("The admin password is already set.");
        if (password.length < 12 || password.length > 256) throw new IllegalArgumentException("Use 12–256 characters for the admin password.");
        byte[] salt=random(16);
        byte[] hash=derive(password,salt);
        if (!data.edit().putString("admin.salt",base64(salt)).putString("admin.hash",base64(hash)).commit())
            throw new IllegalStateException("Could not save the admin password.");
    }
    synchronized boolean unlock(char[] password) {
        if (!ready()) return false;
        long now=System.currentTimeMillis();
        if (now < data.getLong("admin.retry",0)) throw new IllegalStateException("Too many attempts. Try again shortly.");
        if (password.length == 0 || password.length > 256) return false;
        byte[] salt=java.util.Base64.getDecoder().decode(data.getString("admin.salt",""));
        boolean ok=MessageDigest.isEqual(derive(password,salt),java.util.Base64.getDecoder().decode(data.getString("admin.hash","")));
        SharedPreferences.Editor update=data.edit();
        if (ok) update.remove("admin.fail").remove("admin.retry");
        else {
            int n=Math.min(12,data.getInt("admin.fail",0)+1);
            update.putInt("admin.fail",n);
            if (n>=5) update.putLong("admin.retry",now+Math.min(60000,2000L<<(n-5)));
        }
        if (!update.commit()) throw new IllegalStateException("Could not record sign-in.");
        return ok;
    }
    synchronized List<String> readers() {
        ArrayList<String> users=new ArrayList<>();
        for (String key:data.getAll().keySet()) if (key.startsWith("reader.")) users.add(key.substring(7));
        Collections.sort(users); return users;
    }
    private static byte[] readerHash(byte[] salt,String password) {
        // Reader secrets are generated with 192 random bits. Human-chosen admin passwords use PBKDF2.
        try { MessageDigest sha=MessageDigest.getInstance("SHA-256"); sha.update(salt); return sha.digest(password.getBytes(StandardCharsets.UTF_8)); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    synchronized String issue(String input,boolean reset) {
        if (!ready()) throw new IllegalStateException("Set the admin password first.");
        String user=name(input),key=readerKey(user);
        boolean exists=data.contains(key);
        if (reset != exists) throw new IllegalArgumentException(exists ? "That name is registered already." : "Reader no longer exists.");
        byte[] salt=random(16);
        String password=java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(random(24));
        if (!data.edit().putString(key,base64(salt)+"."+base64(readerHash(salt,password))).commit())
            throw new IllegalStateException("Could not save this reader.");
        return password;
    }
    synchronized void revoke(String input) {
        if (!data.edit().remove(readerKey(name(input))).commit()) throw new IllegalStateException("Could not revoke this reader.");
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



