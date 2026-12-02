package org.freedf.ocr;

import static org.junit.Assert.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import org.junit.Test;

public class PhoneTunnelTest {
    private static final class Fake extends Process {
        final PipedInputStream input=new PipedInputStream();
        final PrintStream log=new PrintStream(new PipedOutputStream(input),true,"UTF-8");
        volatile boolean alive=true;
        Fake() throws IOException {}
        @Override public InputStream getInputStream(){return input;}
        @Override public InputStream getErrorStream(){return input;}
        @Override public OutputStream getOutputStream(){return log;}
        @Override public synchronized int waitFor() throws InterruptedException{while(alive)wait();return 0;}
        @Override public int exitValue(){if(alive)throw new IllegalThreadStateException();return 0;}
        @Override public synchronized void destroy(){alive=false;log.close();notifyAll();}
        @Override public Process destroyForcibly(){destroy();return this;}
        @Override public boolean isAlive(){return alive;}
    }

    private static void waitUntil(BooleanSupplier condition) throws Exception {
        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
        while(!condition.getAsBoolean() && System.nanoTime()<end)Thread.sleep(10);
        assertTrue(condition.getAsBoolean());
    }

    @Test(timeout=9000) public void addressTracksRegistrationLossRestartAndStop() throws Exception {
        Fake first=new Fake(),second=new Fake();
        AtomicInteger launches=new AtomicInteger();
        try(PhoneTunnel manager=new PhoneTunnel(()-> launches.incrementAndGet()==1?first:second,20)){
            manager.start();manager.start();
            waitUntil(()->launches.get()==1);
            first.log.println("INF |  https://one-two.trycloudflare.com  |");
            assertEquals("",manager.address());
            first.log.println("INF Registered tunnel connection");
            waitUntil(()->manager.address().equals("https://one-two.trycloudflare.com"));
            first.log.println("ERR Retrying connection in up to 1s");
            waitUntil(()->manager.address().isEmpty());
            first.log.println("ERR url=https://evil.trycloudflare.com");
            first.log.println("INF Registered tunnel connection");
            waitUntil(()->manager.address().equals("https://one-two.trycloudflare.com"));
            first.destroy();
            waitUntil(()->launches.get()==2);
            second.log.println("INF |  https://three-four.trycloudflare.com  |");
            second.log.println("INF Registered tunnel connection");
            waitUntil(()->manager.address().equals("https://three-four.trycloudflare.com"));
            manager.close();
            assertFalse(second.isAlive());assertEquals("",manager.address());
        }
    }

    @Test(timeout=6000) public void registrationProvidesAddressWithoutNativeBanner() throws Exception {
        Fake process=new Fake();
        PhoneTunnel.Launcher launcher=new PhoneTunnel.Launcher(){
            @Override public Process start(){throw new AssertionError("Expected progress callback");}
            @Override public Process start(PhoneTunnel.Progress progress){
                progress.update("Connecting phone to tunnel edge","https://from-api.trycloudflare.com");
                return process;
            }
        };
        try(PhoneTunnel manager=new PhoneTunnel(launcher,20)){
            manager.start();
            waitUntil(()->manager.status().equals("Connecting phone to tunnel edge"));
            assertTrue(manager.address().isEmpty());
            process.log.println("INF Registered tunnel connection");
            waitUntil(()->manager.address().equals("https://from-api.trycloudflare.com"));
        }
        assertFalse(PhoneTunnel.validPublicAddress("https://api.trycloudflare.com"));
        assertFalse(PhoneTunnel.validPublicAddress("https://abc.trycloudflare.com.example/"));
    }

    @Test public void dnsAnswersAcceptOnlyNumericAddressRecords() throws Exception {
        assertArrayEquals(new byte[]{(byte)198,41,(byte)192,107},TunnelDns.addressBytes("198.41.192.107",1));
        assertNull(TunnelDns.addressBytes("256.1.1.1",1));
        assertNull(TunnelDns.addressBytes("untrusted.example",1));
        assertNull(TunnelDns.addressBytes("untrusted.example",5));
        assertEquals(16,TunnelDns.addressBytes("2606:4700:4700::1111",28).length);
    }

    @Test(timeout=6000) public void bootstrapServesOnlyOneCorrectCapability() throws Exception {
        byte[] fake="{\"fixture\":true}".getBytes(StandardCharsets.UTF_8);
        try(HandsetConnector.OneShot bootstrap=new HandsetConnector.OneShot(fake)){
            String base=bootstrap.baseUrl(); bootstrap.serve();
            URL wrong=new URL(new URL(base),"/wrong/tunnel");
            HttpURLConnection miss=(HttpURLConnection)wrong.openConnection();miss.setRequestMethod("POST");
            miss.setReadTimeout(1000);
            try{assertNotEquals(200,miss.getResponseCode());}catch(IOException rejected){}
            finally{miss.disconnect();}
            HttpURLConnection ok=(HttpURLConnection)new URL(base+"/tunnel").openConnection();
            ok.setRequestMethod("POST");ok.setReadTimeout(2000);
            assertEquals(200,ok.getResponseCode());assertArrayEquals(fake,ok.getInputStream().readAllBytes());ok.disconnect();
            HttpURLConnection again=(HttpURLConnection)new URL(base+"/tunnel").openConnection();
            again.setRequestMethod("POST");again.setReadTimeout(1000);
            try{assertNotEquals(200,again.getResponseCode());}catch(IOException rejected){}
            finally{again.disconnect();}
        }
    }
}

