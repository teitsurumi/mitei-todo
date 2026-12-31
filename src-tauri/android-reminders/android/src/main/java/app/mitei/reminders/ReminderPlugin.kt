package app.mitei.reminders

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class ReminderPayload {
    lateinit var id: String
    lateinit var title: String
    var at: Long = 0
    var active: Boolean = false
}

@InvokeArg
class ReminderArgs {
    lateinit var reminders: List<ReminderPayload>
}

@TauriPlugin(permissions = [
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
])
class ReminderPlugin(private val activity: Activity) : Plugin(activity) {
    override fun onResume(activity: AppCompatActivity) {
        AlarmQueue.wake(activity.applicationContext)
    }

    @Command
    fun replace(invoke: Invoke) {
        try {
            AlarmQueue.replace(activity.applicationContext, invoke.parseArgs(ReminderArgs::class.java).reminders)
            invoke.resolve()
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法调度提醒。")
        }
    }

    @Command
    fun ensurePermission(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissionForAlias("notifications", invoke, "notificationPermissionResult")
        } else {
            notificationPermissionResult(invoke)
        }
    }

    @PermissionCallback
    fun notificationPermissionResult(invoke: Invoke) {
        val granted = AlarmQueue.canNotify(activity)
        if (granted) AlarmQueue.wake(activity.applicationContext)
        invoke.resolve(JSObject().put("granted", granted))
    }
}

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        AlarmQueue.wake(context)
    }
}

private object AlarmQueue {
    private const val CHANNEL = "mitei-task-reminders"
    private const val ACTION = "app.mitei.reminders.DELIVER"

    private data class Entry(val id: String, val title: String, val at: Long, val active: Boolean, val delivered: Boolean) {
        fun json() = JSONObject().put("id", id).put("title", title).put("at", at)
            .put("active", active).put("delivered", delivered)
    }

    private fun notifications(context: Context) = context.getSystemService(NotificationManager::class.java)
    private fun preferences(context: Context) = context.getSharedPreferences("mitei-reminders", Context.MODE_PRIVATE)

    private fun read(context: Context): List<Entry> {
        val array = JSONArray(preferences(context).getString("queue", "[]"))
        return List(array.length()) { index ->
            val item = array.getJSONObject(index)
            Entry(item.getString("id"), item.getString("title"), item.getLong("at"),
                item.optBoolean("active", true), item.optBoolean("delivered"))
        }
    }

    private fun store(context: Context, entries: List<Entry>) {
        val array = JSONArray()
        entries.forEach { array.put(it.json()) }
        check(preferences(context).edit().putString("queue", array.toString()).commit()) {
            "无法保存系统提醒队列。"
        }
    }

    @Synchronized
    fun replace(context: Context, payload: List<ReminderPayload>) {
        val old = read(context).associateBy { it.id }
        val next = payload.map { item ->
            val previous = old[item.id]
            Entry(item.id, item.title, item.at, item.active, previous?.let { it.at == item.at && it.delivered } ?: false)
        }
        store(context, next)
        val current = next.associateBy { it.id }
        old.values.filter { previous -> current[previous.id]?.let { it.active && it.at == previous.at } != true }.forEach {
            notifications(context).cancel(it.id, 0)
        }
        dispatch(context, next)
    }

    @Synchronized
    fun wake(context: Context) {
        try {
            dispatch(context, read(context))
        } catch (error: Exception) {
            Log.e("MiteiReminders", "Unable to dispatch reminders", error)
        }
    }

    fun canNotify(context: Context): Boolean {
        val manager = notifications(context)
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return false
        if (!manager.areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < 26 ||
            manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun dispatch(context: Context, entries: List<Entry>) {
        val manager = notifications(context)
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "待办提醒", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val alarm = context.getSystemService(AlarmManager::class.java)
        val pending = PendingIntent.getBroadcast(
            context, 0, Intent(context, AlarmReceiver::class.java).setAction(ACTION), PendingIntent.FLAG_IMMUTABLE
        )
        alarm.cancel(pending)
        if (!canNotify(context)) return

        val now = System.currentTimeMillis()
        var changed = false
        val updated = entries.map { item ->
            if (!item.active || item.delivered || item.at > now) return@map item
            notify(context, item)
            changed = true
            item.copy(delivered = true)
        }
        if (changed) store(context, updated)
        updated.asSequence().filter { it.active && !it.delivered }.minOfOrNull { it.at }?.let {
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, it, pending)
        }
    }

    @Suppress("DEPRECATION")
    private fun notify(context: Context, item: Entry) {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else Notification.Builder(context)
        builder.setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("待办提醒")
            .setContentText(item.title)
            .setStyle(Notification.BigTextStyle().bigText(item.title))
            .setWhen(item.at)
            .setAutoCancel(true)
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE))
        }
        notifications(context).notify(item.id, 0, builder.build())
    }
}
