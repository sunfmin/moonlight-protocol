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
