package org.freedf.ocr;

import android.app.*;
import android.content.*;
import android.os.IBinder;
import java.net.InetAddress;
import java.util.concurrent.*;

public final class HostService extends Service {
    static volatile String status="Standby off";
    private Wireless settings;private Accounts accounts;private DirectApi api;
    private DirectServer server;private PhoneTunnel tunnel;
    private final ExecutorService lifecycle=Executors.newSingleThreadExecutor();
    private volatile boolean stopped;
    @Override public void onCreate(){
        super.onCreate();settings=new Wireless(this);accounts=Accounts.get(this);
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("host","Wireless OCR standby",NotificationManager.IMPORTANCE_LOW));
    }
    private String summary(){return settings.hosting()?"Standby on · OCR running":"Standby on · OCR stopped";}
    private void notification(String message){
        if(stopped)return;
        PendingIntent launch=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        startForeground(1,new Notification.Builder(this,"host").setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("Free DF OCR Host").setContentText(message).setContentIntent(launch).setOngoing(true).build());
        status=message;
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId){
        notification("Starting wireless standby");
        if(!settings.enrolled()||!settings.standby()){stopSelf();return START_NOT_STICKY;}
        lifecycle.execute(()->{
            if(stopped)return;
            try{
                if(api==null)api=new DirectApi(settings,accounts,PageServer::new,()->notification(summary()),()->{
                    PhoneTunnel current=currentTunnel;return current==null ? "" : current.address();
                });
                else api.restore();
                if(server==null){
                    server=new DirectServer(InetAddress.getByName("127.0.0.1"),8788,"https://godfather38.github.io",api);
                    server.start();tunnel=new PhoneTunnel(this);currentTunnel=tunnel;tunnel.start();
                }
                notification(summary());
            }catch(Exception error){status="Could not start wireless standby";stopSelf();}
        });
        return START_STICKY;
    }
    static volatile PhoneTunnel currentTunnel;
    static String tunnelDescription(){
        PhoneTunnel current=currentTunnel;
        if(current==null)return "";
        String address=current.address();
        return current.status()+(address==null||address.isEmpty()?"":"\n"+address);
    }
    // Android's privileged service dump contains public connection state only.
    @Override protected void dump(java.io.FileDescriptor fd,java.io.PrintWriter writer,String[] args){
        writer.println("Free DF host: "+status);
        PhoneTunnel current=currentTunnel;
        if(current==null){writer.println("Tunnel: stopped");return;}
        writer.println("Tunnel: "+current.status());
        String publicAddress=current.address();
        if(publicAddress!=null && publicAddress.matches("https://[a-z0-9-]+\\.trycloudflare\\.com"))
            writer.println("Public origin: "+publicAddress);
    }
    @Override public IBinder onBind(Intent unused){return null;}
    @Override public void onDestroy(){
        stopped=true;currentTunnel=null;
        lifecycle.execute(()->{if(tunnel!=null)tunnel.close();if(server!=null)server.close();if(api!=null)api.close();});
        lifecycle.shutdown();status="Standby off";super.onDestroy();
    }
}



