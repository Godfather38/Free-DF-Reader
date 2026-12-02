package org.freedf.ocr;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private Accounts accounts;
    private Wireless settings;
    private String draftOwner="";
    private static final int ENROLLMENT_FILE=701;
    private LinearLayout body;
    private TextView status;


    private String generatedPassword;
    private String generatedFor;
    private AlertDialog activeDialog;

    private final android.os.Handler handler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable refresh=new Runnable() {
        @Override public void run() { if (status!=null) status.setText(HostService.status+"\n"+HostService.tunnelDescription()); handler.postDelayed(this,1000); }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        accounts=Accounts.get(this); settings=new Wireless(this);
        draftOwner=getSharedPreferences("ui",MODE_PRIVATE).getString("pendingPublic","");
        ScrollView scroll=new ScrollView(this);
        body=new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(18*getResources().getDisplayMetrics().density);
        body.setPadding(pad,pad,pad,pad);
        scroll.addView(body); setContentView(scroll);
    }
    private TextView label(String message) {
        TextView view=new TextView(this); view.setText(message); body.addView(view); return view;
    }
    private Button button(String title,Runnable action) {
        Button view=new Button(this); view.setText(title); view.setOnClickListener(v->action.run()); body.addView(view); return view;
    }
    private EditText field(String hint,boolean secret) {
        EditText input=new EditText(this);
        input.setSingleLine(true); input.setHint(hint); input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        input.setInputType(InputType.TYPE_CLASS_TEXT|(secret ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(secret ? 256 : 48)});
        body.addView(input); return input;
    }
    private void draw() {
        body.removeAllViews(); status=null;
        status=label(HostService.status);
        showWireless();
        label("Register a reader");
        EditText input=field("Reader name",false);
        button("Register and generate password",()->issue(input.getText().toString(),false));
        if (generatedPassword!=null) {
            label("New password for "+generatedFor);
            button("Reveal generated password",this::reveal);
        }
        for (String user:accounts.readers()) {
            label(user);
            button("Reset password for "+user,()->confirm("Replace password for "+user+"?",()->issue(user,true)));
            button("Revoke "+user,()->confirm("Remove access for "+user+"?",()->{
                accounts.revoke(user); clearIssued(); draw();
            }));
        }

    }
    private void service(){startForegroundService(new Intent(this,HostService.class));}
    private void showPublicAddressActions() {
        button("Open reader",()->{
            PhoneTunnel current=HostService.currentTunnel;
            String addr=current==null ? "" : current.address();
            if(addr==null || !addr.startsWith("https://")){
                Toast.makeText(this,"Waiting for a public HTTPS address.",Toast.LENGTH_SHORT).show();return;
            }
            android.net.Uri url=android.net.Uri.parse("https://godfather38.github.io/Free-DF-Reader/#host="+android.net.Uri.encode(addr));
            startActivity(new Intent(Intent.ACTION_VIEW,url));
        });
        button("Copy public address",()->{
            PhoneTunnel current=HostService.currentTunnel;
            String addr=current==null ? "" : current.address();
            if(addr==null || !addr.startsWith("https://")){
                Toast.makeText(this,"Waiting for a public HTTPS address.",Toast.LENGTH_SHORT).show();return;
            }
            getSystemService(android.content.ClipboardManager.class).setPrimaryClip(android.content.ClipData.newPlainText("OCR host",addr));
            Toast.makeText(this,"Address copied.",Toast.LENGTH_SHORT).show();
        });
    }
    private void showWireless() {
        if(settings.enrolled()){
            label("Device ID").setTextSize(16);
            TextView id=label(settings.device());id.setTextIsSelectable(true);
            if(settings.standby()){
                showPublicAddressActions();
                button(settings.hosting() ? "Stop OCR" : "Start OCR",()->{
                    if (!settings.prefs.edit().putBoolean("hosting",!settings.hosting()).commit())return;
                    service();draw();
                });
                button("Turn wireless standby off",()->{settings.enabled(false);stopService(new Intent(this,HostService.class));draw();});
                return;
            }
            button("Turn wireless standby on",()->{settings.enabled(true);service();draw();});
        }
        label(settings.enrolled() ? "Replace enrollment" : "Set up wireless standby");
        button("Import owner public key",()->{
            Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            startActivityForResult(pick,ENROLLMENT_FILE);
        });
        EditText owner=field("Owner public JWK",false);
        owner.setSingleLine(false);
        owner.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(4096)});
        owner.setText(draftOwner);
        button("Enroll this phone",()->{
            try{
                settings.enroll(owner.getText().toString());draftOwner="";getSharedPreferences("ui",MODE_PRIVATE).edit().remove("pendingPublic").apply();service();draw();
            }catch(Exception invalid){Toast.makeText(this,"Choose a valid public P-256 owner key.",Toast.LENGTH_LONG).show();}
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=ENROLLMENT_FILE || result!=RESULT_OK || data==null || data.getData()==null)return;
        try(java.io.InputStream in=getContentResolver().openInputStream(data.getData())){
            org.json.JSONObject entry=new org.json.JSONObject(new String(DirectServer.read(in,8192),java.nio.charset.StandardCharsets.UTF_8));
            if(entry.has("d"))throw new IllegalArgumentException();
            org.json.JSONObject pub=entry.has("kty") ? entry : entry.getJSONObject("ownerPublicKey");
            if(pub.has("d"))throw new IllegalArgumentException();
            Commands.publicKey(pub);
            if(entry.has("deviceId") && !Wireless.id(pub).equals(entry.getString("deviceId")))throw new IllegalArgumentException();
            draftOwner=new org.json.JSONObject().put("kty","EC").put("crv","P-256").put("x",pub.getString("x")).put("y",pub.getString("y")).toString();
            getSharedPreferences("ui",MODE_PRIVATE).edit().putString("pendingPublic",draftOwner).apply();
            Toast.makeText(this,"Public key loaded. Tap Enroll this phone to finish.",Toast.LENGTH_LONG).show();
        }catch(Exception invalid){Toast.makeText(this,"Choose a valid enrollment or public key file.",Toast.LENGTH_LONG).show();}
    }
    private void issue(String input,boolean reset) {
        try { String user=Accounts.name(input); generatedPassword=accounts.issue(user,reset); generatedFor=user; draw(); }
        catch (IllegalArgumentException|IllegalStateException problem) { Toast.makeText(this,problem.getMessage(),Toast.LENGTH_LONG).show(); }
    }
    private void reveal() {
        if (generatedPassword==null) return;
        TextView value=new TextView(this); value.setText(generatedPassword); value.setTextIsSelectable(true); value.setPadding(32,24,32,24);
        activeDialog=new AlertDialog.Builder(this).setTitle("Password for "+generatedFor).setView(value).setPositiveButton("Done",(d,w)->{clearIssued();draw();}).create();
        activeDialog.show();
        activeDialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
    private void confirm(String title,Runnable action) {
        activeDialog=new AlertDialog.Builder(this).setMessage(title).setNegativeButton("Cancel",null).setPositiveButton("Confirm",(d,w)->action.run()).show();
        activeDialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
    private void clearIssued() {generatedPassword=null;generatedFor=null;}
    @Override public void onResume() {super.onResume();if(HostService.currentTunnel==null)RestoreStandby.ifEnabled(this);draw();handler.post(refresh);}
    @Override public void onPause() {
        clearIssued(); handler.removeCallbacks(refresh);
        if (activeDialog!=null) {activeDialog.dismiss();activeDialog=null;}
        body.removeAllViews(); status=null;super.onPause();
    }

}







