package app.mitei.reminders

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class OpenTaskFileArgs {
    lateinit var target: String
}

@TauriPlugin
class TaskFilesPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun pickFiles(invoke: Invoke) {
        try {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            }
            startActivityForResult(invoke, intent, "filesPicked")
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法打开文件选择器。")
        }
    }

    @ActivityCallback
    fun filesPicked(invoke: Invoke, result: ActivityResult) {
        val files = JSArray()
        try {
            if (result.resultCode == Activity.RESULT_OK) {
                val selected = result.data ?: error("没有收到选取的文件。")
                val uris = linkedSetOf<Uri>()
                selected.data?.let(uris::add)
                selected.clipData?.let { clip ->
                    for (index in 0 until clip.itemCount) clip.getItemAt(index).uri?.let(uris::add)
                }
                val resolver = activity.contentResolver
                for (uri in uris) {
                    resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    val label = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
                        ?: uri.lastPathSegment?.substringAfterLast('/') ?: "本地文件"
                    files.put(JSObject().put("name", label).put("target", uri.toString()))
                }
            }
            invoke.resolve(JSObject().put("files", files))
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法保留所选文件的访问权限。")
        }
    }

    @Command
    fun openFile(invoke: Invoke) {
        try {
            val uri = Uri.parse(invoke.parseArgs(OpenTaskFileArgs::class.java).target)
            require(uri.scheme == "content") { "请通过文件选择器添加文件。" }
            val mime = activity.contentResolver.getType(uri) ?: "*/*"
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(intent)
            invoke.resolve()
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法打开文件。请检查访问权限和默认应用。")
        }
    }
}
