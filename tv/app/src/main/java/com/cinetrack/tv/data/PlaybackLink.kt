package com.cinetrack.tv.data

import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Each player owns one connection. Commands run only on the calling UI coroutine. */
object PlaybackLink {
    private val client = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .pingInterval(10, TimeUnit.SECONDS)
        .followRedirects(false)
        .build()

    suspend fun connect(
        baseUrl: String,
        snapshot: () -> JSONObject,
        command: (String, Long) -> Unit
    ) {
        val request = runCatching {
            Request.Builder().url(baseUrl.trimEnd('/') + "/api/desktop/player").build()
        }.getOrNull() ?: return
        var retry = 1500L
        while (true) {
            val messages = Channel<String>(16)
            val socket = client.newWebSocket(request, object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (text.length <= 256) messages.trySend(text)
                }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    messages.close()
                }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    messages.close()
                }
            })
            try {
                var ticks = 0
                while (true) {
                    val packet = messages.tryReceive()
                    if (packet.isClosed) break
                    packet.getOrNull()?.let { text ->
                        val payload = runCatching { JSONObject(text) }.getOrNull() ?: return@let
                        command(payload.optString("action"), payload.optLong("seconds", -1))
                        ticks = 0
                    }
                    if (ticks++ % 5 == 0 && !socket.send(snapshot().toString())) break
                    delay(200)
                }
                if (ticks > 30) retry = 1500L
            } finally {
                messages.cancel()
                socket.close(1000, "Player closed")
            }
            delay(retry)
            retry = (retry * 2).coerceAtMost(30000L)
        }
    }
}
