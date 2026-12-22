//==============================================================================
// 거리장 만들기 시험. (node tests/core/distancefield.test.mjs, 러스트 src/core/distancefield.rs 의 시험과 같은 모양과 상한)
// - 원과 기울인 반평면을 안티앨리어싱해 칠한 마스크로 거리장을 만들고, 텍셀마다 진짜 거리와 견준다.
// - 가로로 두 화소 넓게 번진 마스크(윈도우 ClearType 평균 같은)에서도 곧은 획의 윤곽이 제자리인지 본다.
//==============================================================================
import { DISTANCE_FIELD_FONT_SIZE_LIST, DISTANCE_FIELD_SAMPLE_SCALE, DISTANCE_FIELD_SPREAD, createDistanceField, selectDistanceFieldFontSize } from "../../src/core/graphic/distancefield.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

const REACH = DISTANCE_FIELD_SPREAD * DISTANCE_FIELD_SAMPLE_SCALE;

//==============================================================================
// 거리 함수(안쪽이 양수, 화소)로 마스크 칠하기. (화소마다 8 x 8 점)
//==============================================================================
function paintCoverage(width, height, readDistance) {
	const coverage = new Uint8Array(width * height);
	for (let positionY = 0; positionY < height; ++positionY) {
		for (let positionX = 0; positionX < width; ++positionX) {
			let insideCount = 0;
			for (let sampleIndex = 0; sampleIndex < 64; ++sampleIndex) {
				const sampleX = positionX + ((sampleIndex % 8) + 0.5) / 8;
				const sampleY = positionY + (Math.floor(sampleIndex / 8) + 0.5) / 8;
				insideCount += readDistance(sampleX, sampleY) > 0 ? 1 : 0;
			}
			coverage[positionY * width + positionX] = Math.round((insideCount * 255) / 64);
		}
	}
	return coverage;
}

//==============================================================================
// 거리장과 진짜 거리의 가장 큰 차이. (화소)
//==============================================================================
function measureMaximumError(width, height, coverage, readDistance) {
	const distanceField = createDistanceField(coverage, width, height);
	checkEqual(distanceField.length, (width / 2) * (height / 2), "거리장 텍셀 수");
	let maximumError = 0;
	for (let row = 0; row < height / 2; ++row) {
		for (let column = 0; column < width / 2; ++column) {
			const expected = Math.min(Math.max(readDistance(column * 2 + 1, row * 2 + 1), -REACH), REACH);
			const actual = ((distanceField[row * (width / 2) + column] - 127.5) / 127.5) * REACH;
			maximumError = Math.max(maximumError, Math.abs(expected - actual));
		}
	}
	return maximumError;
}

const readCircleDistance = (x, y) => 17.3 - Math.hypot(x - 30.4, y - 29.7);
const readPlaneDistance = (x, y) => (x - 31.2) * Math.cos(0.4) + (y - 28.9) * Math.sin(0.4);
const readStemDistance = (x) => 4.35 - Math.abs(x - 30.15);
const circleError = measureMaximumError(60, 60, paintCoverage(60, 60, readCircleDistance), readCircleDistance);
check(circleError < 0.2, `원의 거리 차이 ${circleError.toFixed(3)} 화소`);

// 반평면은 마스크 끝에서 윤곽이 끊기므로 가운데 텍셀만 본다.
const planeField = createDistanceField(paintCoverage(60, 60, readPlaneDistance), 60, 60);
let planeError = 0;
for (let row = 5; row < 25; ++row) {
	for (let column = 5; column < 25; ++column) {
		const expected = Math.min(Math.max(readPlaneDistance(column * 2 + 1, row * 2 + 1), -REACH), REACH);
		planeError = Math.max(planeError, Math.abs(expected - ((planeField[row * 30 + column] - 127.5) / 127.5) * REACH));
	}
}
check(planeError < 0.2, `기울인 반평면의 거리 차이 ${planeError.toFixed(3)} 화소`);

// 곧은 획을 가로로 세 화소에 걸쳐 번지게 한 것.
const stemCoverage = paintCoverage(60, 60, readStemDistance);
const blurredCoverage = new Uint8Array(stemCoverage.length);
for (let index = 0; index < stemCoverage.length; ++index) {
	const positionX = index % 60;
	const left = positionX > 0 ? stemCoverage[index - 1] : 0;
	const right = positionX < 59 ? stemCoverage[index + 1] : 0;
	blurredCoverage[index] = Math.round((left + stemCoverage[index] + right) / 3);
}
const blurredField = createDistanceField(blurredCoverage, 60, 60);
let blurredError = 0;
for (let column = 0; column < 30; ++column) {
	const expected = Math.min(Math.max(readStemDistance(column * 2 + 1), -REACH), REACH);
	blurredError = Math.max(blurredError, Math.abs(expected - ((blurredField[15 * 30 + column] - 127.5) / 127.5) * REACH));
}
check(blurredError < 0.2, `번진 획의 거리 차이 ${blurredError.toFixed(3)} 화소`);

// 빈 마스크와 다 찬 마스크는 0 과 255.
check(createDistanceField(new Uint8Array(16), 4, 4).every((value) => value === 0), "빈 마스크는 0");
check(createDistanceField(new Uint8Array(16).fill(255), 4, 4).every((value) => value === 255), "다 찬 마스크는 255");

// 글자 크기 고르기.
checkEqual(selectDistanceFieldFontSize(7), 16, "작은 글자");
checkEqual(selectDistanceFieldFontSize(48), 48, "목록에 있는 크기");
checkEqual(selectDistanceFieldFontSize(48.1), 64, "바로 위 크기");
checkEqual(selectDistanceFieldFontSize(500), 128, "가장 큰 크기로 막음");
checkEqual(DISTANCE_FIELD_FONT_SIZE_LIST.join(","), "16,24,32,48,64,96,128", "글자 크기 목록");
finish("distancefield");
