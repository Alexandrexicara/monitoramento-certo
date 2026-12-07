package com.prografuture.assistpromonitor

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {
    private val captureRequest = 4101
    private lateinit var api: EditText
    private lateinit var token: EditText
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        api = findViewById(R.id.apiUrl)
        token = findViewById(R.id.collectorToken)
        status = findViewById(R.id.status)
        val prefs = getSharedPreferences("monitor", Context.MODE_PRIVATE)
        api.setText(prefs.getString("api", "https://monitor-aviator-api.onrender.com"))
        token.setText(prefs.getString("token", ""))
        findViewById<Button>(R.id.startCapture).setOnClickListener {
            prefs.edit().putString("api", api.text.toString().trim()).putString("token", token.text.toString()).apply()
            val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            startActivityForResult(manager.createScreenCaptureIntent(), captureRequest)
        }
    }

    @Deprecated("Android callback kept for the initial capture-permission flow")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != captureRequest) return
        status.text = if (resultCode == Activity.RESULT_OK) {
            "Captura autorizada. O módulo OCR móvel será iniciado nesta versão do monitor."
        } else {
            "Captura não autorizada. O Android exige confirmação para ler outra tela."
        }
    }
}
