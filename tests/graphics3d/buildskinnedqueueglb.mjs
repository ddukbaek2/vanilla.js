//==============================================================================
// 스킨 모형 그리기 줄 시험의 GLB 짓기. (node tests/graphics3d/buildskinnedqueueglb.mjs)
// - tests/graphics3d/testdata/skinnedqueue.glb 를 쓴다. 러스트 판은 같은 파일을 tests/assets/skinnedqueue.glb 로 둔다. (두 엔진 시험이 같은 바이트를 읽는다)
// - 든 것: 스킨 메시(노드 Body, 프리미티브 둘: 재질 Cloth 상자는 관절 0, 재질 Metal 상자는 관절 0 과 1 을 반씩 섞거나 관절 1 만, 모프 타깃 puff 하나, u16 번호, UV 둘),
//   스킨 없는 메시 둘(노드 Badge 는 번호 없이 앞을 보는 네모, 재질 Gray, 노드 BackPlate 는 뒤를 보는 네모, 재질 Metal, u32 번호).
// - 자리와 옮김은 모두 2 의 거듭제곱으로 떨어지는 수라 평행 이동만 하는 자세에서는 GPU 의 스키닝과 CPU 에서 구운 자리가 같다.
// - 그림: Cloth 는 4 x 4 무늬(두 칸에 하나는 알파 0), Gray 는 1 x 1 의 sRGB 188.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";

const outputPath = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "testdata/skinnedqueue.glb");

//==============================================================================
// PNG 의 CRC-32.
//==============================================================================
function readCrc32(bytes) {
	let value = 0xffffffff;
	for (const byte of bytes) {
		value ^= byte;
		for (let bitIndex = 0; bitIndex < 8; ++bitIndex) {
			value = (value & 1) !== 0 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
		}
	}
	return (value ^ 0xffffffff) >>> 0;
}

//==============================================================================
// RGBA8 PNG 짓기.
//==============================================================================
function createPng(width, height, pixels) {
	const createChunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
		const chunk = Buffer.alloc(body.length + 8);
		chunk.writeUInt32BE(data.length, 0);
		body.copy(chunk, 4);
		chunk.writeUInt32BE(readCrc32(body), body.length + 4);
		return chunk;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	const rowList = [];
	for (let row = 0; row < height; ++row) {
		rowList.push(Buffer.from([0]), Buffer.from(pixels.slice(row * width * 4, (row + 1) * width * 4)));
	}
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), createChunk("IHDR", header), createChunk("IDAT", zlib.deflateSync(Buffer.concat(rowList), { level: 9 })), createChunk("IEND", Buffer.alloc(0))]);
}

//==============================================================================
// 상자의 꼭짓점 배열. (면마다 꼭짓점 넷, UV 는 면마다 0 ~ 1, 2 번 UV 는 면마다 가로로 여섯 칸 가운데 하나)
//==============================================================================
function createBox(center, half) {
	const faceList = [[[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
	const box = { positions: [], normals: [], uvs: [], secondUvs: [], indices: [] };
	faceList.forEach(([normal, right, up], faceIndex) => {
		const first = box.positions.length / 3;
		for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
			for (let axis = 0; axis < 3; ++axis) {
				box.positions.push(center[axis] + half[axis] * (normal[axis] + right[axis] * (u * 2 - 1) + up[axis] * (v * 2 - 1)));
			}
			box.normals.push(...normal);
			box.uvs.push(u, 1 - v);
			box.secondUvs.push((faceIndex + u) / 8, v);
		}
		box.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
	});
	return box;
}

const binaryList = [];
let binaryLength = 0;
const json = { asset: { version: "2.0", generator: "vanilla.js tests/graphics3d/buildskinnedqueueglb.mjs" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], accessors: [], bufferViews: [], buffers: [] };

//==============================================================================
// 버퍼 뷰와 접근자 담기.
//==============================================================================
function pushView(bytes) {
	const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
	bytes.copy(padded);
	json.bufferViews.push({ buffer: 0, byteOffset: binaryLength, byteLength: bytes.length });
	binaryList.push(padded);
	binaryLength += padded.length;
	return json.bufferViews.length - 1;
}
function pushAccessor(array, componentType, type) {
	const componentCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
	const accessor = { bufferView: pushView(Buffer.from(array.buffer, array.byteOffset, array.byteLength)), componentType, count: array.length / componentCount, type };
	if (type === "VEC3") {
		accessor.min = [0, 1, 2].map((axis) => Math.min(...Array.from(array).filter((value, index) => index % 3 === axis)));
		accessor.max = [0, 1, 2].map((axis) => Math.max(...Array.from(array).filter((value, index) => index % 3 === axis)));
	}
	json.accessors.push(accessor);
	return json.accessors.length - 1;
}

// 그림과 재질.
const clothPixels = [];
for (let row = 0; row < 4; ++row) {
	for (let column = 0; column < 4; ++column) {
		clothPixels.push(...((row + column) % 2 === 0 ? [240, 200, 150, 255] : [120, 160, 220, 0]));
	}
}
for (const png of [createPng(4, 4, clothPixels), createPng(1, 1, [188, 188, 188, 255])]) {
	json.images.push({ bufferView: pushView(png), mimeType: "image/png" });
	json.textures.push({ source: json.images.length - 1 });
}
json.materials.push(
	{ name: "Cloth", pbrMetallicRoughness: { baseColorFactor: [1, 0.75, 0.75, 1], metallicFactor: 0, roughnessFactor: 0.75, baseColorTexture: { index: 0 } } },
	{ name: "Metal", pbrMetallicRoughness: { baseColorFactor: [0.5, 0.625, 0.75, 1], metallicFactor: 0.75, roughnessFactor: 0.375 } },
	{ name: "Gray", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1, baseColorTexture: { index: 1 } } },
);

// 스킨 메시. (관절 0 은 원점, 관절 1 은 (0, 1, 0))
const cloth = createBox([-0.5, 0.5, 0], [0.375, 0.5, 0.375]);
const metal = createBox([0.5, 0.75, 0], [0.25, 0.75, 0.25]);
const pushPrimitive = (box, material, readJointWeight, puffScale) => {
	const vertexCount = box.positions.length / 3;
	const joints = new Uint8Array(vertexCount * 4);
	const weights = new Float32Array(vertexCount * 4);
	const positionDeltas = new Float32Array(vertexCount * 3);
	const normalDeltas = new Float32Array(vertexCount * 3);
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		const secondWeight = readJointWeight(box.positions[vertexIndex * 3 + 1]);
		joints.set([0, 1, 0, 0], vertexIndex * 4);
		weights.set([1 - secondWeight, secondWeight, 0, 0], vertexIndex * 4);
		for (let axis = 0; axis < 3; ++axis) {
			positionDeltas[vertexIndex * 3 + axis] = box.normals[vertexIndex * 3 + axis] * puffScale;
		}
	}
	return {
		attributes: { POSITION: pushAccessor(new Float32Array(box.positions), 5126, "VEC3"), NORMAL: pushAccessor(new Float32Array(box.normals), 5126, "VEC3"), TEXCOORD_0: pushAccessor(new Float32Array(box.uvs), 5126, "VEC2"), TEXCOORD_1: pushAccessor(new Float32Array(box.secondUvs), 5126, "VEC2"), JOINTS_0: pushAccessor(joints, 5121, "VEC4"), WEIGHTS_0: pushAccessor(weights, 5126, "VEC4") },
		indices: pushAccessor(new Uint16Array(box.indices), 5123, "SCALAR"),
		material,
		targets: [{ POSITION: pushAccessor(positionDeltas, 5126, "VEC3"), NORMAL: pushAccessor(normalDeltas, 5126, "VEC3") }],
	};
};
json.meshes.push({ name: "BodyMesh", primitives: [pushPrimitive(cloth, 0, () => 0, 0.125), pushPrimitive(metal, 1, (y) => y > 1 ? 1 : 0.5, 0)], weights: [0], extras: { targetNames: ["puff"] } });

// 스킨 없는 메시 둘.
const platePositions = [-0.25, -0.25, 0, 0.25, -0.25, 0, 0.25, 0.25, 0, -0.25, -0.25, 0, 0.25, 0.25, 0, -0.25, 0.25, 0];
const plateUvs = [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0];
json.meshes.push({ name: "BadgeMesh", primitives: [{ attributes: { POSITION: pushAccessor(new Float32Array(platePositions), 5126, "VEC3"), NORMAL: pushAccessor(new Float32Array(Array.from({ length: 6 }, () => [0, 0, 1]).flat()), 5126, "VEC3"), TEXCOORD_0: pushAccessor(new Float32Array(plateUvs), 5126, "VEC2") }, material: 2 }] });
json.meshes.push({ name: "BackPlateMesh", primitives: [{ attributes: { POSITION: pushAccessor(new Float32Array([-0.25, -0.25, 0, 0.25, -0.25, 0, 0.25, 0.25, 0, -0.25, 0.25, 0]), 5126, "VEC3"), NORMAL: pushAccessor(new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), 5126, "VEC3") }, indices: pushAccessor(new Uint32Array([0, 2, 1, 0, 3, 2]), 5125, "SCALAR"), material: 1 }] });
const inverseBindMatrices = new Float32Array(32);
for (const offset of [0, 16]) {
	for (const index of [0, 5, 10, 15]) {
		inverseBindMatrices[offset + index] = 1;
	}
}
inverseBindMatrices[16 + 13] = -1;
json.skins.push({ joints: [2, 3], inverseBindMatrices: pushAccessor(inverseBindMatrices, 5126, "MAT4") });
json.nodes.push(
	{ name: "Root", children: [1, 2, 4, 5] },
	{ name: "Body", mesh: 0, skin: 0 },
	{ name: "JointA", children: [3] },
	{ name: "JointB", translation: [0, 1, 0] },
	{ name: "Badge", mesh: 1, translation: [-0.5, 1.5, 0.25] },
	{ name: "BackPlate", mesh: 2, translation: [0, 0.5, 0.5] },
);
json.buffers.push({ byteLength: binaryLength });

let jsonBytes = Buffer.from(JSON.stringify(json), "utf8");
jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc((4 - jsonBytes.length % 4) % 4, 0x20)]);
const header = Buffer.alloc(20);
[0x46546c67, 2, 28 + jsonBytes.length + binaryLength, jsonBytes.length, 0x4e4f534a].forEach((value, index) => header.writeUInt32LE(value, index * 4));
const binaryHeader = Buffer.alloc(8);
binaryHeader.writeUInt32LE(binaryLength, 0);
binaryHeader.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(outputPath, Buffer.concat([header, jsonBytes, binaryHeader, ...binaryList]));
console.log(outputPath + " " + fs.statSync(outputPath).size + " 바이트");
