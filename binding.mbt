// The binding rules of profile/moonlight.profile.json ("binding"), checked by
// its verifications in vectors_generated_test.mbt.

///|
/// True when the runtime serves the target: the same platform and device
/// family, running on device.
pub fn Runtime::satisfies(self : Runtime, target : Target) -> Bool {
  self.platform == target.platform &&
  self.device_family == target.device_family &&
  self.environment == Device
}

///|
/// None when the capture satisfies the target, else why not. `latest` is the
/// newest state the client knows of the capture's session.
pub fn Capture::verify(
  self : Capture,
  target : Target,
  latest? : SceneState,
) -> Reason? {
  guard self.state.observation is Some(o) else {
    return Some(UnknownProvenance)
  }
  guard o.target == Some(target) && o.runtime.satisfies(target) else {
    return Some(TargetMismatch)
  }
  let within = fn(pixels : Int32, points : Int32) {
    (pixels.to_double() - points.to_double() * o.scale).abs() < 1.0
  }
  guard within(self.pixel_width, o.bounds.width) &&
    within(self.pixel_height, o.bounds.height) else {
    return Some(InconsistentObservation)
  }
  guard latest is Some(l) else { return None }
  guard l.provider == self.state.provider &&
    l.session == self.state.session &&
    l.observation is Some(lo) &&
    lo.target == o.target &&
    lo.runtime == o.runtime else {
    return Some(InconsistentObservation)
  }
  if self.state.frame < l.frame {
    Some(StaleObservation)
  } else {
    None
  }
}
