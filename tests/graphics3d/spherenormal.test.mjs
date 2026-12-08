//==============================================================================
// 구면 노멀 섞기 시험. (node tests/graphics3d/spherenormal.test.mjs)
// - blendSphereNormals: blend 0 은 원래 노멀을 그대로 베끼고, 1 은 중심에서 꼭짓점 쪽 단위 벡터, 0.5 는 둘의 합을 단위 길이로 한 것이다.
//   노멀이 없으면(null, 빈 배열) 구 노멀이다. blend 는 0 ~ 1 로 자르고, 중심과 겹친 꼭짓점은 [0, 1, 0] 이다. (예제 toonshading 의 computeSphereNormals 와 같은 셈)
// - MeshBuilder.addPart 의 sphereNormalCenter, sphereNormalBlend 를 주지 않으면(또는 몫 0 이면) 지은 배열이 바이트까지 그대로다.
//   주면 그 부위 꼭짓점의 노멀 칸만 바뀌고, 다른 부위와 다른 칸(자리, 색, 재질, 무늬), 색인, 바깥선 껍데기는 그대로다.
//   중심은 도형 좌표(matrix 를 곱하기 전)이고, 곱한 뒤의 자리와 노멀로 셈한다.
//==============================================================================
import { MeshBuilder, VERTEX_FLOAT_COUNT, blendSphereNormals, createFacetedChunkGeometry, createBoxGeometry, createPartMatrix } from "../../src/graphics3d/toon/meshbuilder.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const TOLERANCE = 1e-6;

//==============================================================================
// 두 배열이 바이트까지 같은지. (Object.is 로 견줌)
//==============================================================================
function isSameArray(first, second) {
	if (first.length !== second.length) {
		return false;
	}
	for (let index = 0; index < first.length; ++index) {
		if (!Object.is(first[index], second[index])) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 세 수를 단위 길이로.
//==============================================================================
function normalize(x, y, z) {
	const length = Math.hypot(x, y, z);
	return [x / length, y / length, z / length];
}

// 꼭짓점 셋과 저마다 기운 노멀. (중심 [0.1, 0.2, -0.1])
const POSITIONS = [1, 0, 0, 0, 2, 0, -0.5, 0.5, 1.5];
const NORMALS = [...normalize(0.2, 1, 0), ...normalize(1, 0, 0.3), ...normalize(0, -0.4, 1)];
const CENTER = [0.1, 0.2, -0.1];
const sphereList = [];
for (let vertexIndex = 0; vertexIndex < 3; ++vertexIndex) {
	sphereList.push(normalize(POSITIONS[vertexIndex * 3] - CENTER[0], POSITIONS[vertexIndex * 3 + 1] - CENTER[1], POSITIONS[vertexIndex * 3 + 2] - CENTER[2]));
}

// blend 0 은 원래 노멀 그대로.
const blendZero = blendSphereNormals(POSITIONS, NORMALS, CENTER, 0);
check(blendZero instanceof Float32Array, "결과는 Float32Array");
check(isSameArray(blendZero, new Float32Array(NORMALS)), "blend 0 은 원래 노멀을 그대로 베낌");

// blend 1 은 중심에서 꼭짓점 쪽 단위 벡터.
const blendOne = blendSphereNormals(POSITIONS, NORMALS, CENTER, 1);
checkNear(blendOne, sphereList.flat(), TOLERANCE, "blend 1 은 구 노멀");

// blend 0.5 는 둘의 합을 단위 길이로.
const blendHalf = blendSphereNormals(POSITIONS, NORMALS, CENTER, 0.5);
const halfExpected = [];
for (let vertexIndex = 0; vertexIndex < 3; ++vertexIndex) {
	halfExpected.push(...normalize(NORMALS[vertexIndex * 3] + sphereList[vertexIndex][0], NORMALS[vertexIndex * 3 + 1] + sphereList[vertexIndex][1], NORMALS[vertexIndex * 3 + 2] + sphereList[vertexIndex][2]));
}
checkNear(blendHalf, halfExpected, TOLERANCE, "blend 0.5 는 원래 노멀과 구 노멀의 정규화 합");
for (let vertexIndex = 0; vertexIndex < 3; ++vertexIndex) {
	checkNear(Math.hypot(blendHalf[vertexIndex * 3], blendHalf[vertexIndex * 3 + 1], blendHalf[vertexIndex * 3 + 2]), 1, TOLERANCE, "blend 0.5 꼭짓점 " + vertexIndex + " 는 단위 길이");
}

// 노멀이 없으면 구 노멀.
checkNear(blendSphereNormals(POSITIONS, null, CENTER, 0), sphereList.flat(), TOLERANCE, "노멀이 null 이면 blend 0 도 구 노멀");
checkNear(blendSphereNormals(POSITIONS, [], CENTER, 0.3), sphereList.flat(), TOLERANCE, "노멀이 빈 배열이면 구 노멀");
checkNear(blendSphereNormals(new Float32Array(POSITIONS), null, CENTER, 1), sphereList.flat(), TOLERANCE, "Float32Array 자리도 받음");

// blend 는 0 ~ 1 로 자른다.
check(isSameArray(blendSphereNormals(POSITIONS, NORMALS, CENTER, 2), blendOne), "blend 1 을 넘으면 1 과 같음");
check(isSameArray(blendSphereNormals(POSITIONS, NORMALS, CENTER, -1), blendZero), "blend 0 아래면 0 과 같음");

// 중심과 겹친 꼭짓점은 [0, 1, 0].
checkNear(blendSphereNormals([0.1, 0.2, -0.1], null, CENTER, 1), [0, 1, 0], TOLERANCE, "중심과 겹친 꼭짓점은 [0, 1, 0]");
checkEqual(blendSphereNormals([], null, CENTER, 1).length, 0, "꼭짓점이 없으면 빈 결과");

//==============================================================================
// MeshBuilder 의 옵션. (상자 하나와 각진 머리 하나, 머리에만 구면 노멀)
//==============================================================================
const headGeometry = createFacetedChunkGeometry(0.4, [1, 0.92, 1.08, 0.96], [1, 1, 1]);
const headMatrix = createPartMatrix(null, [0.3, 1.2, -0.2], [0, 0.4, 0], [1, 1.1, 1]);
function buildArrays(headOptions) {
	const builder = new MeshBuilder();
	builder.addPart(createBoxGeometry(0.8, 1, 0.5), Matrix4.createTranslation(0, 0.5, 0), "#6080c0");
	builder.addPart(headGeometry, headMatrix, "#f8e0c8", headOptions);
	return builder.readArrays();
}
const arrayNames = ["vertexData", "indexData", "outlineVertexData", "outlineIndexData", "outlineBaseData", "skinData", "outlineSkinData", "uvData", "uv1Data"];
const plainArrays = buildArrays({ outlineWidth: 0.02 });
for (const options of [{ outlineWidth: 0.02, sphereNormalBlend: 0 }, { outlineWidth: 0.02, sphereNormalCenter: [0, 0, -0.05] }, { outlineWidth: 0.02, sphereNormalCenter: [0, 0, -0.05], sphereNormalBlend: 0 }]) {
	const arrays = buildArrays(options);
	for (const arrayName of arrayNames) {
		check(isSameArray(plainArrays[arrayName], arrays[arrayName]), "옵션 " + JSON.stringify(options) + " 은 " + arrayName + " 이 바이트까지 그대로");
	}
}

const sphereCenter = [0, 0, -0.05];
const sphereArrays = buildArrays({ outlineWidth: 0.02, sphereNormalCenter: sphereCenter, sphereNormalBlend: 0.8 });
for (const arrayName of arrayNames) {
	if (arrayName !== "vertexData") {
		check(isSameArray(plainArrays[arrayName], sphereArrays[arrayName]), "구면 노멀을 주어도 " + arrayName + " 은 그대로 (감기와 바깥선은 원래 노멀)");
	}
}
const boxVertexCount = createBoxGeometry(0.8, 1, 0.5).positions.length / 3;
const vertexCount = plainArrays.vertexData.length / VERTEX_FLOAT_COUNT;
checkEqual(sphereArrays.vertexData.length, plainArrays.vertexData.length, "꼭짓점 수 그대로");
let changedNormalCount = 0;
const headPositions = [];
const headNormals = [];
for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
	const offset = vertexIndex * VERTEX_FLOAT_COUNT;
	for (let floatIndex = 0; floatIndex < VERTEX_FLOAT_COUNT; ++floatIndex) {
		const isNormal = floatIndex >= 3 && floatIndex < 6;
		const isSame = Object.is(plainArrays.vertexData[offset + floatIndex], sphereArrays.vertexData[offset + floatIndex]);
		if (vertexIndex < boxVertexCount || !isNormal) {
			check(isSame, "꼭짓점 " + vertexIndex + " 의 칸 " + floatIndex + " 는 그대로");
		}
		else if (!isSame) {
			changedNormalCount++;
		}
	}
	if (vertexIndex >= boxVertexCount) {
		headPositions.push(plainArrays.vertexData[offset], plainArrays.vertexData[offset + 1], plainArrays.vertexData[offset + 2]);
		headNormals.push(plainArrays.vertexData[offset + 3], plainArrays.vertexData[offset + 4], plainArrays.vertexData[offset + 5]);
	}
}
check(changedNormalCount > (vertexCount - boxVertexCount) * 2, "머리 꼭짓점의 노멀이 바뀜 (" + changedNormalCount + " 칸)");

// 중심은 도형 좌표. (matrix 로 옮긴 중심과 곱한 뒤의 자리로 셈한 값과 같음)
const worldCenter = headMatrix.transformPoint(sphereCenter[0], sphereCenter[1], sphereCenter[2]);
const expectedHeadNormals = blendSphereNormals(headPositions, headNormals, [worldCenter.x, worldCenter.y, worldCenter.z], 0.8);
const actualHeadNormals = [];
for (let vertexIndex = boxVertexCount; vertexIndex < vertexCount; ++vertexIndex) {
	const offset = vertexIndex * VERTEX_FLOAT_COUNT;
	actualHeadNormals.push(sphereArrays.vertexData[offset + 3], sphereArrays.vertexData[offset + 4], sphereArrays.vertexData[offset + 5]);
}
checkNear(actualHeadNormals, expectedHeadNormals, 1e-5, "머리 노멀은 matrix 로 옮긴 중심의 blendSphereNormals");

// 몫 1 이고 중심을 주지 않으면 부위 가운데([0, 0, 0] 을 matrix 로 옮긴 자리)에서 꼭짓점 쪽.
const centerDefaultArrays = buildArrays({ outlineWidth: 0.02, sphereNormalBlend: 1 });
const origin = headMatrix.transformPoint(0, 0, 0);
for (let vertexIndex = boxVertexCount; vertexIndex < vertexCount; ++vertexIndex) {
	const offset = vertexIndex * VERTEX_FLOAT_COUNT;
	const expected = normalize(centerDefaultArrays.vertexData[offset] - origin.x, centerDefaultArrays.vertexData[offset + 1] - origin.y, centerDefaultArrays.vertexData[offset + 2] - origin.z);
	checkNear([centerDefaultArrays.vertexData[offset + 3], centerDefaultArrays.vertexData[offset + 4], centerDefaultArrays.vertexData[offset + 5]], expected, 1e-5, "중심 기본값 꼭짓점 " + vertexIndex);
}

finish("spherenormal");
