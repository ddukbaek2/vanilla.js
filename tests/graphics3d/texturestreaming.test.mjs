//==============================================================================
// 텍스처 스트리밍의 셈 시험. (node tests/graphics3d/texturestreaming.test.mjs)
// - CPU 에서 짓는 밉 단계: 손으로 센 값, 홀수 크기, 선형으로 푼 평균. 정해진 잡음 그림의 모든 단계를 섞은 값이 러스트 판 시험(src/graphics3d/texturestreaming.rs)과 같은 상수다.
// - 경계 구의 화면 높이: 원근, 직교, 화면 칸, 카메라가 구 안에 든 때.
//==============================================================================
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { buildMipmapLevels, readSphereScreenHeight } from "../../src/graphics3d/texturestreaming.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { Vector3 } from "../../src/base/vector3.js";

// 2 x 2 평균. (반올림은 0.5 를 올린다)
const pixels = new Uint8Array([0, 10, 255, 255, 1, 20, 255, 0, 2, 30, 0, 255, 3, 41, 0, 0]);
checkEqual(buildMipmapLevels(pixels, 2, 2, false).map((level) => Array.from(level).join()).join("/"), Array.from(pixels).join() + "/2,25,128,128", "2 x 2 평균");
checkEqual(Array.from(buildMipmapLevels(pixels, 2, 2, true)[1]).join(), "1,28,188,128", "선형으로 푼 평균");
// 홀수 크기는 남는 줄을 버리고, 한 줄짜리는 그 줄만 평균 낸다.
const oddLevels = buildMipmapLevels(new Uint8Array(Array.from({ length: 5 * 4 }, (value, index) => Math.floor(index / 4) * 10)), 5, 1, false);
checkEqual(oddLevels.map((level) => level.length / 4).join(), "5,2,1", "5 x 1 의 단계");
checkEqual([oddLevels[1][0], oddLevels[1][4], oddLevels[2][0]].join(), "5,25,15", "5 x 1 의 값");

// 두 엔진이 같은 바이트.
let randomState = 7;
const noisePixels = new Uint8Array(37 * 64 * 4);
for (let index = 0; index < noisePixels.length; ++index) {
	randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
	noisePixels[index] = randomState >>> 24;
}
const hashLevels = (levelList) => levelList.reduce((hash, level) => level.reduce((levelHash, value) => (Math.imul(levelHash, 31) + value) >>> 0, hash), 0);
console.log("밉 단계를 섞은 값", hashLevels(buildMipmapLevels(noisePixels, 37, 64, false)), hashLevels(buildMipmapLevels(noisePixels, 37, 64, true)));
checkEqual(hashLevels(buildMipmapLevels(noisePixels, 37, 64, false)), 3070425059, "평균 낸 단계의 값");
checkEqual(hashLevels(buildMipmapLevels(noisePixels, 37, 64, true)), 3708151910, "선형 평균 단계의 값");

// 화면 높이. (세로 시야각의 절반 탄젠트가 0.5 인 원근, 거리 10 의 반지름 1 인 구)
const projection = Matrix4.createPerspective(Math.atan(0.5) * 2, 1, 0.1, 100);
projection.multiply(Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
const elements = Array.from(projection.getElements());
checkNear(readSphereScreenHeight(elements, 600, [0, 0, 0, 1], 1), 600 * 2 / 9, 0.001, "가장 가까운 자리의 배율");
checkNear(readSphereScreenHeight(elements, 600, [0, 0, 0, 4], 1), 600 * 2 / 6, 0.001, "묶음의 가장 가까운 자리에 놓은 하나");
check(readSphereScreenHeight(elements, 600, [0, 0, 9.5, 1], 1) === 1000000, "카메라가 구 안이면 위 끝");
// 화면 칸(세로 절반의 위쪽)에 그리면 높이도 절반이다.
const rectElements = elements.slice();
for (let column = 0; column < 4; ++column) {
	rectElements[column * 4 + 1] = elements[column * 4 + 1] * 0.5 + elements[column * 4 + 3] * 0.5;
}
checkNear(readSphereScreenHeight(rectElements, 600, [0, 0, 0, 1], 1), 600 / 9, 0.001, "화면 칸의 높이");
const orthographicElements = [0.2, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, -0.1, 0, 0, 0, 0, 1];
checkNear(readSphereScreenHeight(orthographicElements, 600, [3, 2, -50, 1], 1), 120, 1e-9, "직교 투영");
finish("texturestreaming");
