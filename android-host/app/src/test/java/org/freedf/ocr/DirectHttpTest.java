package org.freedf.ocr;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.*;

public class DirectHttpTest {
    private static String url64(byte[] data){return Base64.getUrlEncoder().withoutPadding().encodeToString(data);}
    private static byte[] coord(java.math.BigInteger integer){
        byte[] source=integer.toByteArray(),dest=new byte[32];
        int n=Math.min(source.length,dest.length);
        System.arraycopy(source,source.length-n,dest,dest.length-n,n);return dest;
    }
    private static JSONObject sign(KeyPair pair,String id,String action)throws Exception{
        return sign(pair,id,action,"login".equals(action)?"https://phone.example":null);
    }
    private static JSONObject sign(KeyPair pair,String id,String action,String origin)throws Exception{
        long expires=System.currentTimeMillis()/1000+60;
        byte[] bytes=new byte[24];new SecureRandom().nextBytes(bytes);String nonce=url64(bytes);
        String data="freedf-control-v1\n"+id+"\n"+action+"\n"+expires+"\n"+nonce;
        if(origin!=null)data+="\n"+origin;
        Signature sig=Signature.getInstance("SHA256withECDSAinP1363Format");
        sig.initSign(pair.getPrivate());sig.update(data.getBytes(StandardCharsets.UTF_8));
        return new JSONObject().put("deviceId",id).put("action",action).put("expires",expires).put("nonce",nonce).put("origin",origin).put("signature",url64(sig.sign()));
    }
    private static final class Response{
        final int code;final String body;
        Response(int code,String body){this.code=code;this.body=body;}
    }
    private static Response send(int port,String path,String method,byte[] bytes,String credential,boolean chunked)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL("http://127.0.0.1:"+port+path).openConnection();
        try{
            c.setConnectTimeout(3000);c.setReadTimeout(3000);c.setRequestMethod(method);
            if(credential!=null)c.setRequestProperty("Authorization",credential);
            if(bytes!=null){c.setDoOutput(true);if(chunked)c.setChunkedStreamingMode(32);else c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream o=c.getOutputStream()){o.write(bytes);}}
            int code=c.getResponseCode();InputStream input=code>=400?c.getErrorStream():c.getInputStream();
            return new Response(code,input==null?"":new String(DirectServer.read(input,4096),StandardCharsets.UTF_8));
        }finally{c.disconnect();}
    }
    @Test public void standbyHandlesRealSocketsAndSignedOwnerLifecycle()throws Exception{
        KeyPairGenerator gen=KeyPairGenerator.getInstance("EC");gen.initialize(new ECGenParameterSpec("secp256r1"));KeyPair kp=gen.generateKeyPair();
        ECPublicKey publicKey=(ECPublicKey)kp.getPublic();
        JSONObject key=new JSONObject().put("kty","EC").put("crv","P-256")
            .put("x",url64(coord(publicKey.getW().getAffineX()))).put("y",url64(coord(publicKey.getW().getAffineY())));
        Wireless settings=new Wireless(HostProtocolTest.memory());settings.enroll(key.toString());
        Accounts accounts=new Accounts(HostProtocolTest.memory());
        String pass=accounts.issue("sample",false);
        String cred="Basic "+Base64.getEncoder().encodeToString(("sample:"+pass).getBytes(StandardCharsets.UTF_8));
        DirectApi api=new DirectApi(settings,accounts,()->new DirectApi.Recognition(){
            public String run(String reader,boolean visible,byte[] bytes){return "{\"synthetic\":true}";}
            public void close(){}
        },()->{},()->"https://phone.example");
        try(DirectServer listener=new DirectServer(InetAddress.getLoopbackAddress(),0,"https://example.test",api)){
            listener.start();int p=listener.port();
            assertEquals(200,send(p,"/health","GET",null,null,false).code);
            assertEquals(401,send(p,"/session","GET",null,null,false).code);
            String token=new JSONObject(send(p,"/session","GET",null,cred,false).body).getString("token");
            String bearer="Bearer "+token;
            assertEquals(200,send(p,"/session","GET",null,bearer,false).code);
            assertEquals(401,send(p,"/ocr","POST",new byte[]{1},null,false).code);
            // A caller with plausible headers and invalid credentials receives 401 before sending a byte of its page.
            try(Socket stalled=new Socket("127.0.0.1",p)){
                stalled.setSoTimeout(1500);
                stalled.getOutputStream().write(("POST /ocr HTTP/1.1\r\nHost: localhost\r\nAuthorization: Basic ZmFrZTpiYWQ=\r\nContent-Length: 65536\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                String statusLine=new BufferedReader(new InputStreamReader(stalled.getInputStream(),StandardCharsets.US_ASCII)).readLine();
                assertTrue(statusLine,statusLine.startsWith("HTTP/1.1 401"));
            }
            assertEquals(503,send(p,"/ocr","POST",new byte[]{1},cred,false).code);
            assertEquals(401,send(p,"/control","POST","{}".getBytes(),cred,false).code);
            for(String action:new String[]{"start","status","stop","status"}){
                JSONObject command=sign(kp,settings.device(),action);
                byte[] data=command.toString().getBytes(StandardCharsets.UTF_8);
                Response success=send(p,"/control","POST",data,null,true);
                assertEquals(200,success.code);assertEquals(settings.hosting(),new JSONObject(success.body).getBoolean("running"));
                assertEquals(401,send(p,"/control","POST",data,null,false).code);
                if(action.equals("start"))assertEquals(200,send(p,"/ocr","POST",new byte[]{1,2},bearer,true).code);
            }
            assertEquals(503,send(p,"/ocr","POST",new byte[]{1},cred,false).code);
            assertEquals(200,send(p,"/session","DELETE",null,bearer,false).code);
            assertEquals(401,send(p,"/session","GET",null,bearer,false).code);
            byte[] start="{\"action\":\"start\"}".getBytes(StandardCharsets.UTF_8);
            for(String wrong:new String[]{null,"https://other.example"}){
                JSONObject invalid=sign(kp,settings.device(),"login",wrong);
                assertEquals(401,send(p,"/control","POST",invalid.toString().getBytes(StandardCharsets.UTF_8),null,false).code);
                invalid.put("origin","https://phone.example");
                assertEquals(401,send(p,"/control","POST",invalid.toString().getBytes(StandardCharsets.UTF_8),null,false).code);
            }
            byte[] signedLogin=sign(kp,settings.device(),"login").toString().getBytes(StandardCharsets.UTF_8);
            JSONObject ownerInfo=new JSONObject(send(p,"/control","POST",signedLogin,null,false).body);
            assertEquals("owner",ownerInfo.getString("role"));assertFalse(ownerInfo.getBoolean("running"));
            String owner="Bearer "+ownerInfo.getString("token");
            assertEquals(401,send(p,"/control","POST",signedLogin,null,false).code);
            assertEquals(401,send(p,"/control","POST",start,cred,false).code);
            assertEquals(401,send(p,"/control","POST",start,bearer,false).code);
            assertEquals("owner",new JSONObject(send(p,"/session","GET",null,owner,false).body).getString("role"));
            assertEquals(200,send(p,"/control","POST",start,owner,false).code);
            assertEquals(200,send(p,"/ocr","POST",new byte[]{1,2},owner,false).code);
            assertTrue(new Wireless(settings.prefs).isOwnerSession(owner));
            assertFalse(settings.prefs.getAll().toString().contains(ownerInfo.getString("token")));
            assertEquals(200,send(p,"/session","DELETE",null,owner,false).code);
            assertEquals(401,send(p,"/ocr","POST",new byte[]{1},owner,false).code);
            signedLogin=sign(kp,settings.device(),"login").toString().getBytes(StandardCharsets.UTF_8);
            String oldOwner="Bearer "+new JSONObject(send(p,"/control","POST",signedLogin,null,false).body).getString("token");
            settings.enroll(key.toString());assertTrue(settings.isOwnerSession(oldOwner));
            ECPublicKey replacement=(ECPublicKey)gen.generateKeyPair().getPublic();
            JSONObject other=new JSONObject(key.toString()).put("x",url64(coord(replacement.getW().getAffineX())))
                    .put("y",url64(coord(replacement.getW().getAffineY())));
            settings.enroll(other.toString());assertFalse(settings.isOwnerSession(oldOwner));
            settings.enroll(key.toString());assertFalse(settings.isOwnerSession(oldOwner));
            accounts.revoke("sample");assertEquals(401,send(p,"/session","GET",null,cred,false).code);
        }finally{api.close();}
    }
}


