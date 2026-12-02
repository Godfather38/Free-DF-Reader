package org.freedf.ocr;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class RestoreStandby extends BroadcastReceiver {
    static void ifEnabled(Context context) {
        Wireless owner=new Wireless(context);
        if(!owner.standby() || !owner.enrolled())return;
        try {context.startForegroundService(new Intent(context,HostService.class));}
        catch(IllegalStateException restricted){/* A visible app launch also retries the user's saved choice. */}
    }
    @Override public void onReceive(Context context,Intent intent) {
        if(Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction()))ifEnabled(context);
    }
}

