import FardeskModels
import FardeskStore
import Foundation
#if os(iOS)
import UserNotifications
import WidgetKit
#endif

extension AppServices {
    /// True while the lock screen or the privacy cover is up: nothing is read aloud and the microphone stays closed.
    /// The demo has nothing real to protect, like the lock screen itself.
    var voiceBlockedByLock: Bool { demo.running == nil && (lock.isLocked || lock.showsCover) }

    /// Brings everything that sits above the app in line with the lock: the lock window on iOS, the open sheets on the Mac;
    /// and stops the voice, which must not speak or listen behind a lock.
    func syncLockScreen() {
        let blocked = voiceBlockedByLock
        if blocked { voice.stop() }
        #if os(iOS)
        lockWindow.sync(shown: blocked)
        #else
        if blocked { LockSheets.closeAll() }
        #endif
    }

    /// Everything outside the app that follows the lock: the widget timelines, the pinned Live Activity (which goes
    /// stale at the lock time) and the notification actions (which open the app while a lock is on).
    func wireLock() {
        lock.onScreenChange = { [weak self] in self?.syncLockScreen() }
        #if os(iOS)
        let activity = liveActivity
        var lastMode: AppLockMode?
        lock.onSnapshot = { snapshot in
            WidgetCenter.shared.reloadAllTimelines()
            activity.applyLock(staleAt: snapshot.lockTime())
            guard snapshot.mode != lastMode else { return }
            lastMode = snapshot.mode
            UNUserNotificationCenter.current().setNotificationCategories(PushCategories.categories(for: snapshot.mode))
        }
        #endif
    }
}
