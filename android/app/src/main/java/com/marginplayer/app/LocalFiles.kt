package com.marginplayer.app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * The user's own audio files (Your Files), same idea as electron/localFiles.ts.
 *
 * The user picks folders with Android's folder picker (the app keeps read
 * access to them, nothing else). They are scanned for audio files; tags come
 * from MediaMetadataRetriever. Each file becomes a track `local:<hash>`, played
 * by LocalPlayer. Covers are saved small in the app's files and shown to the
 * interface at https://appassets.androidplatform.net/local-covers/<hash>.jpg.
 */
class LocalFiles(private val context: Context, private val onChange: (JSONObject) -> Unit) {
    private class Entry(val uri: String, val modified: Long, val track: JSONObject)

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val store = File(context.filesDir, "local-library.json")
    val coverDir = File(context.filesDir, "local-covers")

    /** folder tree URI → name shown */
    private val folders = LinkedHashMap<String, String>()
    private var files = HashMap<String, Entry>()
    @Volatile private var scanning = false
    private var rescanAgain = false
    private val waiting = ArrayList<(JSONObject) -> Unit>()

    init {
        try {
            val d = JSONObject(store.readText())
            d.optJSONArray("folders")?.let { a ->
                for (i in 0 until a.length()) {
                    val f = a.getJSONObject(i)
                    folders[f.getString("uri")] = f.optString("name")
                }
            }
            d.optJSONObject("files")?.let { o ->
                for (id in o.keys()) {
                    val f = o.getJSONObject(id)
                    files[id] = Entry(f.getString("uri"), f.optLong("modified"), f.getJSONObject("track"))
                }
            }
        } catch (_: Exception) {
            // first run
        }
    }

    /** Content URI of a track, to play it */
    fun uriOf(videoId: String): Uri? = files[videoId]?.uri?.let(Uri::parse)

    /** Cover of a track as a file (for the notification), from its interface URL */
    fun coverFile(url: String): File? {
        val name = url.substringAfter("/local-covers/", "").substringBefore('?').takeIf { it.isNotEmpty() } ?: return null
        return File(coverDir, name).takeIf { it.exists() }
    }

    fun library(): JSONObject {
        val tracks = files.values.map { it.track }.sortedWith(
            compareBy<JSONObject>({ it.optString("artist").lowercase() }, { it.optString("album").lowercase() }, { it.optString("title").lowercase() })
        )
        return JSONObject()
            .put("folders", JSONArray(folders.values.toList()))
            .put("tracks", JSONArray(tracks))
            .put("mediaBase", "")
            .put("scanning", scanning)
    }

    /** Answer of the folder picker (MainActivity.onActivityResult) */
    fun folderPicked(tree: Uri?, done: (JSONObject) -> Unit) {
        if (tree == null) {
            done(library())
            return
        }
        try {
            context.contentResolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (e: Exception) {
            DebugLog.add("local: no lasting access to $tree: ${e.message}")
        }
        val key = tree.toString()
        if (!folders.containsKey(key)) folders[key] = folderName(tree)
        save()
        rescan(done)
    }

    /** `folder` is the name shown in the interface */
    fun remove(folder: String, done: (JSONObject) -> Unit) {
        val key = folders.entries.firstOrNull { it.value == folder }?.key
        if (key != null) {
            folders.remove(key)
            try {
                context.contentResolver.releasePersistableUriPermission(Uri.parse(key), Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: Exception) {}
            save()
        }
        rescan(done)
    }

    fun rescan(done: ((JSONObject) -> Unit)? = null) {
        done?.let { waiting.add(it) }
        if (scanning) {
            rescanAgain = true
            return
        }
        scanning = true
        val roots = folders.keys.toList()
        val known = HashMap(files)
        io.execute {
            val next = HashMap<String, Entry>()
            var changed = 0
            for (root in roots) {
                try {
                    val tree = Uri.parse(root)
                    walk(tree, DocumentsContract.getTreeDocumentId(tree), 0) { uri, modified, cover ->
                        val id = idFor(uri.toString())
                        val old = known[id]
                        next[id] = if (old != null && old.modified == modified) {
                            old
                        } else {
                            changed++
                            Entry(uri.toString(), modified, readTrack(uri, id, cover))
                        }
                        if (changed > 0 && changed % 40 == 0) {
                            val partial = HashMap(next)
                            main.post {
                                files = partial
                                onChange(library())
                            }
                        }
                    }
                } catch (e: Exception) {
                    // access lost (the folder was deleted, or the SD card removed)
                    DebugLog.add("local: can't read $root: ${e.message}")
                }
            }
            main.post {
                files = next
                scanning = false
                save()
                val lib = library()
                onChange(lib)
                val callbacks = ArrayList(waiting)
                waiting.clear()
                callbacks.forEach { it(lib) }
                if (rescanAgain) {
                    rescanAgain = false
                    rescan()
                }
            }
        }
    }

    // ---- reading the folders ----------------------------------------------------

    private fun walk(tree: Uri, docId: String, depth: Int, found: (Uri, Long, Uri?) -> Unit) {
        if (depth > 12) return
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        val audio = ArrayList<Pair<Uri, Long>>()
        val dirs = ArrayList<String>()
        var cover: Uri? = null
        context.contentResolver.query(children, cols, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0) ?: continue
                val name = c.getString(1) ?: ""
                val mime = c.getString(2) ?: ""
                val modified = if (c.isNull(3)) 0L else c.getLong(3)
                if (name.startsWith(".")) continue
                val ext = name.substringAfterLast('.', "").lowercase()
                when {
                    mime == DocumentsContract.Document.MIME_TYPE_DIR -> dirs.add(id)
                    ext in AUDIO_EXT || (mime.startsWith("audio/") && ext !in setOf("m3u", "m3u8", "pls")) ->
                        audio.add(DocumentsContract.buildDocumentUriUsingTree(tree, id) to modified)
                    name.lowercase() in FOLDER_COVERS && cover == null ->
                        cover = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                }
            }
        }
        for ((uri, modified) in audio) found(uri, modified, cover)
        for (d in dirs) walk(tree, d, depth + 1, found)
    }

    private fun readTrack(uri: Uri, id: String, folderCover: Uri?): JSONObject {
        val name = fileName(uri).substringBeforeLast('.')
        val dash = name.indexOf(" - ")
        var title = if (dash > 0) name.substring(dash + 3) else name
        var artist = if (dash > 0) name.substring(0, dash) else "Unknown artist"
        var album: String? = null
        var duration = 0.0
        var hasCover = false
        val hash = id.removePrefix("local:")
        val coverFile = File(coverDir, "$hash.jpg")
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(context, uri)
            r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)?.trim()?.takeIf { it.isNotEmpty() }?.let { title = it }
            (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
                ?: r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST))
                ?.trim()?.takeIf { it.isNotEmpty() }?.let { artist = it }
            album = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)?.trim()?.takeIf { it.isNotEmpty() }
            duration = (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: 0.0) / 1000
            r.embeddedPicture?.let { hasCover = saveCover(BitmapFactory.decodeByteArray(it, 0, it.size), coverFile) }
        } catch (e: Exception) {
            DebugLog.add("local: can't read tags of ${fileName(uri)}: ${e.message}")
        } finally {
            try { r.release() } catch (_: Exception) {}
        }
        if (!hasCover && folderCover != null) {
            hasCover = try {
                context.contentResolver.openInputStream(folderCover)?.use { saveCover(BitmapFactory.decodeStream(it), coverFile) } ?: false
            } catch (_: Exception) {
                false
            }
        }
        if (!hasCover) coverFile.delete()
        val secs = Math.round(duration)
        val cover = if (hasCover) "https://appassets.androidplatform.net/local-covers/$hash.jpg?v=${System.currentTimeMillis() / 1000}" else ""
        return JSONObject()
            .put("videoId", id)
            .put("title", title)
            .put("artist", artist)
            .put("album", album ?: JSONObject.NULL)
            .put("duration", secs)
            .put("durationText", "${secs / 60}:${(secs % 60).toString().padStart(2, '0')}")
            .put("thumbnail", cover)
            .put("thumbnailHd", cover)
    }

    private fun saveCover(bitmap: Bitmap?, file: File): Boolean {
        if (bitmap == null) return false
        return try {
            coverDir.mkdirs()
            val scale = minOf(1.0, 600.0 / maxOf(bitmap.width, bitmap.height))
            val small = if (scale < 1) {
                Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true)
            } else bitmap
            file.outputStream().use { small.compress(Bitmap.CompressFormat.JPEG, 88, it) }
            true
        } catch (e: Exception) {
            false
        }
    }

    private fun fileName(uri: Uri): String =
        Uri.decode(DocumentsContract.getDocumentId(uri)).substringAfterLast('/').substringAfterLast(':')

    private fun folderName(tree: Uri): String {
        // "primary:Music/Albums" → "Music/Albums"; SD cards keep their id in front
        val id = Uri.decode(DocumentsContract.getTreeDocumentId(tree))
        val path = id.substringAfter(':', id)
        val base = when {
            path.isEmpty() -> "Phone storage"
            id.startsWith("primary:") -> path
            else -> "${id.substringBefore(':')} › $path"
        }
        // two picks of the same name stay apart in the list
        var name = base
        var n = 2
        while (folders.containsValue(name)) name = "$base (${n++})"
        return name
    }

    private fun save() {
        val f = JSONObject()
        for ((id, e) in files) f.put(id, JSONObject().put("uri", e.uri).put("modified", e.modified).put("track", e.track))
        val dirs = JSONArray()
        for ((uri, name) in folders) dirs.put(JSONObject().put("uri", uri).put("name", name))
        val data = JSONObject().put("folders", dirs).put("files", f).toString()
        io.execute {
            try {
                store.writeText(data)
            } catch (e: Exception) {
                DebugLog.add("local: can't save the library: ${e.message}")
            }
        }
    }

    companion object {
        private val AUDIO_EXT = setOf("mp3", "flac", "m4a", "aac", "ogg", "opus", "wav", "aiff", "aif", "wma", "mka")
        private val FOLDER_COVERS = setOf("cover.jpg", "folder.jpg", "front.jpg", "album.jpg", "cover.png", "folder.png")

        fun idFor(uri: String): String {
            val digest = MessageDigest.getInstance("SHA-1").digest(uri.toByteArray())
            return "local:" + digest.joinToString("") { "%02x".format(it) }.substring(0, 16)
        }
    }
}
