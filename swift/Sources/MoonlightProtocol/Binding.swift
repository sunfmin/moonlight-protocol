// The binding rules of profile/moonlight.profile.json ("binding"), checked by
// its verifications in Tests/MoonlightProtocolTests.

/// A capture's Reason is the failure of `Capture.verify`.
extension Reason: Error {}

extension Target {
  /// True when the target accepts the environment: those `accept` lists, or device alone when it lists none.
  public func accepts(_ environment: Environment) -> Bool {
    accept?.contains(environment) ?? (environment == .device)
  }
}

extension Runtime {
  /// True when the runtime serves the target: the same platform and device family on device, or the
  /// same platform in another family's compatibility mode where the target accepts it. A simulator or
  /// a virtual machine never does.
  public func satisfies(_ target: Target) -> Bool {
    guard platform == target.platform, target.accepts(environment) else { return false }
    switch environment {
    case .device: return deviceFamily == target.deviceFamily
    case .compatibility: return true
    case .simulator, .virtualMachine: return false
    }
  }
}

extension Capture {
  /// The runtime's environment, device or compatibility, when the capture satisfies the target,
  /// else the Reason why not. `latest` is the newest state the client knows of the capture's session.
  public func verify(_ target: Target, latest: SceneState? = nil) -> Result<Environment, Reason> {
    guard let o = state.observation else { return .failure(.unknownProvenance) }
    guard o.target == target, o.runtime.satisfies(target) else { return .failure(.targetMismatch) }
    func within(_ pixels: Int, _ points: Int) -> Bool { abs(Double(pixels) - Double(points) * o.scale) < 1 }
    guard within(pixelWidth, o.bounds.width), within(pixelHeight, o.bounds.height) else {
      return .failure(.inconsistentObservation)
    }
    guard let l = latest else { return .success(o.runtime.environment) }
    guard l.provider == state.provider, l.session == state.session, let lo = l.observation,
      lo.target == o.target, lo.runtime == o.runtime
    else { return .failure(.inconsistentObservation) }
    return state.frame < l.frame ? .failure(.staleObservation) : .success(o.runtime.environment)
  }
}
