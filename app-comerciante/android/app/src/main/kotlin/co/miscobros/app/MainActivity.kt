package co.miscobros.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Copias de seguridad con el selector de archivos de Android: el usuario escoge Google Drive una
 * vez y Android le presta a la app permiso permanente solo sobre ese archivo. Así no hacen falta
 * claves de Google ni permisos sobre el resto del Drive.
 */
class MainActivity : FlutterActivity() {
    private val hilo = Executors.newSingleThreadExecutor()
    private var espera: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "mis_cobros/telefono")
            .setMethodCallHandler(::atender)
    }

    private fun atender(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "crearArchivo" -> selector(
                Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, call.arguments as String),
                CREAR, result,
            )
            // Drive no siempre conserva el tipo JSON: se muestran todos y la app revisa el contenido.
            "abrirArchivo" -> selector(
                Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*"),
                ABRIR, result,
            )
            "escribir" -> enHilo(result) {
                escribir(Uri.parse(call.argument<String>("uri")!!), call.argument<String>("texto")!!)
                null
            }
            "guardarEnDescargas" -> enHilo(result) {
                guardarEnDescargas(call.argument<String>("nombre")!!, call.argument<String>("texto")!!)
            }
            "abrirEnlace" -> try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(call.arguments as String)))
                result.success(true)
            } catch (e: ActivityNotFoundException) {
                result.success(false)
            }
            else -> result.notImplemented()
        }
    }

    private fun selector(intent: Intent, codigo: Int, result: MethodChannel.Result) {
        if (espera != null) {
            result.error("ocupado", "Ya hay una ventana de archivos abierta.", null)
            return
        }
        espera = result
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, codigo)
        } catch (e: ActivityNotFoundException) {
            espera = null
            result.error("selector", "Este teléfono no tiene selector de archivos.", null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != CREAR && requestCode != ABRIR) {
            @Suppress("DEPRECATION")
            super.onActivityResult(requestCode, resultCode, data)
            return
        }
        val result = espera ?: return
        espera = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            result.success(null)
            return
        }
        enHilo(result) {
            if (requestCode == CREAR) {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
                val drive = uri.authority.orEmpty().startsWith("com.google.android.apps.docs")
                mapOf("uri" to uri.toString(), "drive" to drive)
            } else {
                val entrada = contentResolver.openInputStream(uri) ?: throw IOException("No se pudo abrir el archivo.")
                entrada.use { it.readBytes().toString(Charsets.UTF_8) }
            }
        }
    }

    private fun escribir(uri: Uri, texto: String) {
        // «wt» borra lo anterior: sin eso, una copia más corta dejaría basura al final.
        val salida = contentResolver.openOutputStream(uri, "wt")
            ?: throw IOException("No se pudo abrir el archivo de la copia.")
        salida.use { it.write(texto.toByteArray(Charsets.UTF_8)) }
    }

    /** Un archivo por día en Descargas/MisCobros; sigue ahí aunque se desinstale la app. */
    private fun guardarEnDescargas(nombre: String, texto: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val tabla = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val carpeta = Environment.DIRECTORY_DOWNLOADS + "/MisCobros/"
        val propios = mutableListOf<Pair<String, Uri>>()
        contentResolver.query(
            tabla,
            arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME),
            "${MediaStore.Downloads.RELATIVE_PATH}=? AND ${MediaStore.Downloads.OWNER_PACKAGE_NAME}=?",
            arrayOf(carpeta, packageName),
            "${MediaStore.Downloads.DISPLAY_NAME} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                propios.add(c.getString(1) to ContentUris.withAppendedId(tabla, c.getLong(0)))
            }
        }
        val uri = propios.firstOrNull { it.first == nombre }?.second
            ?: contentResolver.insert(
                tabla,
                ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, nombre)
                    put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    put(MediaStore.Downloads.RELATIVE_PATH, carpeta)
                },
            ) ?: return false
        escribir(uri, texto)
        propios.filter { it.first != nombre }.drop(29).forEach { contentResolver.delete(it.second, null, null) }
        return true
    }

    private fun enHilo(result: MethodChannel.Result, tarea: () -> Any?) {
        hilo.execute {
            try {
                val r = tarea()
                runOnUiThread { result.success(r) }
            } catch (e: Exception) {
                runOnUiThread { result.error("archivo", e.message ?: e.javaClass.simpleName, null) }
            }
        }
    }

    override fun onDestroy() {
        hilo.shutdown()
        super.onDestroy()
    }

    private companion object {
        const val CREAR = 4101
        const val ABRIR = 4102
    }
}
