//==============================================================================
// 그림 조각 안 나인 슬라이스 시험. (node tests/core/nineslicerect.test.mjs)
// - Graphic.drawImageWithImageRectAndNineSlice 는 조각의 왼쪽 위만큼 원본 자리를 옮겨 아홉 조각을 나눈다. 그릴 자리와 크기는 그림 전체로 나눌 때와 같다.
// - 조각이 null 이거나 비었으면 drawImageWithNineSlice 와 같은 원본 사각형 아홉을 넘긴다. (옛 함수는 새 함수를 비운 조각으로 부른다)
// - 가로만, 세로만, 쪼개기 없음 갈래도 조각 안에서 나눈다.
// - 이웃한 조각은 겹치지 않는다. (비치는 그림의 이음매가 두 번 칠해지지 않게)
// - 러스트 판 짝: src/core/graphic.rs 의 draw_image_with_image_rect_and_nine_slice 와 그 안쪽 시험 nine_slice_image_rect_tests.
//==============================================================================
import { Rect } from "../../src/base/rect.js";
import { Vector2 } from "../../src/base/vector2.js";
import { Graphic } from "../../src/core/graphic.js";
import { checkEqual, finish } from "../testcheck.mjs";

//==============================================================================
// 원본과 그릴 사각형을 적는 흉내 Graphic. (GL 없이 나누기 셈만 본다)
//==============================================================================
function createRecorder() {
	const callList = [];
	const recorder = {
		drawImageWithSourceAndDestination: (image, sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight) => {
			callList.push([sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight].join(","));
		},
		drawImageWithImageRectAndNineSlice: Graphic.prototype.drawImageWithImageRectAndNineSlice,
	};
	return { recorder: recorder, callList: callList };
}

//==============================================================================
// 한 번 그려 넘긴 사각형 목록.
//==============================================================================
function readCalls(image, position, size, imageRect, nineSlice) {
	const { recorder, callList } = createRecorder();
	Graphic.prototype.drawImageWithImageRectAndNineSlice.call(recorder, image, position, size, imageRect, nineSlice);
	return callList;
}

//==============================================================================
// 옛 함수가 넘긴 사각형 목록.
//==============================================================================
function readWholeCalls(image, position, size, nineSlice) {
	const { recorder, callList } = createRecorder();
	Graphic.prototype.drawImageWithNineSlice.call(recorder, image, position, size, nineSlice);
	return callList;
}

const atlasImage = { width: 512, height: 512 };
const frameImage = { width: 128, height: 64 };
const position = Vector2.create(10.4, 20.6);
const size = Vector2.create(400, 64);
const frameRect = Rect.create(256, 0, 128, 64);
const sliceList = [
	["가로세로", Rect.create(16, 16, 16, 16)],
	["가로만", Rect.create(16, 0, 8, 0)],
	["세로만", Rect.create(0, 12, 0, 20)],
	["쪼개기 없음", Rect.create(0, 0, 0, 0)],
];

for (const [name, nineSlice] of sliceList) {
	// 조각 안의 결과는 128x64 그림 하나를 나눈 것을 조각 자리만큼 옮긴 것과 같다.
	const frameCalls = readCalls(atlasImage, position, size, frameRect, nineSlice);
	const expectedCalls = readWholeCalls(frameImage, position, size, nineSlice).map((call) => {
		const values = call.split(",").map(Number);
		values[0] += frameRect.position.x;
		values[1] += frameRect.position.y;
		return values.join(",");
	});
	checkEqual(frameCalls.join(" | "), expectedCalls.join(" | "), name + " 조각 안에서 나눔");

	// 조각이 비었거나 null 이면 그림 전체. (옛 함수와 같음)
	const wholeCalls = readWholeCalls(atlasImage, position, size, nineSlice).join(" | ");
	checkEqual(readCalls(atlasImage, position, size, Rect.zero(), nineSlice).join(" | "), wholeCalls, name + " 빈 조각은 그림 전체");
	checkEqual(readCalls(atlasImage, position, size, null, nineSlice).join(" | "), wholeCalls, name + " null 조각은 그림 전체");
}

// 가로세로 쪼개기의 첫 조각과 끝 조각 자리. (512x512 그림의 (256, 0, 128, 64) 조각, 두께 16)
const cornerCalls = readCalls(atlasImage, position, size, frameRect, Rect.create(16, 16, 16, 16));
checkEqual(cornerCalls.length, 9, "아홉 조각");
checkEqual(cornerCalls[0], "256,0,16,16,10,20,16,16", "왼쪽 위 조각");
checkEqual(cornerCalls[8], "368,48,16,16,394,68,16,16", "오른쪽 아래 조각");

// 이웃한 조각은 겹치지 않고 경계를 나눠 갖는다. (그린 넓이의 합이 판의 넓이와 같다, 넓이 없는 조각은 넘기지 않는다)
for (const [nineSlice, pieceCount] of [[Rect.create(16, 16, 16, 16), 9], [Rect.create(16, 0, 8, 0), 3], [Rect.create(0, 12, 0, 20), 3], [Rect.create(0, 0, 20, 20), 4], [Rect.create(0, 0, 0, 0), 1]]) {
	const pieces = readWholeCalls(frameImage, position, size, nineSlice).map((call) => call.split(",").map(Number));
	checkEqual(pieces.length, pieceCount, "조각 수");
	checkEqual(pieces.reduce((sum, piece) => sum + piece[6] * piece[7], 0), 400 * 64, "그린 넓이의 합");
	checkEqual(pieces.reduce((sum, piece) => sum + piece[2] * piece[3], 0), 128 * 64, "원본 넓이의 합");
}
// 판이 경계 두께의 합과 같으면 가운데 조각은 넓이가 없어 빠진다.
checkEqual(readWholeCalls(frameImage, position, Vector2.create(32, 32), Rect.create(16, 16, 16, 16)).length, 4, "가운데 없는 판");

finish("nineslicerect");
