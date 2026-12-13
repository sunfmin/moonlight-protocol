// swift-tools-version:5.9
// Swift bindings of the Moonlight WebDriver profile, generated from profile/moonlight.profile.json.
import PackageDescription

let package = Package(
  name: "MoonlightProtocol",
  products: [.library(name: "MoonlightProtocol", targets: ["MoonlightProtocol"])],
  targets: [
    .target(name: "MoonlightProtocol", path: "swift/Sources/MoonlightProtocol"),
    .testTarget(
      name: "MoonlightProtocolTests", dependencies: ["MoonlightProtocol"],
      path: "swift/Tests/MoonlightProtocolTests"),
  ]
)
