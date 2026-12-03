package org.freedf.ocr;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.*;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=33, application=android.app.Application.class)
public class PhoneOnboardingTest {
    private static TextView find(View view,String value,boolean hint){
        if(view instanceof TextView){
            TextView t=(TextView)view;
            if(value.contentEquals(String.valueOf(hint?t.getHint():t.getText())))return t;
        }
        if(view instanceof ViewGroup){
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++){TextView v=find(group.getChildAt(i),value,hint);if(v!=null)return v;}
        }
        return null;
    }
    private static TextView element(MainActivity a,String text,boolean hint){
        TextView v=find(a.findViewById(android.R.id.content),text,hint);assertNotNull(text,v);return v;
    }
    private static void waitFor(MainActivity a,String text)throws Exception{
        for(int i=0;i<200;i++){
            Shadows.shadowOf(Looper.getMainLooper()).idle();
            if(find(a.findViewById(android.R.id.content),text,false)!=null)return;
            Thread.sleep(20);
        }
        fail("Screen did not show "+text);
    }
    @Test public void importEnrollRegisterAndRestoreWithoutLocalPassword()throws Exception{
        ActivityController<MainActivity> controller=Robolectric.buildActivity(MainActivity.class).setup();
        MainActivity a=controller.get();
        assertNull(find(a.findViewById(android.R.id.content),"Admin password",true));
        element(a,"Import owner public key",false).performClick();
        assertEquals(Intent.ACTION_OPEN_DOCUMENT,Shadows.shadowOf(a).getNextStartedActivityForResult().intent.getAction());
        JSONObject key=new JSONObject().put("kty","EC").put("crv","P-256")
            .put("x","fTnYS_n4yQhm_gwx01eiu8Cb16fl7G4QYU6kXVRb7T8").put("y","tbhvNWLA7KKbdneM7TZ7rCLx_p0iKr-0CUIiiNYs_h8");
        File file=new File(a.getCacheDir(),"public-test-key.json");
        Files.write(file.toPath(),new JSONObject().put("ownerPublicKey",key).put("deviceId",Wireless.id(key)).toString().getBytes(StandardCharsets.UTF_8));
        controller.pause();
        a.onActivityResult(701,Activity.RESULT_OK,new Intent().setData(Uri.fromFile(file)));
        controller.resume();
        waitFor(a,"Enroll this phone");
        assertEquals(key.getString("x"),new JSONObject(element(a,"Owner public JWK",true).getText().toString()).getString("x"));
        element(a,"Enroll this phone",false).performClick();
        assertTrue(new Wireless(a).enrolled());assertTrue(new Wireless(a).standby());
        assertEquals(Wireless.id(key),new Wireless(a).device());
        assertEquals("org.freedf.ocr.HostService",Shadows.shadowOf(a).getNextStartedService().getComponent().getClassName());
        element(a,"Reader name",true).setText("Classmate");
        element(a,"Register and generate password",false).performClick();
        assertNotNull(element(a,"Reveal generated password",false));
        assertTrue(Accounts.get(a).readers().contains("classmate"));
        assertEquals(0, a.getWindow().getAttributes().flags & android.view.WindowManager.LayoutParams.FLAG_SECURE);
        EditText name = (EditText) element(a,"Reader name",true);
        assertArrayEquals(new String[]{View.AUTOFILL_HINT_USERNAME}, name.getAutofillHints());
        name.setText("Next reader in progress");
        element(a,"Copy generated password",false).performClick();
        android.content.ClipData clip = a.getSystemService(android.content.ClipboardManager.class).getPrimaryClip();
        assertNotNull(clip);
        assertTrue(clip.getDescription().getExtras().getBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE));
        assertTrue(clip.getItemAt(0).getText().length() >= 24);
        element(a,"Revoke classmate",false).performClick();
        android.app.AlertDialog confirmation = org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(confirmation.isShowing());
        assertEquals(0,confirmation.getWindow().getAttributes().flags & android.view.WindowManager.LayoutParams.FLAG_SECURE);
        controller.pause().resume();
        assertTrue(confirmation.isShowing());
        confirmation.dismiss();
        assertEquals("Next reader in progress", element(a,"Reader name",true).getText().toString());
        assertNull(find(a.findViewById(android.R.id.content),"Admin password",true));
        assertNotNull(element(a,"Reveal generated password",false));
        assertNotNull(element(a,"Copy public address",false));
        assertNotNull(element(a,"Register and generate password",false));
        // Discard any visible-activity fallback request before exercising the update receiver.
        while(Shadows.shadowOf(a).getNextStartedService()!=null){}
        RestoreStandby restore=new RestoreStandby();
        restore.onReceive(a,new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertEquals("org.freedf.ocr.HostService",Shadows.shadowOf(a).getNextStartedService().getComponent().getClassName());
        new Wireless(a).enabled(false);
        restore.onReceive(a,new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertNull(Shadows.shadowOf(a).getNextStartedService());
        controller.pause().stop().destroy();
    }
}



