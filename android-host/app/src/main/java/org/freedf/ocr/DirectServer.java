package org.freedf.ocr;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

final class DirectServer implements Closeable {
    interface Endpoint {
        Reply beforeBody(String method,String path,Map<String,String> headers);
        Reply handle(String method,String path,Map<String,String> headers,byte[] body);
    }
    static final class Reply {
        final int status;final String body;
        Reply(int status,String body){this.status=status;this.body=body;}
    }
    private static final int IMAGE_LIMIT=3*1024*1024;
    private final Endpoint endpoint;
    private final ServerSocket listener;
    private final String allowedSite;
    private final Set<Socket> open=ConcurrentHashMap.newKeySet();
    private final ThreadPoolExecutor clients=new ThreadPoolExecutor(12,12,0,TimeUnit.SECONDS,new SynchronousQueue<>());
    DirectServer(InetAddress bind,int port,String allowedSite,Endpoint endpoint)throws IOException{
        this.endpoint=endpoint;this.allowedSite=allowedSite;
        listener=new ServerSocket();listener.setReuseAddress(true);
        listener.bind(new InetSocketAddress(bind,port),16);
    }
    int port(){return listener.getLocalPort();}
    void start(){
        new Thread(()->{
            while(!listener.isClosed())try{
                Socket socket=listener.accept();open.add(socket);socket.setSoTimeout(10000);
                try{clients.execute(()->{
                    try(Socket s=socket){serve(s);}catch(IOException ignored){}finally{open.remove(socket);}
                });}catch(RejectedExecutionException busy){
                    try{send(socket,new Reply(429,"{}"),null);}finally{open.remove(socket);socket.close();}
                }
            }catch(IOException e){if(!listener.isClosed())close();}
        },"ocr-listener").start();
    }
    static byte[] read(InputStream in,int max)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] chunk=new byte[8192];int n;
        while((n=in.read(chunk))!=-1){if(out.size()+n>max)throw new IOException("File too large");out.write(chunk,0,n);}
        return out.toByteArray();
    }
    private static String line(InputStream in,int limit)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        while(out.size()<limit){int b=in.read();if(b<0)throw new EOFException();if(b==10)return out.toString("ISO-8859-1").replaceFirst("\\r$","");out.write(b);}
        throw new IOException("Long header");
    }
    static final class TooLarge extends IOException {}
    private static byte[] body(InputStream in,Map<String,String> h,int max)throws IOException{
        String length=h.get("content-length"),encoding=h.get("transfer-encoding");
        DataInputStream bytes=new DataInputStream(in);
        if(encoding==null){
            if(length==null)return new byte[0];
            long size;try{size=Long.parseLong(length);}catch(NumberFormatException e){throw new IOException("Invalid length");}
            if(size<0 || size>max)throw new TooLarge();
            byte[] value=new byte[(int)size];bytes.readFully(value);return value;
        }
        if(length!=null || !encoding.equalsIgnoreCase("chunked"))throw new IOException("Ambiguous framing");
        ByteArrayOutputStream buffer=new ByteArrayOutputStream();
        for(int chunks=0;chunks<8192;chunks++){
            String size=line(in,128).split(";",2)[0];
            if(!size.matches("[a-fA-F0-9]{1,8}"))throw new IOException("Bad chunk");
            long n=Long.parseLong(size,16);
            if(n>max-buffer.size())throw new TooLarge();
            if(n==0){if(!line(in,256).isEmpty())throw new IOException("Unexpected trailer");return buffer.toByteArray();}
            byte[] data=new byte[(int)n];bytes.readFully(data);buffer.write(data);
            if(!line(in,4).isEmpty())throw new IOException("Bad chunk delimiter");
        }
        throw new IOException("Too many chunks");
    }
    private boolean allowed(String origin){
        return origin==null || origin.equals("null") ||origin.equals("https://godfather38.github.io") || origin.equals(allowedSite)
            || origin.matches("https?://(localhost|127\\.0\\.0\\.1)(:[0-9]{1,5})?");
    }
    private void serve(Socket socket)throws IOException{
        String origin=null;
        try{
            InputStream in=new BufferedInputStream(socket.getInputStream());
            String[] request=line(in,2048).split(" ");
            if(request.length!=3){send(socket,new Reply(400,"{}"),null);return;}
            String path=request[1],method=request[0];
            Map<String,String> headers=new HashMap<>();int total=0;
            for(;;){String text=line(in,4096);if(text.isEmpty())break;total+=text.length();
                int colon=text.indexOf(':');
                if(colon<=0 || total>16384 || headers.size()>=48 || headers.put(text.substring(0,colon).toLowerCase(Locale.ROOT),text.substring(colon+1).trim())!=null)throw new IOException("Bad headers");
            }
            origin=headers.get("origin");
            if(!allowed(origin)){send(socket,new Reply(403,"{}"),null);return;}
            if(!Arrays.asList("/health","/session","/ocr","/control").contains(path)){send(socket,new Reply(404,"{}"),origin);return;}
            if(method.equals("OPTIONS")){send(socket,new Reply(204,""),origin);return;}
            boolean post=path.equals("/ocr")||path.equals("/control");
            if(!method.equals(post ? "POST":"GET") && !(path.equals("/session")&&method.equals("DELETE"))){send(socket,new Reply(405,"{}"),origin);return;}
            Reply denied=endpoint.beforeBody(method,path,headers);
            if(denied!=null){send(socket,denied,origin);return;}
            byte[] payload=body(in,headers,path.equals("/ocr") ? IMAGE_LIMIT : path.equals("/control") ? 8192 : 0);
            send(socket,endpoint.handle(method,path,headers,payload),origin);
        }catch(TooLarge tooLarge){send(socket,new Reply(413,"{}"),origin);}
        catch(IOException malformed){send(socket,new Reply(400,"{}"),origin);}
    }
    private void send(Socket socket,Reply reply,String origin)throws IOException{
        byte[] data=reply.body.getBytes(StandardCharsets.UTF_8);
        String cors=origin==null ? "" : "Access-Control-Allow-Origin: "+origin+"\r\nVary: Origin\r\n";
        String headers="HTTP/1.1 "+reply.status+" Response\r\nConnection: close\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n"
            +cors+"Access-Control-Allow-Headers: Authorization, Content-Type, X-Reader-Id, X-Priority\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n"
            +(reply.status==429 ? "Retry-After: 2\r\n":"")+"Content-Length: "+data.length+"\r\n\r\n";
        OutputStream out=socket.getOutputStream();out.write(headers.getBytes(StandardCharsets.US_ASCII));out.write(data);out.flush();
    }
    @Override public void close(){
        try{listener.close();}catch(IOException ignored){}
        for(Socket s:open)try{s.close();}catch(IOException ignored){}
        clients.shutdownNow();
    }
}


