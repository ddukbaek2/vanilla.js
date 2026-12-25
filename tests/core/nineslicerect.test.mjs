//==============================================================================
// 그림 조각 안 나인 슬라이스 시험. (node tests/core/nineslicerect.test.mjs)
// - Graphic.drawImageWithImageRectAndNineSlice 는 조각의 왼쪽 위만큼 원본 자리를 옮겨 아홉 조각을 나눈다. 그릴 자리와 크기는 그림 전체로 나눌 때와 같다.
// - 조각이 null 이거나 비었으면 drawImageWithNineSlice 와 같은 원본 사각형 아홉을 넘긴다. (옛 함수는 새 함수를 비운 조각으로 부른다)
// - 가로만, 세로만, 쪼개기 없음 갈래도 조각 안에서 나눈다.
// - 이웃한 조각은 겹치지 않는다. (비치는 그림의 이음매가 두 번 칠해지지 않게)
// - 테두리 배율(drawImageWithImageRectAndNineSliceScale)은 그릴 두께에만 걸리고 원본 사각형은 그대로다. 어떤 배율에서도 이웃한 조각의 경계가 정확히 같은 수다.
//   배율 1 과 유한하지 않은 배율은 배율 없는 함수와 같고, 0 이하는 테두리 없이 가운데만 늘린다.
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
		drawImageWithImageRectAndNineSliceScale: Graphic.prototype.drawImageWithImageRectAndNineSliceScale,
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

//==============================================================================
// 테두리 배율을 주어 그려 넘긴 사각형 목록. (수의 배열)
//==============================================================================
function readScaledPieces(image, position, size, nineSlice, nineSliceScale) {
	const { recorder, callList } = createRecorder();
	Graphic.prototype.drawImageWithImageRectAndNineSliceScale.call(recorder, image, position, size, null, nineSlice, nineSliceScale);
	return callList.map((call) => call.split(",").map(Number));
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

// 이웃한 조각은 겹치지 않고 경계를 나눠 갖는다. (그린 넓이의 합이 판의 넓이와 같다, 그릴 넓이가 없는 조각은 넘기지 않는다)
for (const [nineSlice, pieceCount] of [[Rect.create(16, 16, 16, 16), 9], [Rect.create(16, 0, 8, 0), 3], [Rect.create(0, 12, 0, 20), 3], [Rect.create(0, 0, 20, 20), 4], [Rect.create(0, 0, 0, 0), 1]]) {
	const pieces = readWholeCalls(frameImage, position, size, nineSlice).map((call) => call.split(",").map(Number));
	checkEqual(pieces.length, pieceCount, "조각 수");
	checkEqual(pieces.reduce((sum, piece) => sum + piece[6] * piece[7], 0), 400 * 64, "그린 넓이의 합");
	checkEqual(pieces.reduce((sum, piece) => sum + piece[2] * piece[3], 0), 128 * 64, "원본 넓이의 합");
}
// 판이 경계 두께의 합과 같으면 가운데 조각은 넓이가 없어 빠진다.
checkEqual(readWholeCalls(frameImage, position, Vector2.create(32, 32), Rect.create(16, 16, 16, 16)).length, 4, "가운데 없는 판");
// 두께의 합이 그림 크기와 같으면 가운데의 원본은 넓이가 없지만, 두 테두리가 만나는 자리의 색을 늘려 판을 빈틈없이 채운다. (알약 단추 그림)
for (const [nineSlice, pieceCount] of [[Rect.create(64, 32, 64, 32), 9], [Rect.create(64, 0, 64, 0), 3], [Rect.create(0, 32, 0, 32), 3], [Rect.create(70, 40, 70, 40), 9]]) {
	const pieces = readWholeCalls(frameImage, position, Vector2.create(400, 200), nineSlice).map((call) => call.split(",").map(Number));
	checkEqual(pieces.length, pieceCount, "가운데 원본이 없는 그림의 조각 수");
	checkEqual(pieces.reduce((sum, piece) => sum + piece[6] * piece[7], 0), 400 * 200, "가운데 원본이 없는 그림이 그린 넓이의 합");
}

// 테두리 배율. (그릴 두께만 바뀌고 원본 사각형은 그대로)
const cornerSlice = Rect.create(16, 12, 8, 20);
const halfPieces = readScaledPieces(frameImage, position, size, cornerSlice, 0.5);
checkEqual(halfPieces.length, 9, "배율 0.5 의 조각 수");
checkEqual(halfPieces[0].join(","), "0,0,16,12,10,20,8,6", "배율 0.5 의 왼쪽 위 조각");
checkEqual(halfPieces[8].join(","), "120,44,8,20,406,74,4,10", "배율 0.5 의 오른쪽 아래 조각");
const doublePieces = readScaledPieces(frameImage, position, size, cornerSlice, 2);
checkEqual(doublePieces[0].join(","), "0,0,16,12,10,20,32,24", "배율 2 의 왼쪽 위 조각");
checkEqual(doublePieces.length, 6, "배율 2 는 위아래 두께의 합(64)이 판의 높이와 같아 가운데 줄이 빠진다");
// 판이 배율을 곱한 두께의 합보다 작으면 그 합으로 늘린다.
const minimumPieces = readScaledPieces(frameImage, position, Vector2.create(10, 10), cornerSlice, 0.5);
checkEqual(minimumPieces.map((piece) => piece.slice(4).join(",")).join(" | "), "10,20,8,6 | 18,20,4,6 | 10,26,8,10 | 18,26,4,10", "배율을 곱한 두께의 합보다 작은 판");
// 배율 1 과 유한하지 않은 배율은 배율 없는 함수와 같다. (정수가 아닌 두께도)
for (const nineSlice of [cornerSlice, Rect.create(16.3, 12.7, 8.1, 20.9), Rect.create(0, 0, 0, 0)]) {
	const plainPieces = readWholeCalls(frameImage, position, size, nineSlice).join(" | ");
	for (const nineSliceScale of [1, NaN, Infinity, -Infinity, undefined]) {
		checkEqual(readScaledPieces(frameImage, position, size, nineSlice, nineSliceScale).map((piece) => piece.join(",")).join(" | "), plainPieces, "배율 " + nineSliceScale + " 은 배율 없는 함수와 같음");
	}
}
// 0 이하는 테두리가 없어지고 가운데 조각이 판 전체를 채운다.
for (const nineSliceScale of [0, -0.5]) {
	checkEqual(readScaledPieces(frameImage, position, size, cornerSlice, nineSliceScale).map((piece) => piece.join(",")).join(" | "), "16,12,104,32,10,20,400,64", "배율 " + nineSliceScale);
}
// 어떤 배율에서도 한 조각의 끝이 다음 조각의 처음과 정확히 같은 수이고, 판을 빈틈없이 채운다.
let sharedEdgeCount = 0;
for (let step = 1; step <= 400; ++step) {
	const nineSliceScale = step * 0.00731;
	const pieces = readScaledPieces(frameImage, Vector2.create(-1234.5 + step * 7.3, step * 3.1), Vector2.create(401.2, 97.7), Rect.create(16.3, 12, 8, 20.7), nineSliceScale);
	checkEqual(pieces.length, 9, "배율 " + nineSliceScale + " 의 조각 수");
	for (let rowIndex = 0; rowIndex < 3; ++rowIndex) {
		for (let columnIndex = 0; columnIndex < 3; ++columnIndex) {
			const piece = pieces[rowIndex * 3 + columnIndex];
			if (columnIndex < 2) {
				sharedEdgeCount += piece[4] + piece[6] === pieces[rowIndex * 3 + columnIndex + 1][4] ? 1 : 0;
			}
			if (rowIndex < 2) {
				sharedEdgeCount += piece[5] + piece[7] === pieces[(rowIndex + 1) * 3 + columnIndex][5] ? 1 : 0;
			}
		}
	}
	checkEqual(pieces[2][4] + pieces[2][6] - pieces[0][4], 402, "배율 " + nineSliceScale + " 의 판 너비");
	checkEqual(pieces[6][5] + pieces[6][7] - pieces[0][5], 98, "배율 " + nineSliceScale + " 의 판 높이");
}
checkEqual(sharedEdgeCount, 400 * 12, "이웃한 조각이 나눠 갖는 경계의 수");

finish("nineslicerect");
