//==============================================================================
// Engine.readLocalTime 시험. (Date 의 현지 달력과 같은 값, 분 오프셋, 꼴, 찍기 모드의 고정 시각)
// - 러스트 판 짝: src/core/engine.rs 의 capture_local_time_matches_original. (찍기 모드 값이 같다)
//==============================================================================
import assert from "node:assert/strict";
import { Engine } from "../../src/core/engine.js";

const engineLike = { readLocalTime: Engine.prototype.readLocalTime, isCaptureTimeStepFixed: () => false };
const before = Date.now();
const now = engineLike.readLocalTime();
const date = new Date(before);
assert.deepEqual(Object.keys(now), ["year", "month", "day", "hour", "minute", "second", "weekday"]);
assert.equal(now.year, date.getFullYear());
assert.ok(now.month >= 1 && now.month <= 12);
assert.ok(now.hour >= 0 && now.hour < 24 && now.minute >= 0 && now.minute < 60 && now.second >= 0 && now.second < 60);
assert.ok(now.weekday >= 0 && now.weekday <= 6);

// 오프셋은 Date.now() 에 분을 더한 때의 현지 달력이다. (일광 절약 시간 포함)
const later = engineLike.readLocalTime(1440);
const tomorrow = new Date(Date.now() + 1440 * 60000);
assert.equal(later.day, tomorrow.getDate());
assert.equal(later.month, tomorrow.getMonth() + 1);
const earlier = engineLike.readLocalTime(-90);
const past = new Date(Date.now() - 90 * 60000);
assert.equal(earlier.hour, past.getHours());

// 찍기 모드는 2026-01-01 12:00:00 + 프레임 번호 x 1/60 초 + 분 오프셋을 시간대 없이 UTC 달력으로 본다. (실행마다, 기계마다 같다)
const captureCaseList = [
	[0, 0, { year: 2026, month: 1, day: 1, hour: 12, minute: 0, second: 0, weekday: 4 }],
	[59, 0, { year: 2026, month: 1, day: 1, hour: 12, minute: 0, second: 0, weekday: 4 }],
	[60, 0, { year: 2026, month: 1, day: 1, hour: 12, minute: 0, second: 1, weekday: 4 }],
	[90, -7, { year: 2026, month: 1, day: 1, hour: 11, minute: 53, second: 1, weekday: 4 }],
	[216000, -720.5, { year: 2026, month: 1, day: 1, hour: 0, minute: 59, second: 30, weekday: 4 }],
];
for (const [frameNumber, minuteOffset, expectedTime] of captureCaseList) {
	const captureEngineLike = { readLocalTime: Engine.prototype.readLocalTime, isCaptureTimeStepFixed: () => true, getFrameNumber: () => frameNumber };
	assert.deepEqual(captureEngineLike.readLocalTime(minuteOffset), expectedTime, "찍기 모드 프레임 " + frameNumber + ", 오프셋 " + minuteOffset);
}
console.log("enginelocaltime ok");
