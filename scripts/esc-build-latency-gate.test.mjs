import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateEscBuildLatency as gate } from './esc-build-latency-gate.mjs';

const metric = (partial = {}) => ({
  regular:'0', forced:'0', failures:'0', median:'', p95:'',
  latest:Number(partial.regular ?? '0') > 0 ? '39000' : '', ...partial
});

test('no release: pending, without synthetic P95', () => {
  assert.deepEqual(gate(metric()), {
    regular: 0, forced: 0, failures: 0, median: null, p95: null, latest: null,
    latestStatus:'PENDING_REAL_SAMPLES', status:'PENDING_REAL_SAMPLES'
  });
});
test('nineteen real releases never become a statistical P95', () => {
  assert.equal(gate(metric({ regular:'19', median:'39000' })).status, 'PENDING_REAL_SAMPLES');
  assert.throws(() => gate(metric({ regular:'19', median:'39000', p95:'40000' })), /fewer than 20/);
});
test('twentieth regular release exactly at 60 seconds passes', () => {
  assert.equal(gate(metric({ regular:'20', median:'48000', p95:'60000' })).status, 'PASS');
});
test('twentieth regular release 1ms above target alerts', () => {
  assert.equal(gate(metric({ regular:'20', median:'48000', p95:'60001' })).status, 'OVER_60_SECONDS');
});
test('forced and failed releases do not count as regular samples', () => {
  const r=gate(metric({ regular:'18', forced:'1', failures:'1', median:'45000' }));
  assert.equal(r.status,'PENDING_REAL_SAMPLES');
  assert.equal(r.regular,18);
  assert.equal(r.forced,1);
  assert.equal(r.failures,1);
});
test('missing p95 with enough regular samples fails closed', () => {
  assert.throws(() => gate(metric({regular:'20', median:'43000'})), /Missing p95/);
});
test('p95 must not be below median', () => {
  assert.throws(() => gate(metric({regular:'20', median:'48000', p95:'47000'})), /below median/);
});
test('no regular releases must not have median', () => {
  assert.throws(() => gate(metric({median:'34000'})), /Median availability/);
});
test('total history cannot exceed 100 or be negative', () => {
  assert.throws(() => gate(metric({regular:'80', forced:'20', failures:'1', median:'42000', p95:'56000'})), /Aggregate history cap/);
  assert.throws(() => gate(metric({regular:'-1'})), /Invalid regular/);
});
test('malformed count or missing attribute fails closed', () => {
  for(const bad of ['1.0','NaN','',null,'Infinity','1e2','abc'])
    assert.throws(() => gate(metric({regular:bad})), /Invalid regular/);
});
test('zero forced, 100 regular and valid P95 are allowed', () => {
  assert.equal(gate(metric({regular:'100',median:'39000',p95:'58000'})).status,'PASS');
});
test('source values do not allow huge unsafe integers', () => {
  assert.throws(() => gate(metric({regular:'9007199254740992'})), /Unsafe regular/);
});
test('duration above two-hour lock fails validation', () => {
  assert.throws(() => gate(metric({regular:'20',median:'35000',p95:'7200001'})), /Invalid latency/);
});

test('a genuine slow build alerts before 20 samples exist', () => {
  const r = gate(metric({regular:'1', median:'60001', latest:'60001'}));
  assert.equal(r.status, 'PENDING_REAL_SAMPLES');
  assert.equal(r.latestStatus, 'OVER_60_SECONDS');
});
test('a build at exactly 60 seconds does not alert early', () => {
  const r = gate(metric({regular:'1', median:'60000', latest:'60000'}));
  assert.equal(r.latestStatus, 'PASS');
});
test('forced and failed builds cannot replace the latest successful regular time', () => {
  const r = gate(metric({regular:'1', forced:'2', failures:'1', median:'45000', latest:'45000'}));
  assert.equal(r.latest, 45000);
  assert.equal(r.latestStatus, 'PASS');
});
test('no last build with regular history is an invalid measurement', () => {
  assert.throws(() => gate(metric({regular:'1', median:'45000', latest:''})), /Latest build duration/);
});
test('last build must be absent when no regular history exists', () => {
  assert.throws(() => gate(metric({latest:'46000'})), /Latest build duration/);
});
test('last build field is mandatory', () => {
  const m=metric();
  delete m.latest;
  assert.throws(() => gate(m), /Invalid latest/);
});
test('last build cannot exceed two hours', () => {
  assert.throws(() => gate(metric({regular:'1', median:'44000', latest:'7200001'})), /Invalid latency/);
});
