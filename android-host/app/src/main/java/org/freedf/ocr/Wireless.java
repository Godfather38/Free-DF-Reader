package org.freedf.ocr;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Map;

final class Wireless {
    final SharedPreferences prefs;
    Wireless(Context app){this(app.getSharedPreferences("wireless",Context.MODE_PRIVATE));}
    Wireless(SharedPreferences store){prefs=store;}
    boolean enrolled(){return prefs.contains("owner") && !prefs.contains("token");}
    String device(){return prefs.getString("id","");}
    static String id(JSONObject key)throws Exception{
        String canonical="{\"crv\":\"P-256\",\"kty\":\"EC\",\"x\":\""+key.getString("x")+"\",\"y\":\""+key.getString("y")+"\"}";
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(canonical.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex=new StringBuilder();
        for(int i=0;i<16;i++)hex.append(String.format(Locale.ROOT,"%02x",digest[i]&255));
        return hex.toString();
    }
    void enroll(String owner)throws Exception {
        synchronized(prefs) { enrollLocked(owner); }
    }
    private void enrollLocked(String owner)throws Exception{
        JSONObject key=new JSONObject(owner);
        if(key.has("d"))throw new IllegalArgumentException("Choose the owner's public key. Keep the private file on the owner device.");
        Commands.publicKey(key);
        String newId=id(key);
        // Re-importing the same owner key must retain consumed nonces.
        SharedPreferences.Editor e=prefs.edit();
        if(!newId.equals(device()))e.clear();
        if(!e.remove("relay").remove("token").putString("owner",key.toString()).putString("id",newId)
                .putBoolean("standby",true).putBoolean("hosting",false).commit())throw new IllegalStateException("Could not save the owner key.");
    }
    void enabled(boolean value) {
        SharedPreferences.Editor e=prefs.edit().putBoolean("standby",value);
        if(!value)e.putBoolean("hosting",false);
        if(!e.commit())throw new IllegalStateException("Could not save standby.");
    }
    boolean standby(){return prefs.getBoolean("standby",false);}
    boolean hosting(){return prefs.getBoolean("hosting",false);}
    boolean apply(JSONObject command)throws Exception{return apply(command,System.currentTimeMillis()/1000);}
    boolean apply(JSONObject command,long now)throws Exception {
        synchronized(prefs) { return applyLocked(command,now); }
    }

    private boolean applyLocked(JSONObject command,long now)throws Exception{
        if(!Commands.valid(command,device(),new JSONObject(prefs.getString("owner","{}")),now))return false;
        String nonceKey="nonce."+command.getString("nonce");
        if(prefs.contains(nonceKey))return false;
        SharedPreferences.Editor save=prefs.edit();
        for(Map.Entry<String,?> item:prefs.getAll().entrySet())
            if(item.getKey().startsWith("nonce.") && item.getValue() instanceof Long && (Long)item.getValue()<now)save.remove(item.getKey());
        save.putLong(nonceKey,command.getLong("expires"));
        String action=command.getString("action");
        if(action.equals("start")||action.equals("stop"))save.putBoolean("hosting",action.equals("start"));
        return save.commit();
    }

    private String ownerTokenKey(String header) {
        String token = Accounts.tokenFrom(header);
        return token == null ? null : "owner." + Accounts.sessionKey(token);
    }

    boolean isOwnerSession(String header) {
        synchronized(prefs) {
            String key=ownerTokenKey(header);
            return key!=null && enrolled() && device().equals(prefs.getString(key,null));
        }
    }

    JSONObject ownerLogin(JSONObject command,String registeredOrigin) throws Exception {
        synchronized(prefs) {
            if(registeredOrigin==null || registeredOrigin.isEmpty() || !registeredOrigin.equals(command.optString("origin")))return null;
            if(!"login".equals(command.optString("action")) || !applyLocked(command,System.currentTimeMillis()/1000))return null;
            String token=Accounts.newSessionToken();
            if(!prefs.edit().putString("owner."+Accounts.sessionKey(token),device()).commit())
                throw new java.io.IOException("Could not save owner session");
            return ownerDetails().put("token",token);
        }
    }

    JSONObject ownerDetails() throws org.json.JSONException {
        return new JSONObject().put("ok",true).put("role","owner").put("name","Owner")
                .put("deviceId",device()).put("expires",Accounts.WIRE_EXPIRES)
                .put("standby",standby()).put("running",hosting()).put("hosting",hosting());
    }

    DirectServer.Reply ownerSession(String method,String header)throws Exception {
        synchronized(prefs) {
            if(!isOwnerSession(header))return new DirectServer.Reply(401,"{}");
            if(method.equals("DELETE")) {
                if(!prefs.edit().remove(ownerTokenKey(header)).commit())return new DirectServer.Reply(503,"{}");
                return new DirectServer.Reply(200,"{\"ok\":true}");
            }
            return new DirectServer.Reply(200,ownerDetails().toString());
        }
    }

    boolean bearerCommand(String header,String action) {
        synchronized(prefs) {
            if(!isOwnerSession(header))return false;
            if("status".equals(action))return true;
            if(!"start".equals(action)&&!"stop".equals(action))return false;
            return prefs.edit().putBoolean("hosting","start".equals(action)).commit();
        }
    }
}
