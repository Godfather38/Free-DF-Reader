package org.freedf.ocr;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.os.PersistableBundle;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;

public final class MainActivity extends Activity {
    private Accounts accounts;
    private Wireless settings;
    private String draftOwner="";
    private static final int ENROLLMENT_FILE=701;
    private LinearLayout body;
    private TextView status;
    private EditText readerInput, ownerInput;
    private String readerDraft = "";
    private boolean displayedStandby, displayedHosting;


    private String generatedPassword;
    private String generatedFor;
    private AlertDialog activeDialog;

    private final android.os.Handler handler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable refresh=new Runnable() {
        @Override public void run() { if (status!=null) status.setText(HostService.status+"\n"+HostService.tunnelDescription()); handler.postDelayed(this,1000); }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        accounts=Accounts.get(this); settings=new Wireless(this);
        draftOwner=getSharedPreferences("ui",MODE_PRIVATE).getString("pendingPublic","");
        if (state != null) {
            readerDraft = state.getString("readerDraft", "");
            draftOwner = state.getString("publicOwnerDraft", draftOwner);
        }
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
    private EditText field(String hint, int limit) {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setHint(hint);
        input.setInputType(InputType.TYPE_CLASS_TEXT);
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(limit)});
        body.addView(input);
        return input;
    }
    private void draw() {
        if (readerInput != null) readerDraft = readerInput.getText().toString();
        if (ownerInput != null) draftOwner = ownerInput.getText().toString();
        body.removeAllViews();
        displayedStandby = settings.standby();
        displayedHosting = settings.hosting();
        status = null;
        status=label(HostService.status);
        showWireless();
        label("Register a reader");
        readerInput = field("Reader name", 48);
        readerInput.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
        readerInput.setText(readerDraft);
        button("Register and generate password", () -> issue(readerInput.getText().toString(), false));
        if (generatedPassword!=null) {
            label("New password for "+generatedFor);
            button("Copy generated password", this::copyPassword);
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
        ownerInput = field("Owner public JWK", 4096);
        ownerInput.setSingleLine(false);
        ownerInput.setText(draftOwner);
        button("Enroll this phone",()->{
            try{
                settings.enroll(ownerInput.getText().toString());ownerInput.setText("");draftOwner="";getSharedPreferences("ui",MODE_PRIVATE).edit().remove("pendingPublic").apply();service();draw();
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
            if (ownerInput != null) ownerInput.setText(draftOwner);
            getSharedPreferences("ui",MODE_PRIVATE).edit().putString("pendingPublic",draftOwner).apply();
            Toast.makeText(this,"Public key loaded. Tap Enroll this phone to finish.",Toast.LENGTH_LONG).show();
        }catch(Exception invalid){Toast.makeText(this,"Choose a valid enrollment or public key file.",Toast.LENGTH_LONG).show();}
    }
    private void issue(String input,boolean reset) {
        try { String user=Accounts.name(input); generatedPassword=accounts.issue(user,reset); generatedFor=user; draw(); }
        catch (IllegalArgumentException|IllegalStateException problem) { Toast.makeText(this,problem.getMessage(),Toast.LENGTH_LONG).show(); }
    }
    private void copyPassword() {
        if (generatedPassword == null) return;
        ClipData clip = ClipData.newPlainText("OCR reader password", generatedPassword);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
        clip.getDescription().setExtras(extras);
        getSystemService(ClipboardManager.class).setPrimaryClip(clip);
        Toast.makeText(this, "Password copied.", Toast.LENGTH_SHORT).show();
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
    }
    private void clearIssued() {generatedPassword=null;generatedFor=null;}
    @Override public void onResume() {
        super.onResume();
        if (HostService.currentTunnel == null) RestoreStandby.ifEnabled(this);
        if (status == null || displayedStandby != settings.standby() || displayedHosting != settings.hosting()) draw();
        handler.post(refresh);
    }

    @Override public void onPause() {
        handler.removeCallbacks(refresh);
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (readerInput != null) out.putString("readerDraft", readerInput.getText().toString());
        if (ownerInput == null) return;
        // Only a valid public key goes into the saved state, even if a private key was pasted accidentally.
        try {
            org.json.JSONObject key = new org.json.JSONObject(ownerInput.getText().toString());
            if (key.has("d")) return;
            Commands.publicKey(key);
            org.json.JSONObject publicOnly = new org.json.JSONObject().put("kty", "EC").put("crv", "P-256")
                    .put("x", key.getString("x")).put("y", key.getString("y"));
            out.putString("publicOwnerDraft", publicOnly.toString());
        } catch (Exception incompleteDraft) { /* Incomplete input stays in memory across ordinary pauses. */ }
    }

    @Override protected void onDestroy() {
        if (activeDialog != null) activeDialog.dismiss();
        clearIssued();
        super.onDestroy();
    }
}
