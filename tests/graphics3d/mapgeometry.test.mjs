//==============================================================================
// 도형의 감는 방향과 맵용 도형 시험. (node tests/graphics3d/mapgeometry.test.mjs)
// - 모든 기본 도형의 세모는 노멀 쪽으로 감겨 있다. (뒷면 가리기와 한쪽만 부딪히는 충돌 메시가 그대로 쓴다)
// - 맵용 도형(쐐기, 삼각기둥, 피라미드, 계단, 문이 뚫린 벽)은 틈 없이 닫혀 있고, UV 1 이 길이 1 이고, 바깥선 껍데기도 닫혀 있다.
// - 러스트 시험(src/graphics3d/toon/meshbuilder.rs 의 geometry_winding_follows_normals 와 primitive_uvs_match_original)이 같은 값을 견준다.
//==============================================================================
import { MeshBuilder, createBoxGeometry, createCapsuleGeometry, createCylinderGeometry, createDoorwayGeometry, createFacetedChunkGeometry, createLatheGeometry, createOctahedronGeometry, createPrismGeometry, createPyramidGeometry, createRoundedBoxGeometry, createSphereGeometry, createStairsGeometry, createTorusGeometry, createWedgeGeometry } from "../../src/graphics3d/toon/meshbuilder.js";
import { Matrix4 } from "../../src/base/matrix4.js";
import { parseSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const basicList = [
	["box", createBoxGeometry(1, 2, 3)], ["roundedBox", createRoundedBoxGeometry(1, 0.6, 0.8, 2, 0.1)], ["cylinder", createCylinderGeometry(0.5, 0.4, 1, 8)], ["cone", createCylinderGeometry(0, 0.4, 0.9, 12)],
	["sphere", createSphereGeometry(0.5, 12, 8)], ["lathe", createLatheGeometry([[0.1, 0], [0.3, 0.5], [0.2, 1]], 6)], ["capsule", createCapsuleGeometry(0.5, 1, 2, 8)],
	["torus", createTorusGeometry(1, 0.25, 6, 12)], ["octahedron", createOctahedronGeometry(1)], ["chunk", createFacetedChunkGeometry(0.5, [1, 0.85, 1.1, 0.9], [1.2, 0.6, 1])],
];
const mapList = [
	["wedge", createWedgeGeometry(2, 1, 4), [2, 1, 4]],
	["prism", createPrismGeometry(4, 1.5, 6), [4, 1.5, 6]],
	["pyramid", createPyramidGeometry(3, 2, 5), [3, 2, 5]],
	["stairs", createStairsGeometry(1.5, 2, 3, 7), [1.5, 2, 3]],
	["door", createDoorwayGeometry(3, 2.6, 0.2, 1, 2.1), [3, 2.6, 0.2]],
	["archDoor", createDoorwayGeometry(3, 2.6, 0.3, 1.2, 2.2, 0, 0.6, 9), [3, 2.6, 0.3]],
	["window", createDoorwayGeometry(3, 2.6, 0.2, 1.4, 1.2, 0.9), [3, 2.6, 0.2]],
	["archWindow", createDoorwayGeometry(3, 2.6, 0.2, 1.4, 1.2, 0.9, 0.4, 8), [3, 2.6, 0.2]],
	["roundWindow", createDoorwayGeometry(3, 2.6, 0.2, 1, 0.5, 0.9, 0.5, 1), [3, 2.6, 0.2]],
	["lintel", createDoorwayGeometry(2, 2, 0.2, 5, 1.5), [2, 2, 0.2]],
	["gap", createDoorwayGeometry(2, 2, 0.2, 1, 9, 0.5), [2, 2, 0.2]],
];

const readPoint = (values, index) => [values[index * 3], values[index * 3 + 1], values[index * 3 + 2]];
const subtract = (first, second) => first.map((value, axis) => value - second[axis]);
const cross = (first, second) => [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
const countOpenEdges = (positions, indices) => {
	const edgeTable = new Map();
	const readKey = (index) => readPoint(positions, index).map((value) => Math.round(value * 1e4)).join(",");
	for (let index = 0; index < indices.length; index += 3) {
		const keys = [0, 1, 2].map((corner) => readKey(indices[index + corner]));
		for (let corner = 0; corner < 3; ++corner) {
			const [start, end] = [keys[corner], keys[(corner + 1) % 3]];
			if (start !== end) {
				edgeTable.set(`${start}|${end}`, (edgeTable.get(`${start}|${end}`) ?? 0) + 1);
				edgeTable.set(`${end}|${start}`, (edgeTable.get(`${end}|${start}`) ?? 0) - 1);
			}
		}
	}
	return [...edgeTable.values()].filter((count) => count !== 0).length;
};

for (const [name, geometry] of [...basicList, ...mapList]) {
	let reversedCount = 0;
	for (let index = 0; index < geometry.indices.length; index += 3) {
		const [first, second, third] = [0, 1, 2].map((corner) => readPoint(geometry.positions, geometry.indices[index + corner]));
		const normal = [0, 1, 2].map((corner) => readPoint(geometry.normals, geometry.indices[index + corner])).reduce((sum, value) => sum.map((part, axis) => part + value[axis]));
		reversedCount += dot(cross(subtract(second, first), subtract(third, first)), normal) < -1e-9 ? 1 : 0;
	}
	checkEqual(reversedCount, 0, `${name} 의 세모가 모두 노멀 쪽으로 감김`);
}

for (const [name, geometry, size] of mapList) {
	checkEqual(countOpenEdges(geometry.positions, geometry.indices), 0, `${name} 이 틈 없이 닫힘`);
	const minimum = [0, 1, 2].map((axis) => Math.min(...geometry.positions.filter((value, index) => index % 3 === axis)));
	const maximum = [0, 1, 2].map((axis) => Math.max(...geometry.positions.filter((value, index) => index % 3 === axis)));
	checkNear([...minimum, ...maximum], [...size.map((value) => -value / 2), ...size.map((value) => value / 2)], 1e-12, `${name} 의 크기와 가운데`);
	checkNear(geometry.normals.reduce((worst, value, index) => index % 3 === 0 ? Math.max(worst, Math.abs(Math.hypot(...readPoint(geometry.normals, index / 3)) - 1)) : worst, 0), 0, 1e-12, `${name} 의 노멀 길이`);
	// UV 1 이 길이 1 이다. (세모의 넓이가 UV 의 넓이와 같다)
	let worst = 0;
	for (let index = 0; index < geometry.indices.length; index += 3) {
		const corners = [0, 1, 2].map((corner) => geometry.indices[index + corner]);
		const [first, second, third] = corners.map((corner) => readPoint(geometry.positions, corner));
		const area = Math.hypot(...cross(subtract(second, first), subtract(third, first)));
		const [u, v] = [0, 1].map((axis) => corners.map((corner) => geometry.uvs[corner * 2 + axis]));
		worst = Math.max(worst, Math.abs(area - Math.abs((u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0]))));
	}
	checkNear(worst, 0, 1e-9, `${name} 의 UV 넓이가 면의 넓이와 같음`);
	check(geometry.uvs.every((value) => value >= 0), `${name} 의 UV 가 0 에서 시작`);
	const builder = new MeshBuilder();
	builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { outlineWidth: 0.02 });
	const arrays = builder.readArrays();
	checkEqual(countOpenEdges(arrays.outlineVertexData, arrays.outlineIndexData), 0, `${name} 의 바깥선 껍데기가 갈라지지 않음`);
}

// 씬 파일의 값 살피기.
const readMeshError = (mesh) => {
	try {
		parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "a", mesh: mesh }] }));
		return "";
	}
	catch (error) {
		return error.message;
	}
};
checkEqual(readMeshError({ type: "stairs", stepCount: 12, height: 2.4 }), "", "계단을 읽음");
check(readMeshError({ type: "stairs", stepCount: 1e9 }).includes("objects[0].mesh.stepCount"), "단이 너무 많으면 알림");
check(readMeshError({ type: "stairs", stepCount: 2.5 }).includes("stepCount"), "단이 정수가 아니면 알림");
check(readMeshError({ type: "doorway", archSegments: 0 }).includes("archSegments"), "아치 마디가 0 이면 알림");
check(readMeshError({ type: "wedge", height: 0 }).includes("height"), "높이가 0 이면 알림");
checkEqual(readMeshError({ type: "box", height: 0 }), "", "있던 도형은 전처럼 읽음");

finish("mapgeometry");
