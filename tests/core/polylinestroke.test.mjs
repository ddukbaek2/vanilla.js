//==============================================================================
// 폴리라인 선의 정점 시험. (node tests/core/polylinestroke.test.mjs)
// - 러스트 판 짝: src/core/polylinestroke.rs 의 tests. (같은 장면, 같은 문턱)
// - 선을 이루는 세모가 덮는 자리를 촘촘한 표본으로 세어 Canvas2D 선(lineJoin miter, miterLimit 10, lineCap butt)이 덮는 자리와 견준다.
//   빠진 자리와 넘친 자리가 없고, 두 번 덮인 자리가 없다. (비치는 색이 두 번 칠해지지 않는다)
// - 굵기에 견줘 선분이 짧은 채 거의 되돌아가는 곳은 겹치지만 덮는 자리는 그대로 맞고, 정점은 선분마다 9 개를 넘지 않는다.
// - 90 도까지 꺾인 선은 이음의 꼭짓점이 두 가장자리 선이 만나는 점이고 정점은 선분마다 6 개다.
// - 정점 버퍼가 차면 선분 사이에서 끊고 이어 적는다.
//==============================================================================
import { Vector2 } from "../../src/base/vector2.js";
import { PolylineStroke } from "../../src/core/graphic/polylinestroke.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

const SAMPLE_COUNT = 240; // 한 축의 표본 수.
const MITER_MINIMUM_COSINE = -0.98; // miterLimit 10.

const polylineStroke = new PolylineStroke();

//==============================================================================
// 선 하나를 이루는 세모 목록. (세모마다 x, y 여섯 수)
//==============================================================================
function readTriangleList(pointList, size, isClosed, vertexCapacity = 4096) {
	const vertexData = new Float32Array(vertexCapacity * 4);
	const segmentCount = polylineStroke.build(pointList.map(([x, y]) => Vector2.create(x, y)), size / 2, isClosed);
	const triangleList = [];
	let segmentIndex = 0;
	while (segmentIndex < segmentCount) {
		const nextSegmentIndex = polylineStroke.writeVertices(vertexData, segmentIndex);
		check(nextSegmentIndex > segmentIndex, "버퍼마다 선분을 하나는 적는다");
		segmentIndex = nextSegmentIndex;
		for (let vertexIndex = 0; vertexIndex < polylineStroke.getVertexCount(); vertexIndex += 3) {
			const triangle = [];
			for (let offset = vertexIndex * 4; offset < (vertexIndex + 3) * 4; offset += 4) {
				triangle.push(vertexData[offset], vertexData[offset + 1]);
			}
			triangleList.push(triangle);
		}
	}
	return triangleList;
}

//==============================================================================
// Canvas2D 선이 덮는 자리를 이루는 세모 목록. (선분마다 사각형, 꺾인 곳마다 바깥쪽 이음, 서로 겹쳐도 된다)
//==============================================================================
function readIdealTriangleList(pointList, size, isClosed) {
	const halfSize = size / 2;
	const segmentList = [];
	for (let pointIndex = 0; pointIndex < (isClosed ? pointList.length : pointList.length - 1); ++pointIndex) {
		const [startX, startY] = pointList[pointIndex];
		const [endX, endY] = pointList[(pointIndex + 1) % pointList.length];
		const length = Math.hypot(endX - startX, endY - startY);
		segmentList.push({ startX, startY, endX, endY, directionX: (endX - startX) / length, directionY: (endY - startY) / length });
	}
	const triangleList = [];
	for (const segment of segmentList) {
		const normalX = -segment.directionY * halfSize;
		const normalY = segment.directionX * halfSize;
		triangleList.push([segment.startX + normalX, segment.startY + normalY, segment.endX + normalX, segment.endY + normalY, segment.startX - normalX, segment.startY - normalY]);
		triangleList.push([segment.startX - normalX, segment.startY - normalY, segment.endX + normalX, segment.endY + normalY, segment.endX - normalX, segment.endY - normalY]);
	}
	for (let jointIndex = isClosed ? 0 : 1; jointIndex < segmentList.length; ++jointIndex) {
		const previous = segmentList[(jointIndex + segmentList.length - 1) % segmentList.length];
		const next = segmentList[jointIndex];
		const cosine = previous.directionX * next.directionX + previous.directionY * next.directionY;
		const sine = previous.directionX * next.directionY - previous.directionY * next.directionX;
		const outerSize = sine > 0 ? -halfSize : halfSize;
		const firstX = next.startX - previous.directionY * outerSize;
		const firstY = next.startY + previous.directionX * outerSize;
		const secondX = next.startX - next.directionY * outerSize;
		const secondY = next.startY + next.directionX * outerSize;
		triangleList.push([next.startX, next.startY, firstX, firstY, secondX, secondY]);
		if (cosine >= MITER_MINIMUM_COSINE) {
			const scale = outerSize / (1 + cosine);
			triangleList.push([firstX, firstY, next.startX - (previous.directionY + next.directionY) * scale, next.startY + (previous.directionX + next.directionX) * scale, secondX, secondY]);
		}
	}
	return triangleList;
}

//==============================================================================
// 세모들이 표본을 덮은 횟수. (표본은 경계와 겹치지 않게 어중간한 자리에 둔다)
//==============================================================================
function countCoverage(triangleList, bounds) {
	const countList = new Uint16Array(SAMPLE_COUNT * SAMPLE_COUNT);
	const stepX = (bounds[2] - bounds[0]) / SAMPLE_COUNT;
	const stepY = (bounds[3] - bounds[1]) / SAMPLE_COUNT;
	for (const [firstX, firstY, secondX, secondY, thirdX, thirdY] of triangleList) {
		const area = (secondX - firstX) * (thirdY - firstY) - (secondY - firstY) * (thirdX - firstX);
		if (Math.abs(area) < 1e-9) {
			continue;
		}
		const sign = Math.sign(area);
		const firstColumn = Math.max(0, Math.floor((Math.min(firstX, secondX, thirdX) - bounds[0]) / stepX) - 1);
		const lastColumn = Math.min(SAMPLE_COUNT - 1, Math.ceil((Math.max(firstX, secondX, thirdX) - bounds[0]) / stepX) + 1);
		const firstRow = Math.max(0, Math.floor((Math.min(firstY, secondY, thirdY) - bounds[1]) / stepY) - 1);
		const lastRow = Math.min(SAMPLE_COUNT - 1, Math.ceil((Math.max(firstY, secondY, thirdY) - bounds[1]) / stepY) + 1);
		for (let row = firstRow; row <= lastRow; ++row) {
			const y = bounds[1] + (row + 0.4871) * stepY;
			for (let column = firstColumn; column <= lastColumn; ++column) {
				const x = bounds[0] + (column + 0.5137) * stepX;
				const isInside = ((secondX - firstX) * (y - firstY) - (secondY - firstY) * (x - firstX)) * sign >= 0
					&& ((thirdX - secondX) * (y - secondY) - (thirdY - secondY) * (x - secondX)) * sign >= 0
					&& ((firstX - thirdX) * (y - thirdY) - (firstY - thirdY) * (x - thirdX)) * sign >= 0;
				if (isInside) {
					countList[row * SAMPLE_COUNT + column] += 1;
				}
			}
		}
	}
	return countList;
}

//==============================================================================
// 둥근 사각형의 점 목록. (모서리마다 8 조각)
//==============================================================================
function createRoundRect(width, height, radius) {
	const pointList = [];
	for (const [centerX, centerY, startRadian] of [[width - radius, radius, -Math.PI / 2], [width - radius, height - radius, 0], [radius, height - radius, Math.PI / 2], [radius, radius, Math.PI]]) {
		for (let segmentIndex = 0; segmentIndex <= 8; ++segmentIndex) {
			const radian = startRadian + Math.PI / 2 * segmentIndex / 8;
			pointList.push([centerX + Math.cos(radian) * radius, centerY + Math.sin(radian) * radius]);
		}
	}
	return pointList;
}

//==============================================================================
// 둥글게 늘어놓은 점 목록. (반지름 목록을 차례로 되풀이한다)
//==============================================================================
function createRing(pointCount, radiusList) {
	return Array.from({ length: pointCount }, (_, pointIndex) => {
		const radian = pointIndex / pointCount * Math.PI * 2;
		const radius = radiusList[pointIndex % radiusList.length];
		return [Math.cos(radian) * radius, Math.sin(radian) * radius];
	});
}

// 겹침이 없어야 하는 장면. (이름, 점, 굵기, 닫힘, 정점 수)
const sceneList = [
	["90 도 꺾임", [[0, 0], [60, 0], [60, 50]], 10, false, 12],
	["150 도 꺾임", [[0, 0], [60, 0], [8, 30]], 10, false, 12],
	["172 도 꺾임(깎아 이음)", [[0, 0], [100, 0], [1, 14]], 6, false, 15],
	["뾰족한 차트", Array.from({ length: 24 }, (_, index) => [index * 9, index * 37 % 41 * 2]), 2, false, 23 * 6],
	["빽빽한 차트", Array.from({ length: 40 }, (_, index) => [index * 3, index * 37 % 41]), 3, false, null],
	["별", createRing(10, [40, 16]), 6, true, 60],
	["굵은 둥근 사각형", createRoundRect(60, 40, 4), 14, true, 36 * 6],
	["굵은 작은 원", createRing(24, [4]), 12, true, 24 * 6],
	["굵기가 변보다 큰 사각형", [[0, 0], [30, 0], [30, 8], [0, 8]], 14, true, 24],
	["긴 선 사이의 짧은 선", [[0, 0], [50, 0], [53, 2], [54, 6], [54, 50], [57, 53], [100, 60]], 10, false, 36],
	["곧은 점이 낀 짧은 선", [[0, 0], [50, 0], [52, 0], [53, 3], [53, 6], [53, 60]], 10, false, 30],
	["가장 긴 변이 먼저 접히는 볼록한 선", [[-25, 0], [25, 0], [62, 45], [70, 80], [60, 115], [35, 140], [0, 150], [-35, 140], [-60, 115], [-70, 80], [-62, 45]], 80, true, 66],
	["우묵한 닫힌 선", createRing(9, [36, 14, 25]), 9, true, 54],
];
for (const [name, pointList, size, isClosed, vertexCount] of sceneList) {
	const coverage = measureCoverage(pointList, size, isClosed);
	check(coverage.missing <= 0.001, name + " 빠진 자리: " + coverage.missing);
	check(coverage.extra <= 0.001, name + " 넘친 자리: " + coverage.extra);
	check(coverage.double <= 0.001, name + " 두 번 덮인 자리: " + coverage.double);
	if (vertexCount !== null) {
		checkEqual(coverage.vertexCount, vertexCount, name + " 정점 수");
	}
}

//==============================================================================
// 선 하나가 덮는 자리 재기. (이상적인 선의 넓이에 견준 몫)
//==============================================================================
function measureCoverage(pointList, size, isClosed) {
	const triangleList = readTriangleList(pointList, size, isClosed);
	const idealTriangleList = readIdealTriangleList(pointList, size, isClosed);
	const bounds = [Infinity, Infinity, -Infinity, -Infinity];
	for (const triangle of [...triangleList, ...idealTriangleList]) {
		for (let offset = 0; offset < 6; offset += 2) {
			bounds[0] = Math.min(bounds[0], triangle[offset]);
			bounds[1] = Math.min(bounds[1], triangle[offset + 1]);
			bounds[2] = Math.max(bounds[2], triangle[offset]);
			bounds[3] = Math.max(bounds[3], triangle[offset + 1]);
		}
	}
	const countList = countCoverage(triangleList, bounds);
	const idealCountList = countCoverage(idealTriangleList, bounds);
	const outcome = { missing: 0, extra: 0, double: 0, vertexCount: triangleList.length * 3 };
	let idealCount = 0;
	for (let sampleIndex = 0; sampleIndex < countList.length; ++sampleIndex) {
		idealCount += idealCountList[sampleIndex] > 0 ? 1 : 0;
		outcome.missing += idealCountList[sampleIndex] > 0 && countList[sampleIndex] === 0 ? 1 : 0;
		outcome.extra += idealCountList[sampleIndex] === 0 && countList[sampleIndex] > 0 ? 1 : 0;
		outcome.double += countList[sampleIndex] > 1 ? 1 : 0;
	}
	outcome.missing /= idealCount;
	outcome.extra /= idealCount;
	outcome.double /= idealCount;
	return outcome;
}

// 풀지 못하는 장면. (덮는 자리는 맞고 정점 수가 넘치지 않는다)
for (const [name, pointList, size] of [
	["짧은 채 되돌아가는 선", [[0, 0], [20, 0], [0, 1]], 10],
	["정확히 되돌아가는 선", [[0, 0], [20, 0], [5, 0]], 10],
	["굵기보다 짧은 선분들", Array.from({ length: 30 }, (_, index) => [index, index * 37 % 41 / 2]), 6],
]) {
	const coverage = measureCoverage(pointList, size, false);
	check(coverage.missing <= 0.002, name + " 빠진 자리: " + coverage.missing);
	check(coverage.extra <= 0.002, name + " 넘친 자리: " + coverage.extra);
	check(coverage.vertexCount <= (pointList.length - 1) * 9, name + " 정점 수: " + coverage.vertexCount);
}

// 90 도 꺾임의 꼭짓점. (바깥 (65, -5), 안 (55, 5))
const cornerList = readTriangleList([[0, 0], [60, 0], [60, 50]], 10, false);
checkEqual(cornerList.map((triangle) => triangle.join(",")).join(" | "), "0,5,55,5,0,-5 | 0,-5,55,5,65,-5 | 55,5,55,50,65,-5 | 65,-5,55,50,65,50", "90 도 꺾임의 꼭짓점");
// 두 점의 닫힌 선은 양 끝을 굵기의 반만큼 늘인 선분 하나.
checkEqual(readTriangleList([[10, 0], [30, 0]], 4, true).map((triangle) => triangle.join(",")).join(" | "), "8,2,32,2,8,-2 | 8,-2,32,2,32,-2", "두 점의 닫힌 선");
// 정점 버퍼가 작으면 나눠 적고, 이은 결과는 같다.
const bevelPointList = [[0, 0], [100, 0], [1, 14], [100, 28], [1, 42]];
checkEqual(readTriangleList(bevelPointList, 6, false, 16).join("|"), readTriangleList(bevelPointList, 6, false).join("|"), "나눠 적은 정점");

finish("polylinestroke");
