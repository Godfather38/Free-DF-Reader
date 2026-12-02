package org.freedf.ocr;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.*;

final class PageServer implements DirectApi.Recognition {
    private static final int MAX_PIXELS = 5_000_000;
    private static final int MAX_PENDING = 4;
    private final List<Job> pending = new ArrayList<>();
    private final ExecutorService ocr = Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private String lastReader="";
    PageServer() { ocr.execute(this::worker); }
    @Override public String run(String reader,boolean visible,byte[] image) throws Exception {
        Job job=new Job(reader,visible,image);
        if (!offer(job)) throw new RejectedExecutionException();
        try {return job.result.get(37,TimeUnit.SECONDS);}
        finally { synchronized(this) {pending.remove(job);} }
    }
    @Override public synchronized void close() {
        closed=true;notifyAll();
        for(Job job:pending) job.result.completeExceptionally(new RejectedExecutionException());
        pending.clear();
        ocr.shutdown();
    }
    private static final class Job {
        final String reader;
        final boolean visible;
        final byte[] image;
        final CompletableFuture<String> result = new CompletableFuture<>();
        Job(String reader,boolean visible,byte[] image) { this.reader=reader; this.visible=visible; this.image=image; }
    }
    // At most one waiting request per reader. Visible pages go first, with
    // round-robin service across readers at equal priority.
    private synchronized boolean offer(Job job) {
        if (closed) return false;
        for (Iterator<Job> it=pending.iterator(); it.hasNext();) {
            Job old=it.next();
            if (old.reader.equals(job.reader)) {
                if (job.visible && !old.visible) {
                    it.remove(); old.result.completeExceptionally(new RejectedExecutionException());
                    break;
                }
                return false;
            }
        }
        if (pending.size() >= MAX_PENDING) {
            if (!job.visible) return false;
            Job idle = null;
            for (Job item : pending) if (!item.visible) idle=item;
            if (idle == null) return false;
            pending.remove(idle); idle.result.completeExceptionally(new RejectedExecutionException());
        }
        pending.add(job); notifyAll(); return true;
    }
    private synchronized Job take() throws InterruptedException {
        while (!closed && pending.isEmpty()) wait();
        if (closed) return null;
        Job first = null;
        int best = -1;
        for (Job item : pending) {
            int score=(item.visible ? 2 : 0) + (item.reader.equals(lastReader) ? 0 : 1);
            if (score > best) { first=item; best=score; }
        }
        pending.remove(first); lastReader=first.reader;  return first;
    }
    private void worker() {
        try (TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)) {
            while (!closed) {
                Job job=take();
                if (job == null) return;
                try { job.result.complete(recognize(recognizer, job.image)); }
                catch (Exception problem) { job.result.completeExceptionally(problem); }
                
            }
        } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }
    private static String recognize(TextRecognizer recognizer, byte[] bytes) throws Exception {
        BitmapFactory.Options info = new BitmapFactory.Options();
        info.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,info);
        if (info.outWidth < 1 || info.outHeight < 1 || (long)info.outWidth*info.outHeight > MAX_PIXELS)
            throw new IllegalArgumentException("Image dimensions");
        Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        if (bitmap == null) throw new IllegalArgumentException("Unsupported image");
        try {
            Text text=Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap,0)));
            JSONArray words=new JSONArray();
            int blockIndex=0;
            for (Text.TextBlock block:text.getTextBlocks()) {
                int lineIndex=0;
                for (Text.Line line:block.getLines()) {
                    for (Text.Element word:line.getElements()) {
                        Rect bounds=word.getBoundingBox();
                        if (bounds != null) words.put(new JSONObject()
                            .put("text",word.getText()).put("x",bounds.left).put("y",bounds.top)
                            .put("width",bounds.width()).put("height",bounds.height())
                            .put("block",blockIndex).put("line",lineIndex));
                    }
                    lineIndex++;
                }
                blockIndex++;
            }
            return new JSONObject().put("width",bitmap.getWidth()).put("height",bitmap.getHeight()).put("words",words).toString();
        } finally { bitmap.recycle(); }
    }
}

