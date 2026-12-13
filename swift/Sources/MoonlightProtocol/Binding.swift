// The binding rules of profile/moonlight.profile.json ("binding"), checked by
// its verifications in Tests/MoonlightProtocolTests.

extension Runtime {
  /// True when the runtime serves the target: the same platform and device family, running on device.
  public func satisfies(_ target: Target) -> Bool {
    platform == target.platform && deviceFamily == target.deviceFamily && environment == .device
  }
}

extension Capture {
  /// Nil when the capture satisfies the target, else why not. `latest` is the newest state
  /// the client knows of the capture's session.
  public func verify(_ target: Target, latest: SceneState? = nil) -> Reason? {
    guard let o = state.observation else { return .unknownProvenance }
    guard o.target == target, o.runtime.satisfies(target) else { return .targetMismatch }
    func within(_ pixels: Int, _ points: Int) -> Bool { abs(Double(pixels) - Double(points) * o.scale) < 1 }
    guard within(pixelWidth, o.bounds.width), within(pixelHeight, o.bounds.height) else { return .inconsistentObservation }
    guard let l = latest else { return nil }
    guard l.provider == state.provider, l.session == state.session, let lo = l.observation,
      lo.target == o.target, lo.runtime == o.runtime
    else { return .inconsistentObservation }
    return state.frame < l.frame ? .staleObservation : nil
  }
}
