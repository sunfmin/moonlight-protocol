import Foundation
import Testing

@testable import MoonlightProtocol

/// Every shared vector decodes and encodes to its canonical JSON, or is rejected.
@Test(arguments: vectors.map(\.name))
func vector(_ name: String) throws {
  let v = vectors.first { $0.name == name }!
  let input = Data(v.json.utf8)
  guard let canonical = v.canonical else {
    #expect(throws: (any Error).self) { try roundTrip(v.type, input) }
    return
  }
  let encoded = try roundTrip(v.type, input)
  let got = try JSONSerialization.jsonObject(with: encoded) as! NSDictionary
  let want = try JSONSerialization.jsonObject(with: Data(canonical.utf8)) as! NSDictionary
  #expect(got == want)
}

@Test func errorCodesCarryTheirHTTPStatus() {
  #expect(ErrorCode.staleElementReference.httpStatus == 404)
  #expect(ErrorCode(rawValue: "unsupported operation") == .unsupportedOperation)
}

/// Every shared verification judges its capture as the profile's binding rule says.
@Test(arguments: verifications.map(\.name))
func verification(_ name: String) throws {
  let v = verifications.first { $0.name == name }!
  let decoder = JSONDecoder()
  let target = try decoder.decode(Target.self, from: Data(v.target.utf8))
  let capture = try decoder.decode(Capture.self, from: Data(v.capture.utf8))
  let latest = try v.latest.map { try decoder.decode(SceneState.self, from: Data($0.utf8)) }
  switch capture.verify(target, latest: latest) {
  case .success(let environment): #expect(v.expect == nil && environment.rawValue == v.satisfied)
  case .failure(let reason): #expect(reason.rawValue == v.expect)
  }
}
