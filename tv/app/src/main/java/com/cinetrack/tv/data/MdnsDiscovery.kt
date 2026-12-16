package com.cinetrack.tv.data

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch

data class DiscoveredServer(
    val name: String,
    val url: String
)

class MdnsDiscovery(context: Context) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as NsdManager

    fun discoverServers(api: CineTrackApi, candidateUrls: List<String>): Flow<List<DiscoveredServer>> = callbackFlow {
        val found = linkedMapOf<String, DiscoveredServer>()

        fun emitCurrent() {
            trySend(found.values.toList())
        }

        // 1. Directly probe cinema.local and remembered URLs in parallel
        (listOf("http://cinema.local:8088") + candidateUrls).distinct().forEach { candidate ->
            launch(Dispatchers.IO) {
                if (api.checkHealth(candidate)) {
                    val label = if (candidate.contains("cinema.local")) "CineTrack (cinema.local)" else "Saved Server"
                    synchronized(found) {
                        if (!found.containsKey(candidate)) {
                            found[candidate] = DiscoveredServer(label, candidate)
                        }
                    }
                    emitCurrent()
                }
            }
        }

        // 2. Listen for Android NSD _http._tcp mDNS broadcasts
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceLost(service: NsdServiceInfo) {}

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                val sName = serviceInfo.serviceName.lowercase()
                if (sName.contains("cinetrack") || sName.contains("cinema")) {
                    @Suppress("DEPRECATION")
                    nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(resolved: NsdServiceInfo) {
                            @Suppress("DEPRECATION")
                            val host = resolved.host?.hostAddress ?: return
                            val port = if (resolved.port > 0) resolved.port else 8088
                            val url = "http://$host:$port"
                            synchronized(found) {
                                found[url] = DiscoveredServer(resolved.serviceName, url)
                            }
                            emitCurrent()
                        }
                    })
                }
            }
        }

        runCatching {
            nsdManager.discoverServices("_http._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        }

        awaitClose {
            runCatching { nsdManager.stopServiceDiscovery(listener) }
        }
    }
}
