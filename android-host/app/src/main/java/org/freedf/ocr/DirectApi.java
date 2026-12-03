package org.freedf.ocr;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.*;
import org.json.*;

final class DirectApi implements DirectServer.Endpoint {
    interface Recognition {String run(String reader,boolean visible,byte[] bytes)throws Exception;void close();}
    interface Factory {Recognition open();}
    private final Wireless settings;private final Accounts accounts;private final Factory factory;private final Runnable changed;
    private final java.util.function.Supplier<String> origin;
    private Recognition engine;private boolean closed;
    DirectApi(Wireless settings,Accounts accounts,Factory factory,Runnable changed,java.util.function.Supplier<String> origin){
        this.origin=origin;
        this.settings=settings;this.accounts=accounts;this.factory=factory;this.changed=changed;
        restore();
    }
    synchronized void restore(){
        if(closed)return;
        if(settings.hosting() && engine==null)engine=factory.open();
        if(!settings.hosting() && engine!=null){engine.close();engine=null;}
    }
    synchronized void close(){closed=true;if(engine!=null)engine.close();engine=null;}
    private static DirectServer.Reply reply(int code,String body){return new DirectServer.Reply(code,body);}
    private synchronized DirectServer.Reply control(String authorization,byte[] body){
        try{
            if(closed || !settings.standby())return reply(503,"{}");
            JSONObject command=new JSONObject(new String(body,StandardCharsets.UTF_8));
            if ("login".equals(command.optString("action"))) {
                JSONObject owner=settings.ownerLogin(command,origin.get());
                return owner==null ? reply(401,"{}") : reply(200,owner.toString());
            }
            boolean allowed=authorization==null ? settings.apply(command)
                    : settings.bearerCommand(authorization,command.optString("action"));
            if(!allowed)return reply(401,"{}");
            restore();changed.run();
            return reply(200,new JSONObject().put("ok",true).put("standby",true).put("running",engine!=null).put("hosting",engine!=null).toString());
        }catch(Exception invalid){return reply(401,"{}");}
    }
    private Accounts.Auth authenticate(String header) {
        if (settings.isOwnerSession(header)) return new Accounts.Auth("$owner",200);
        return accounts.authenticate(header);
    }

    @Override public DirectServer.Reply beforeBody(String method,String path,Map<String,String> headers){
        if(!path.equals("/ocr"))return null;
        Accounts.Auth auth=authenticate(headers.get("authorization"));
        return auth.status==200 ? null : reply(auth.status,"{\"error\":\"sign in required\"}");
    }
    @Override public DirectServer.Reply handle(String method,String path,Map<String,String> h,byte[] bytes){
        if(path.equals("/control")&&method.equals("POST"))return control(h.get("authorization"),bytes);
        if(path.equals("/health")&&method.equals("GET"))return reply(200,"{\"ok\":true}");
        if(path.equals("/session") && (method.equals("GET")||method.equals("DELETE"))) {
            String auth=h.get("authorization");
            if(settings.isOwnerSession(auth)) {
                try {return settings.ownerSession(method,auth);}
                catch(Exception error){return reply(503,"{}");}
            }
            return accounts.signIn(method,auth);
        }
        if(!(path.equals("/ocr")&&method.equals("POST")))return reply(404,"{}");
        Accounts.Auth auth=authenticate(h.get("authorization"));
        if(auth.status!=200)return reply(auth.status,"{\"error\":\"sign in required\"}");

        Recognition worker;synchronized(this){worker=engine;}
        if(worker==null)return reply(503,"{\"error\":\"ocr stopped\"}");
        String priority=h.getOrDefault("x-priority","visible");
        if(!(priority.equals("visible")||priority.equals("prefetch"))||bytes.length==0)return reply(400,"{}");
        try{return reply(200,worker.run(auth.reader,priority.equals("visible"),bytes));}
        catch(RejectedExecutionException busy){return reply(429,"{}");}
        catch(TimeoutException timeout){return reply(503,"{}");}
        catch(ExecutionException bad){return reply(bad.getCause() instanceof RejectedExecutionException?429:bad.getCause() instanceof IllegalArgumentException?422:500,"{}");}
        catch(Exception error){return reply(503,"{}");}
    }
}


