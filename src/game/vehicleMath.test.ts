import test from 'node:test';
import assert from 'node:assert/strict';
import {
  msToKmh,
  computeDrivetrain,
  computeSteeringLimit,
  computeDriftState,
  classifyWheelName,
  dampValue,
  minDistanceToWaypoints,
  computeTerrainHeight,
  computeWeightTransfer,
  computeTireSlipRatio,
  computeCountersteerAssist,
  resolveCircleCollision,
  computeTorqueCurve,
  computeAeroForces,
  computeActiveWingState,
  computeBrakeHeat,
  computeExhaustFlameState,
  computeCurbRumble,
  IDLE_RPM,
  MAX_RPM,
} from './vehicleMath';

test('msToKmh converts velocity accurately', () => {
  assert.equal(msToKmh(0), 0);
  assert.ok(Math.abs(msToKmh(10) - 36) < 0.001);
  assert.ok(Math.abs(msToKmh(-20) - 72) < 0.001);
});

test('computeDrivetrain handles neutral, reverse, and upshifts', () => {
  const idle = computeDrivetrain(0, false, false);
  assert.equal(idle.gear, 'N');
  assert.equal(idle.rpm, IDLE_RPM);

  const reverse = computeDrivetrain(-8, false, true);
  assert.equal(reverse.gear, 'R');
  assert.equal(reverse.gearIndex, -1);
  assert.ok(reverse.rpm > IDLE_RPM && reverse.rpm <= MAX_RPM);

  const g1 = computeDrivetrain(10, true, false); // 36 km/h
  assert.equal(g1.gear, '1');

  const g3 = computeDrivetrain(35, true, false); // 126 km/h
  assert.equal(g3.gear, '3');

  const g6 = computeDrivetrain(78, true, false); // 280 km/h
  assert.equal(g6.gear, '6');
  assert.ok(g6.normalizedRpm > 0.7 && g6.normalizedRpm <= 1);
});

test('computeSteeringLimit reduces maximum steering angle at high speed', () => {
  const lowSpeed = computeSteeringLimit(0);
  const highSpeed = computeSteeringLimit(240);
  assert.ok(lowSpeed > highSpeed);
  assert.ok(highSpeed > 0.15);
});

test('computeDriftState detects drifting with lateral slip', () => {
  const straight = computeDriftState(25, 0.2, false);
  assert.equal(straight.isDrifting, false);

  const drift = computeDriftState(20, 8, false);
  assert.equal(drift.isDrifting, true);
  assert.ok(drift.slipAngleDeg > 15);
  assert.ok(drift.intensity > 0);

  const handbrakeDrift = computeDriftState(18, 3.2, true);
  assert.equal(handbrakeDrift.isDrifting, true);
});

test('classifyWheelName identifies wheels and ignores brake calipers', () => {
  const fl = classifyWheelName('Wheel_FL');
  assert.equal(fl.isWheel, true);
  assert.equal(fl.isFront, true);
  assert.equal(fl.isLeft, true);

  const rr = classifyWheelName('rear_right_tire');
  assert.equal(rr.isWheel, true);
  assert.equal(rr.isFront, false);
  assert.equal(rr.isLeft, false);

  const caliper = classifyWheelName('wheel_caliper_fl');
  assert.equal(caliper.isWheel, false);

  const body = classifyWheelName('Chassis_Body_Paint');
  assert.equal(body.isWheel, false);
});

test('dampValue interpolates monotonically toward target', () => {
  const next = dampValue(0, 10, 5, 0.016);
  assert.ok(next > 0 && next < 10);
});

test('terrain stays flat along highway waypoints and rises in distance', () => {
  const onRoad = minDistanceToWaypoints(0, -145);
  assert.ok(onRoad < 0.01);
  assert.ok(Math.abs(computeTerrainHeight(0, -145, onRoad)) < 0.4);

  const farAway = minDistanceToWaypoints(320, 320);
  assert.ok(computeTerrainHeight(320, 320, farAway) > 10);
});

test('computeWeightTransfer squats rear on acceleration and dives nose on braking', () => {
  const accel = computeWeightTransfer(10, 0, 0, 0, 0.1);
  assert.ok(accel.pitchRad < 0, 'accelerating should squat rear (negative pitch)');
  assert.ok(accel.frontLoadRatio < 0.48);

  const brake = computeWeightTransfer(-12, 0, 0, 0, 0.1);
  assert.ok(brake.pitchRad > 0, 'braking should dive nose (positive pitch)');
  assert.ok(brake.frontLoadRatio > 0.48);

  const corner = computeWeightTransfer(0, 10, 0, 0, 0.1);
  assert.ok(corner.rollRad < 0, 'lateral push should roll chassis outward');
});

test('computeTireSlipRatio measures wheelspin and lockup accurately', () => {
  assert.equal(computeTireSlipRatio(20, 20), 0);
  assert.ok(computeTireSlipRatio(35, 15) > 0.4, 'wheelspin produces positive slip');
  assert.ok(computeTireSlipRatio(0, 20) < -0.9, 'locked wheel produces negative slip');
});

test('computeCountersteerAssist countersteers opposite to lateral slide direction', () => {
  const straight = computeCountersteerAssist(0, 25, 0, 0.4);
  assert.equal(straight, 0);

  const slideRight = computeCountersteerAssist(0, 20, 8, 0.4);
  assert.ok(slideRight < 0, 'rear sliding right should apply negative countersteer angle');

  const slideLeft = computeCountersteerAssist(0, 20, -8, 0.4);
  assert.ok(slideLeft > 0, 'rear sliding left should apply positive countersteer angle');
});

test('resolveCircleCollision stops forward velocity on head-on obstacle impact', () => {
  const hit = resolveCircleCollision(0, 2.0, 0, -20, 1.65, 0, 0, 1.15, 0.16, 0.5);
  assert.equal(hit.collided, true);
  assert.ok(hit.newZ >= 2.8, 'car should be pushed cleanly outside obstacle radius');
  assert.ok(hit.newVz > 0 && hit.newVz < 5, 'head-on velocity should stop and softly rebound');
  assert.ok(hit.impactSpeed > 18);

  const miss = resolveCircleCollision(10, 10, 0, -20, 1.65, 0, 0, 1.15);
  assert.equal(miss.collided, false);
});

test('computeTorqueCurve peaks in midrange and stays positive near redline', () => {
  const idle = computeTorqueCurve(0);
  const peak = computeTorqueCurve(0.62);
  const redline = computeTorqueCurve(1.0);
  assert.ok(peak > idle && peak > redline);
  assert.ok(redline > 0.7);
});

test('computeAeroForces scales quadratically and boosts drag/downforce with airbrake', () => {
  const slow = computeAeroForces(15, 0);
  const fast = computeAeroForces(60, 0);
  const airbrake = computeAeroForces(60, 0.6);
  assert.ok(fast.dragForceN > slow.dragForceN * 10);
  assert.ok(airbrake.dragForceN > fast.dragForceN);
  assert.ok(airbrake.rearDownforceN > fast.rearDownforceN);
  assert.ok(fast.frontDownforceN + fast.rearDownforceN > 0);
});

test('computeActiveWingState deploys airbrake on braking and DRS on nitro', () => {
  const low = computeActiveWingState(30, false, false, 0, 0, 0.2);
  assert.ok(low.liftMeters < 0.02);

  const brake = computeActiveWingState(180, true, false, 0, 0, 0.3);
  assert.ok(brake.liftMeters > 0.1 && brake.pitchRad > 0.45);

  const nitro = computeActiveWingState(180, false, true, 0.1, 0.2, 0.3);
  assert.ok(nitro.pitchRad < 0.1);
});

test('computeBrakeHeat glows under heavy braking and cools down afterward', () => {
  const hot = computeBrakeHeat(0, 1, 200, 0.5);
  assert.ok(hot > 0.3);
  const cooled = computeBrakeHeat(hot, 0, 120, 1.0);
  assert.ok(cooled < hot);
});

test('computeExhaustFlameState switches between nitro blue jet and orange backfire', () => {
  const off = computeExhaustFlameState(false, 0, 1);
  assert.equal(off.intensity, 0);

  const backfire = computeExhaustFlameState(false, 0.12, 1);
  assert.ok(backfire.intensity > 0.5 && backfire.blueMix < 0.3);

  const nitro = computeExhaustFlameState(true, 0, 1);
  assert.ok(nitro.intensity > 0.7 && nitro.blueMix === 1);
});

test('computeCurbRumble triggers only on highway curbs at speed', () => {
  assert.equal(computeCurbRumble(5, 10.5, 120, 1.0).onCurb, false);
  assert.equal(computeCurbRumble(10.0, 10.5, 5, 1.0).onCurb, false);
  const curb = computeCurbRumble(10.0, 10.5, 140, 1.0);
  assert.equal(curb.onCurb, true);
  assert.ok(curb.intensity > 0.5);
});

