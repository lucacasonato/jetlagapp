package dev.lcas.jetlagapp.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** FCM entry point (05 §7.1). Messages are data-only; see `PushHandler`. */
class JetlagMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        PushHandler.handle(applicationContext, message.data)
    }

    override fun onNewToken(token: String) {
        JetlagPushPlugin.emitTokenRefresh(applicationContext, token)
    }
}
