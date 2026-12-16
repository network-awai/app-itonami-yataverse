// se-p256: P-256 signing keys in the Secure Enclave of this Mac (21mbp), for the Aozora PDS
// signing broker (scripts/pds-signing-broker.mts, codex:aozora-pds-yataverse, ADR-0093).
//
// The private key is generated inside the Secure Enclave and never leaves it. What is kept in
// the login Keychain (generic password, service "network.awai.yataverse-pds.se-key", account =
// key reference) is CryptoKit's dataRepresentation: a blob wrapped by this Secure Enclave, which
// no other device and no process outside it can turn into a key. Only the public key (compressed
// point) and its fingerprint leave this program.
//
//   se-p256 create <keyRef>      create a key (fails if keyRef exists); prints {keyRef, publicKey}
//   se-p256 pub <keyRef>         prints {keyRef, publicKey}
//   se-p256 serve                line protocol on stdin/stdout:
//                                {"op":"sign","keyRef":..,"msg":<base64>} -> {"sig":<base64 r||s>}
//                                {"op":"pub","keyRef":..}                  -> {"publicKey":<base64>}
//
// Build: swiftc -O -o <out> ops/keystore/se-p256.swift (scripts/pds-signing-broker.mts does it).
import CryptoKit
import Foundation
import Security

let service = "network.awai.yataverse-pds.se-key"

func fail(_ msg: String) -> Never {
  FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
  exit(1)
}

func loadBlob(_ keyRef: String) -> Data? {
  let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                          kSecAttrAccount as String: keyRef, kSecReturnData as String: true]
  var out: CFTypeRef?
  return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
}

func storeBlob(_ keyRef: String, _ blob: Data) -> Bool {
  let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                          kSecAttrAccount as String: keyRef, kSecValueData as String: blob,
                          kSecAttrLabel as String: "Yataverse PDS repo signing key (Secure Enclave wrapped)",
                          kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
  return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
}

func key(_ keyRef: String) throws -> SecureEnclave.P256.Signing.PrivateKey {
  guard let blob = loadBlob(keyRef) else { throw NSError(domain: "se-p256", code: 2, userInfo: [NSLocalizedDescriptionKey: "no key \(keyRef)"]) }
  return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob)
}

func emit(_ obj: [String: String]) {
  let d = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
  FileHandle.standardOutput.write(d + "\n".data(using: .utf8)!)
}

let validRef = try! NSRegularExpression(pattern: "^[a-z0-9][a-z0-9.-]{0,63}$")
func checkRef(_ s: String) -> String {
  if validRef.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) == nil { fail("bad keyRef") }
  return s
}

let args = CommandLine.arguments
guard args.count >= 2 else { fail("usage: se-p256 create|pub <keyRef> | serve") }
guard SecureEnclave.isAvailable else { fail("Secure Enclave not available") }

switch args[1] {
case "create":
  guard args.count == 3 else { fail("usage: se-p256 create <keyRef>") }
  let ref = checkRef(args[2])
  if loadBlob(ref) != nil { fail("key \(ref) exists") }
  do {
    let k = try SecureEnclave.P256.Signing.PrivateKey()
    guard storeBlob(ref, k.dataRepresentation) else { fail("keychain write failed") }
    emit(["keyRef": ref, "publicKey": k.publicKey.compressedRepresentation.base64EncodedString()])
  } catch { fail("create failed: \(error)") }
case "pub":
  guard args.count == 3 else { fail("usage: se-p256 pub <keyRef>") }
  let ref = checkRef(args[2])
  do { emit(["keyRef": ref, "publicKey": try key(ref).publicKey.compressedRepresentation.base64EncodedString()]) }
  catch { fail("\(error)") }
case "serve":
  var cache: [String: SecureEnclave.P256.Signing.PrivateKey] = [:]
  while let line = readLine() {
    guard let d = line.data(using: .utf8), let req = (try? JSONSerialization.jsonObject(with: d)) as? [String: String],
          let op = req["op"], let ref = req["keyRef"] else { emit(["error": "bad-request"]); continue }
    do {
      let k = try cache[ref] ?? key(checkRef(ref))
      cache[ref] = k
      if op == "pub" { emit(["publicKey": k.publicKey.compressedRepresentation.base64EncodedString()]); continue }
      guard op == "sign", let m = req["msg"], let msg = Data(base64Encoded: m) else { emit(["error": "bad-request"]); continue }
      emit(["sig": try k.signature(for: msg).rawRepresentation.base64EncodedString()])
    } catch { emit(["error": "sign-failed"]) }
  }
default:
  fail("unknown command")
}
