//==============================================================================
// 풀 메시 도우미의 시험. (node tests/graphics3d/foliagegeometry.test.mjs)
// - 뿌리가 y 0 이고, 삼각형이 앞뒤 두 벌이며, 노멀이 단위 길이다. 같은 값이면 러스트 판과 바이트까지 같은 꼭짓점을 짓는다. (FNV 해시를 두 시험이 같이 든다)
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { createCrossPlaneArrays, createGrassTuftArrays } from "../../src/graphics3d/foliagegeometry.js";

// 꼭짓점 하나의 실수 수. (MeshBuilder 의 vertexData, 앞이 자리 셋과 노멀 셋)
const VERTEX_FLOAT_COUNT = 15;

//==============================================================================
// 배열의 해시. (32 비트 실수의 바이트, FNV-1a)
//==============================================================================
function readHash(values) {
	const bytes = new Uint8Array(Float32Array.from(values).buffer);
	let hash = 2166136261;
	for (const byte of bytes) {
		hash = Math.imul(hash ^ byte, 16777619);
	}
	return hash >>> 0;
}

const caseList = [
	["tuft", createGrassTuftArrays(), 12 * 7, 12 * 5 * 2],
	["reed", createGrassTuftArrays({ bladeCount: 7, height: 1.2, bladeWidth: 0.05, radius: 0.3, bend: 0.25, segmentCount: 5, rootColor: "#445522", tipColor: "#c8b870", groundNormal: 0.3, seed: 4 }), 7 * 11, 7 * 9 * 2],
	["plane", createCrossPlaneArrays({ width: 0.4, height: 0.5, planeCount: 3, segmentCount: 2, color: "#80a0ff", groundNormal: 0.5 }), 3 * 6, 3 * 4 * 2],
];
for (const [name, arrays, vertexCount, triangleCount] of caseList) {
	const vertices = arrays.vertexData;
	const stride = vertices.length / vertexCount;
	checkEqual(stride, VERTEX_FLOAT_COUNT, name + " 꼭짓점 수");
	checkEqual(arrays.indexData.length / 3, triangleCount, name + " 삼각형 수");
	let lowest = Infinity;
	for (let index = 0; index < vertices.length; index += stride) {
		lowest = Math.min(lowest, vertices[index + 1]);
		check(Math.abs(Math.hypot(vertices[index + 3], vertices[index + 4], vertices[index + 5]) - 1) < 1e-6, name + " 노멀의 길이");
	}
	checkEqual(lowest, 0, name + " 뿌리는 y 0");
	const triangles = new Set();
	for (let index = 0; index < arrays.indexData.length; index += 3) {
		triangles.add(Array.from(arrays.indexData.slice(index, index + 3)).join(","));
	}
	for (let index = 0; index < arrays.indexData.length; index += 3) {
		const [first, second, third] = arrays.indexData.slice(index, index + 3);
		check(triangles.has([first, third, second].join(",")) || triangles.has([third, second, first].join(",")) || triangles.has([second, first, third].join(",")), name + " 뒤집은 짝");
	}
}
const hashList = caseList.map(([, arrays]) => [readHash(arrays.vertexData), readHash(arrays.uvData), readHash(arrays.indexData)]);
if (process.argv.includes("--print")) {
	console.log(JSON.stringify(hashList), JSON.stringify(Array.from(caseList[1][1].vertexData.slice(0, 11))));
}
checkEqual(JSON.stringify(hashList), "[[1892692503,3274072245,3630333517],[3478433464,3102505549,459411741],[3564316533,106318456,268848677]]", "러스트 판과 같은 꼭짓점");
checkEqual(createGrassTuftArrays({ bladeCount: 100000, segmentCount: 99 }).uvData.length / 2, 256 * 17, "잎과 마디의 한도");
checkEqual(createCrossPlaneArrays({ planeCount: 0, segmentCount: 0 }).uvData.length / 2, 4, "판의 가장 적은 수");
finish("풀 메시 도우미");
