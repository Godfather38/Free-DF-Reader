package org.freedf.ocr;

import org.json.JSONObject;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.*;
import java.util.*;

final class Commands {
    private static byte[] bytes(String s){return Base64.getUrlDecoder().decode(s);}
    static PublicKey publicKey(JSONObject key) throws Exception {
        if(!"EC".equals(key.getString("kty")) || !"P-256".equals(key.getString("crv")))throw new IllegalArgumentException("Choose a P-256 public key.");
        byte[] x=bytes(key.getString("x")),y=bytes(key.getString("y"));
        if(!key.getString("x").matches("[A-Za-z0-9_-]{43}") || !key.getString("y").matches("[A-Za-z0-9_-]{43}") || x.length!=32 || y.length!=32)throw new IllegalArgumentException("Invalid public coordinates.");
        AlgorithmParameters params=AlgorithmParameters.getInstance("EC");
        params.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec spec=params.getParameterSpec(ECParameterSpec.class);
        BigInteger xx=new BigInteger(1,x), yy=new BigInteger(1,y);
        EllipticCurve curve=spec.getCurve();
        BigInteger prime=((ECFieldFp)curve.getField()).getP();
        if(xx.compareTo(prime)>=0 || yy.compareTo(prime)>=0 ||
            !yy.multiply(yy).mod(prime).equals(xx.pow(3).add(curve.getA().multiply(xx)).add(curve.getB()).mod(prime)))
            throw new IllegalArgumentException("Invalid P-256 public key.");
        return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(xx,yy),spec));
    }
    static boolean valid(JSONObject c,String device,JSONObject key,long now) throws Exception {
        String id=c.getString("deviceId"),action=c.getString("action"),nonce=c.getString("nonce");
        if(!device.equals(id) || !(action.equals("start")||action.equals("stop")||action.equals("status")||action.equals("login")) ||
            !nonce.matches("[A-Za-z0-9_-]{32}"))return false;
        Object expires=c.get("expires");
        if(!(expires instanceof Integer || expires instanceof Long))return false;
        long ts=c.getLong("expires");
        if(ts<now || ts>now+90)return false;
        String data="freedf-control-v1\n"+id+"\n"+action+"\n"+ts+"\n"+nonce;
        if(action.equals("login")) data+="\n"+c.getString("origin");
        byte[] raw=bytes(c.getString("signature"));
        if(raw.length!=64)return false;
        byte[] r=new BigInteger(1,Arrays.copyOfRange(raw,0,32)).toByteArray();
        byte[] s=new BigInteger(1,Arrays.copyOfRange(raw,32,64)).toByteArray();
        byte[] der=new byte[6+r.length+s.length];
        der[0]=0x30;der[1]=(byte)(der.length-2);der[2]=2;der[3]=(byte)r.length;
        System.arraycopy(r,0,der,4,r.length);der[4+r.length]=2;der[5+r.length]=(byte)s.length;
        System.arraycopy(s,0,der,6+r.length,s.length);
        Signature verifier=Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(publicKey(key));verifier.update(data.getBytes(StandardCharsets.UTF_8));return verifier.verify(der);
    }
}


