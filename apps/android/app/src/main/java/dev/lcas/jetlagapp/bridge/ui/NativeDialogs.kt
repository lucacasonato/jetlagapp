package dev.lcas.jetlagapp.bridge.ui

import android.app.Activity
import android.app.DatePickerDialog
import android.app.PendingIntent
import android.app.TimePickerDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.PopupMenu
import androidx.appcompat.app.AlertDialog
import dev.lcas.jetlagapp.bridge.ActionSheetOptions
import dev.lcas.jetlagapp.bridge.MenuOptions
import dev.lcas.jetlagapp.bridge.MessageArgs
import dev.lcas.jetlagapp.bridge.NativeActionStyle
import dev.lcas.jetlagapp.bridge.NativeAlert
import dev.lcas.jetlagapp.bridge.PickDateTimeOptions
import dev.lcas.jetlagapp.bridge.SettingsKind
import dev.lcas.jetlagapp.bridge.SharePayload
import dev.lcas.jetlagapp.push.NativeText
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * System UI behind `bridge.ui` and `bridge.share` (05 §1.4): dialogs, a popup
 * menu, the date and time pickers, the share sheet and the settings screens.
 * Text comes from the generated `strings.xml` by message key. Every function
 * runs on the main thread.
 */
object NativeDialogs {
    private fun text(context: Context, key: String, args: MessageArgs?): String =
        NativeText.resolve(context, key, args ?: emptyMap()) ?: key

    /** Alerts hold up to three buttons: the cancel action, and the first two others. */
    fun alert(activity: Activity, alert: NativeAlert, done: (String?) -> Unit) {
        val cancel = alert.actions.firstOrNull { it.style == NativeActionStyle.Cancel }
        val others = alert.actions.filter { it.style != NativeActionStyle.Cancel }
        require(others.size <= 2) { "an alert has at most three actions" }
        var finished = false
        val finish: (String?) -> Unit = { id ->
            if (!finished) {
                finished = true
                done(id)
            }
        }
        val builder = AlertDialog.Builder(activity)
            .setTitle(text(activity, alert.titleKey, alert.args))
        alert.messageKey?.let { builder.setMessage(text(activity, it, alert.args)) }
        builder.setCancelable(cancel != null)
        builder.setOnCancelListener { finish(cancel?.id) }
        cancel?.let { builder.setNegativeButton(text(activity, it.labelKey, it.args)) { _, _ -> finish(it.id) } }
        others.getOrNull(0)?.let { builder.setPositiveButton(text(activity, it.labelKey, it.args)) { _, _ -> finish(it.id) } }
        others.getOrNull(1)?.let { builder.setNeutralButton(text(activity, it.labelKey, it.args)) { _, _ -> finish(it.id) } }
        builder.show()
    }

    /** The index of the chosen action in `options.actions`, or null when dismissed. */
    fun actionSheet(activity: Activity, options: ActionSheetOptions, done: (Int?) -> Unit) {
        // Cancel actions are the dialog's own dismissal on Android.
        val indexed = options.actions.withIndex().filter { it.value.style != NativeActionStyle.Cancel }
        var finished = false
        val finish: (Int?) -> Unit = { index ->
            if (!finished) {
                finished = true
                done(index)
            }
        }
        val builder = AlertDialog.Builder(activity)
        options.titleKey?.let { builder.setTitle(text(activity, it, options.args)) }
        builder.setItems(indexed.map { text(activity, it.value.labelKey, it.value.args) }.toTypedArray()) { _, which ->
            finish(indexed[which].index)
        }
        builder.setOnCancelListener { finish(null) }
        builder.show()
    }

    /**
     * A popup menu at the anchor rectangle, given in CSS pixels of the page.
     * [webView] places the rectangle in the activity's window.
     */
    fun menu(activity: Activity, webView: View, options: MenuOptions, done: (String?) -> Unit) {
        val density = activity.resources.displayMetrics.density
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        val origin = IntArray(2)
        webView.getLocationInWindow(origin)
        val contentOrigin = IntArray(2)
        content.getLocationInWindow(contentOrigin)
        val anchor = View(activity)
        val width = (options.anchor.width * density).toInt().coerceAtLeast(1)
        val height = (options.anchor.height * density).toInt().coerceAtLeast(1)
        anchor.layoutParams = FrameLayout.LayoutParams(width, height)
        anchor.x = (options.anchor.x * density).toFloat() + origin[0] - contentOrigin[0]
        anchor.y = (options.anchor.y * density).toFloat() + origin[1] - contentOrigin[1]
        content.addView(anchor)

        var finished = false
        val finish: (String?) -> Unit = { id ->
            if (!finished) {
                finished = true
                content.removeView(anchor)
                done(id)
            }
        }
        val popup = PopupMenu(activity, anchor)
        options.items.forEachIndexed { index, item ->
            popup.menu.add(0, index, index, text(activity, item.labelKey, item.args))
        }
        popup.setOnMenuItemClickListener { entry ->
            finish(options.items[entry.itemId].id)
            true
        }
        popup.setOnDismissListener { finish(null) }
        popup.show()
    }

    /** The picked date and time as an RFC 9557 string, or null when cancelled. */
    fun pickDateTime(activity: Activity, options: PickDateTimeOptions, done: (String?) -> Unit) {
        val zone = ZoneId.of(options.zone)
        val start = ZonedDateTime.parse(options.value).withZoneSameInstant(zone)
        var finished = false
        val finish: (String?) -> Unit = { value ->
            if (!finished) {
                finished = true
                done(value)
            }
        }
        val date = DatePickerDialog(
            activity,
            { _, year, month, day ->
                val time = TimePickerDialog(
                    activity,
                    { _, hour, minute ->
                        val picked = ZonedDateTime.of(LocalDate.of(year, month + 1, day), LocalTime.of(hour, minute), zone)
                        finish(format(picked))
                    },
                    start.hour,
                    start.minute,
                    android.text.format.DateFormat.is24HourFormat(activity),
                )
                time.setOnCancelListener { finish(null) }
                time.show()
            },
            start.year,
            start.monthValue - 1,
            start.dayOfMonth,
        )
        date.setOnCancelListener { finish(null) }
        date.show()
    }

    private val offsetDateTime = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssxxx")

    /** "2026-12-24T09:00:00+01:00[Europe/Paris]": the offset and the zone id. */
    fun format(value: ZonedDateTime): String = value.format(offsetDateTime) + "[${value.zone.id}]"

    /**
     * Opens the system share sheet. [done] gets true when the user chose a
     * target, false when the sheet was dismissed: the chooser tells us which
     * target was chosen and nothing else.
     */
    fun share(activity: Activity, payload: SharePayload, awaitReturn: (check: () -> Unit) -> Unit, done: (Boolean) -> Unit) {
        val parts = listOfNotNull(payload.textKey?.let { text(activity, it, payload.args) }, payload.url)
        if (parts.isEmpty()) return done(false)
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, parts.joinToString("\n"))
        var chosen = false
        val action = "${activity.packageName}.SHARE_TARGET_CHOSEN"
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                chosen = true
            }
        }
        activity.registerReceiver(receiver, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
        val callback = PendingIntent.getBroadcast(
            activity,
            0,
            Intent(action).setPackage(activity.packageName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        // The activity resumes when the sheet closes, after a chosen target's broadcast.
        awaitReturn {
            runCatching { activity.unregisterReceiver(receiver) }
            done(chosen)
        }
        activity.startActivity(Intent.createChooser(send, null, callback.intentSender))
    }

    fun openSettings(activity: Activity, kind: SettingsKind) {
        val intent = when (kind) {
            SettingsKind.Notifications ->
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
            SettingsKind.App, SettingsKind.Location ->
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null))
        }
        activity.startActivity(intent)
    }
}
