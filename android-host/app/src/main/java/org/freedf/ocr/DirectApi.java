package org.freedf.ocr;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.*;
import org.json.*;

final class DirectApi implements DirectServer.Endpoint {
    interface Recognition {String run(String reader,boolean visible,byte[] bytes)throws Exception;void close();}
    interface Factory {Recognition open();}
    private final Wireless settings;private final Accounts accounts;private final Factory factory;private final Runnable changed;
    private Recognition engine;private boolean closed;
    DirectApi(Wireless settings,Accounts accounts,Factory factory,Runnable changed){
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
    private synchronized DirectServer.Reply control(byte[] body){
        try{
            if(closed || !settings.standby())return reply(503,"{}");
            JSONObject command=new JSONObject(new String(body,StandardCharsets.UTF_8));
            if(!settings.apply(command))return reply(401,"{}");
            restore();changed.run();
            return reply(200,new JSONObject().put("ok",true).put("standby",true).put("running",engine!=null).put("hosting",engine!=null).toString());
        }catch(Exception invalid){return reply(401,"{}");}
    }
    @Override public DirectServer.Reply handle(String method,String path,Map<String,String> h,byte[] bytes){
        if(path.equals("/control")&&method.equals("POST"))return control(bytes);
        if(path.equals("/health")&&method.equals("GET"))return reply(200,"{\"ok\":true}");
        if(!(path.equals("/ocr")&&method.equals("POST")||path.equals("/session")&&method.equals("GET")))return reply(404,"{}");
        Accounts.Auth auth=accounts.authenticate(h.get("authorization"));
        if(auth.status!=200)return reply(auth.status,"{\"error\":\"sign in required\"}");
        if(path.equals("/session"))return reply(200,"{\"ok\":true}");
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
