package org.freedf.ocr;

import android.content.SharedPreferences;
import org.json.JSONObject;
import org.junit.Test;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Proxy;
import java.util.*;
import static org.junit.Assert.*;

public class HostProtocolTest {
    // State-only adapter for Android's private preference interface.
    static SharedPreferences memory(){
        Map<String,Object> values=new HashMap<>();
        return (SharedPreferences)Proxy.newProxyInstance(SharedPreferences.class.getClassLoader(),new Class<?>[]{SharedPreferences.class},(p,m,a)->{
            switch(m.getName()){
                case "contains":return values.containsKey(a[0]);
                case "getAll":return new HashMap<>(values);
                case "getLong":case "getInt":case "getBoolean":case "getString":return values.getOrDefault(a[0],a[1]);
                case "edit":
                    Map<String,Object> edits=new HashMap<>();
                    return Proxy.newProxyInstance(SharedPreferences.Editor.class.getClassLoader(),new Class<?>[]{SharedPreferences.Editor.class},(e,fn,args)->{
                        String op=fn.getName();
                        if(op.equals("clear")){values.clear();return e;}
                        if(op.equals("remove")){edits.put((String)args[0],null);return e;}
                        if(op.startsWith("put")){edits.put((String)args[0],args[1]);return e;}
                        if(op.equals("commit")||op.equals("apply")){for(String k:edits.keySet()){if(edits.get(k)==null)values.remove(k);else values.put(k,edits.get(k));}return true;}
                        throw new UnsupportedOperationException(op);
                    });
                default:throw new UnsupportedOperationException(m.getName());
            }
        });
    }
    private static String basic(String user,String password){
        return "Basic "+Base64.getEncoder().encodeToString((user+":"+password).getBytes(StandardCharsets.UTF_8));
    }
    @Test public void registrationResetRevokeAndLegacyMigration() {
        SharedPreferences prefs=memory();Accounts store=new Accounts(prefs);
        assertEquals(401,store.authenticate(null).status);
        String secret=store.issue("  André  ",false);
        prefs.edit().putString("admin.hash","synthetic-old-verifier").putString("admin.salt","synthetic-old-salt").putInt("admin.fail",2).putLong("admin.retry",10).commit();
        new Accounts(prefs);
        assertFalse(prefs.contains("admin.hash"));assertFalse(prefs.contains("admin.salt"));
        assertFalse(prefs.contains("admin.fail"));assertFalse(prefs.contains("admin.retry"));
        assertEquals(200,store.authenticate(basic("ANDRÉ",secret)).status);
        assertEquals("andré",store.authenticate(basic("ANDRÉ",secret)).reader);
        assertThrows(IllegalArgumentException.class,()->store.issue("ANDRÉ",false));
        assertFalse(prefs.getAll().toString().contains(secret));
        String replacement=store.issue("andré",true);
        assertEquals(401,store.authenticate(basic("andré",secret)).status);
        assertEquals(200,store.authenticate(basic("andré",replacement)).status);
        store.revoke("ANDRÉ");assertEquals(401,store.authenticate(basic("andré",replacement)).status);
        for(int i=0;i<25;i++)store.authenticate(basic("nobody","bad"));
        assertEquals(429,store.authenticate(basic("nobody","bad")).status);
    }
    @Test public void sessionsPersistAndRevokeWithoutSavingRawPasswordsOrTokens() throws Exception {
        SharedPreferences prefs=memory();Accounts store=new Accounts(prefs);
        String password=store.issue("Lee",false),basic=basic("Lee",password);
        String first=new JSONObject(store.signIn("GET",basic).body).getString("token");
        String second=new JSONObject(store.signIn("GET",basic).body).getString("token");
        assertNotEquals(first,second);assertFalse(prefs.getAll().toString().contains(first));
        assertFalse(prefs.getAll().toString().contains(password));
        Accounts reopened=new Accounts(prefs);
        assertEquals(200,reopened.authenticate("Bearer "+first).status);
        assertEquals(200,reopened.signIn("DELETE","Bearer "+first).status);
        assertEquals(401,reopened.authenticate("Bearer "+first).status);
        assertEquals(200,reopened.authenticate("Bearer "+second).status);
        String changed=reopened.issue("Lee",true);assertEquals(401,reopened.authenticate("Bearer "+second).status);
        List<String> tokens=new ArrayList<>();
        for(int i=0;i<13;i++)tokens.add(new JSONObject(reopened.signIn("GET",basic("Lee",changed)).body).getString("token"));
        int valid=0;for(String token:tokens)if(reopened.authenticate("Bearer "+token).status==200)valid++;
        assertEquals(tokens.size(),valid);
        reopened.revoke("Lee");for(String token:tokens)assertNotEquals(200,reopened.authenticate("Bearer "+token).status);
    }
    @Test public void olderPersistedSessionsSurviveInactivityAndAge() throws Exception {
        SharedPreferences prefs=memory();Accounts store=new Accounts(prefs);
        String password=store.issue("test",false),credential=basic("test",password);
        long now=System.currentTimeMillis()/1000,day=86400;
        for(int[] ages:new int[][]{{100,91},{366,1}}){
            String token=new JSONObject(store.signIn("GET",credential).body).getString("token");
            String key=Accounts.sessionKey(token);
            prefs.edit().putString(key,"test|"+(now-ages[0]*day)+"|"+(now-ages[1]*day)).commit();
            assertEquals(200,new Accounts(prefs).authenticate("Bearer "+token).status);
            assertTrue(prefs.contains(key));
        }
    }
    // Generated using WebCrypto subtle.sign (P-256 SHA-256). Only the public key is retained.
    private static final String DEVICE="0123456789abcdef0123456789abcdef";
    private static JSONObject key() throws Exception {
        return new JSONObject().put("kty","EC").put("crv","P-256").put("x","fTnYS_n4yQhm_gwx01eiu8Cb16fl7G4QYU6kXVRb7T8").put("y","tbhvNWLA7KKbdneM7TZ7rCLx_p0iKr-0CUIiiNYs_h8");
    }
    private static JSONObject command()throws Exception {
        return new JSONObject().put("deviceId",DEVICE).put("action","start").put("expires",1850000000L).put("nonce",DEVICE)
            .put("signature","jb1iQpBsdqZBpfNTnlu6TiavxKReWEKn_IO5xGM5BaTqNQEekyxi_8eDtSmzSg0iuwUg-9E7hXWjOFEJvwEIcg");
    }
    @Test public void webCryptoCommandsProtectActionDeviceAndDeadline() throws Exception {
        assertTrue(Commands.valid(command(),DEVICE,key(),1849999990L));
        assertFalse(Commands.valid(command().put("action","stop"),DEVICE,key(),1849999990L));
        assertFalse(Commands.valid(command(),"another device",key(),1849999990L));
        assertFalse(Commands.valid(command(),DEVICE,key(),1850000001L));
        assertFalse(Commands.valid(command(),DEVICE,key(),1849999000L));
    }
    @Test public void nonceCannotBeReplayedAfterAppRestarts() throws Exception {
        SharedPreferences prefs=memory();
        prefs.edit().putString("owner",key().toString()).putString("id",DEVICE).commit();
        Wireless host=new Wireless(prefs);
        assertTrue(host.apply(command(),1849999990L));
        assertTrue(host.hosting());
        assertFalse(new Wireless(prefs).apply(command(),1849999990L));
    }
    @Test public void enrollmentPinsOnlyPublicKeyAndUsesStableDeviceId()throws Exception{
        Wireless host=new Wireless(memory());
        assertThrows(IllegalArgumentException.class,()->host.enroll(key().put("d","do not import").toString()));
        host.enroll(key().toString());
        assertTrue(host.standby());assertFalse(host.hosting());
        assertEquals(32,host.device().length());
        assertEquals(Wireless.id(key()),host.device());
    }
}






