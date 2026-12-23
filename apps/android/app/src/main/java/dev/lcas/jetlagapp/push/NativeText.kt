package dev.lcas.jetlagapp.push

import android.content.Context
import dev.lcas.jetlagapp.bridge.MessageArgs
import kotlinx.serialization.json.jsonPrimitive

/**
 * Text for local notifications, from the generated `strings.xml`
 * (`messages/en/native.json`, 05 §15.4). A message key such as
 * `native.reminder.answer.twoMinutes` names the resources `<key>.title` and
 * `<key>.body`. Native messages take at most one argument, so which value goes
 * where is never in doubt.
 */
object NativeText {
    fun resolve(context: Context, key: String, args: MessageArgs): String? {
        val name = key.replace('.', '_')
        val id = context.resources.getIdentifier(name, "string", context.packageName)
        if (id == 0) return null
        val values = args.entries.sortedBy { it.key }.map { it.value.jsonPrimitive.content }
        return if (values.isEmpty()) context.getString(id) else context.getString(id, *values.toTypedArray())
    }

    /** The string for a fixed key from `native.json`, such as a channel name. */
    fun plain(context: Context, key: String): String =
        resolve(context, key, emptyMap()) ?: key
}
