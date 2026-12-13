// The binding rules of profile/moonlight.profile.json ("binding"), checked by
// its verifications in vectors_generated_test.mbt.

///|
/// True when the target accepts the environment: those its `accept` lists, or
/// device alone when it lists none.
pub fn Target::accepts(self : Target, environment : Environment) -> Bool {
  match self.accept {
    Some(accepted) => accepted.contains(environment)
    None => environment == Device
  }
}

///|
/// True when the runtime serves the target: the same platform and device
/// family on device, or the same platform in another family's compatibility
/// mode where the target accepts it. A simulator or a virtual machine never
/// does.
pub fn Runtime::satisfies(self : Runtime, target : Target) -> Bool {
  self.platform == target.platform &&
  target.accepts(self.environment) &&
  (match self.environment {
    Device => self.device_family == target.device_family
    Compatibility => true
    Simulator | VirtualMachine => false
  })
}

///|
/// Ok with the runtime's environment, device or compatibility, when the
/// capture satisfies the target, else Err with why not. `latest` is the newest
/// state the client knows of the capture's session.
pub fn Capture::verify(
  self : Capture,
  target : Target,
  latest? : SceneState,
) -> Result[Environment, Reason] {
  guard self.state.observation is Some(o) else { return Err(UnknownProvenance) }
  guard o.target == Some(target) && o.runtime.satisfies(target) else {
    return Err(TargetMismatch)
  }
  let within = fn(pixels : Int32, points : Int32) {
    (pixels.to_double() - points.to_double() * o.scale).abs() < 1.0
  }
  guard within(self.pixel_width, o.bounds.width) &&
    within(self.pixel_height, o.bounds.height) else {
    return Err(InconsistentObservation)
  }
  guard latest is Some(l) else { return Ok(o.runtime.environment) }
  guard l.provider == self.state.provider &&
    l.session == self.state.session &&
    l.observation is Some(lo) &&
    lo.target == o.target &&
    lo.runtime == o.runtime else {
    return Err(InconsistentObservation)
  }
  if self.state.frame < l.frame {
    Err(StaleObservation)
  } else {
    Ok(o.runtime.environment)
  }
}
