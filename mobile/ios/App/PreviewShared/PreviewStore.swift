import Foundation
import Security

// 잠긴 상태의 알림 확장도 쓸 수 있게, 첫 잠금 해제 이후 이 기기에서만 접근합니다.
// 원래 로그인/개인 열쇠 저장소의 접근 등급은 변경하지 않습니다.
enum PreviewStore {
    static var query: [String: Any] {
        var result: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.ohabout.mobile.notification-preview", kSecAttrAccount as String: "active"]
        if let group = Bundle.main.object(forInfoDictionaryKey: "OhaboutPreviewKeychainGroup") as? String, !group.contains("$(") {
            result[kSecAttrAccessGroup as String] = group
        }
        return result
    }
    static func read() -> [String: Any]? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
    static func save(_ session: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: session)
        let attrs: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query.merging(attrs) { _, new in new } as CFDictionary, nil) }
        guard status == errSecSuccess else { throw NSError(domain: "OhaboutPreviewStore", code: Int(status)) }
    }
    static func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw NSError(domain: "OhaboutPreviewStore", code: Int(status))
        }
    }
}
