package com.throttlelog.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * External automation & handlebar button broadcast contract for Tasker, MacroDroid, or ADB.
 * Supported actions:
 * - com.throttlelog.app.ACTION_START_RIDE
 * - com.throttlelog.app.ACTION_STOP_RIDE
 * - com.throttlelog.app.ACTION_PTT_TRIGGER
 * - com.throttlelog.app.ACTION_SOS_CANCEL
 */
public class ThrottleLogAutomationReceiver extends BroadcastReceiver {
    public static final String ACTION_START_RIDE = "com.throttlelog.app.ACTION_START_RIDE";
    public static final String ACTION_STOP_RIDE = "com.throttlelog.app.ACTION_STOP_RIDE";
    public static final String ACTION_PTT_TRIGGER = "com.throttlelog.app.ACTION_PTT_TRIGGER";
    public static final String ACTION_SOS_CANCEL = "com.throttlelog.app.ACTION_SOS_CANCEL";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (!ACTION_START_RIDE.equals(action)
            && !ACTION_STOP_RIDE.equals(action)
            && !ACTION_PTT_TRIGGER.equals(action)
            && !ACTION_SOS_CANCEL.equals(action)) {
            return;
        }

        boolean delivered = ThrottleLogNativePlugin.deliverAutomationAction(action);
        if (!delivered && ACTION_START_RIDE.equals(action) && context != null) {
            try {
                Intent launch = new Intent(context, MainActivity.class);
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                launch.putExtra("throttlelog_automation_action", action);
                context.startActivity(launch);
            } catch (Exception ignored) {}
        }
    }
}
