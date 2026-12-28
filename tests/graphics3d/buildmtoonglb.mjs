//==============================================================================
// MToon 시험의 GLB 짓기. (glbmtoon.test.mjs 와 glbmtoonchrome.test.mjs 가 같이 쓴다, 바깥 모형을 받지 않는다)
// - 판마다 프리미티브 하나다. 판은 XY 평면의 네모이고 노멀은 준 값을 그대로 담는다. (화면에서는 늘 정면이고 빛만 달라진다)
// - 그림은 여기서 지은 PNG 로 담는다.
//==============================================================================
import zlib from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

//==============================================================================
// PNG 의 CRC-32.
//==============================================================================
function readChecksum(bytes) {
	let checksum = 0xffffffff;
	for (const byte of bytes) {
		checksum ^= byte;
		for (let bitIndex = 0; bitIndex < 8; ++bitIndex) {
			checksum = (checksum & 1) !== 0 ? (checksum >>> 1) ^ 0xedb88320 : checksum >>> 1;
		}
	}
	return (checksum ^ 0xffffffff) >>> 0;
}

//==============================================================================
// PNG 덩어리 하나.
//==============================================================================
function createPngChunk(type, data) {
	const typedData = Buffer.concat([Buffer.from(type, "latin1"), data]);
	const chunk = Buffer.alloc(typedData.length + 8);
	chunk.writeUInt32BE(data.length, 0);
	typedData.copy(chunk, 4);
	chunk.writeUInt32BE(readChecksum(typedData), typedData.length + 4);
	return chunk;
}

//==============================================================================
// RGBA 화소를 PNG 로.
//==============================================================================
export function createPng(width, height, pixels) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	const rows = Buffer.alloc((width * 4 + 1) * height);
	for (let row = 0; row < height; ++row) {
		rows.set(pixels.slice(row * width * 4, (row + 1) * width * 4), row * (width * 4 + 1) + 1);
	}
	return Buffer.concat([PNG_SIGNATURE, createPngChunk("IHDR", header), createPngChunk("IDAT", zlib.deflateSync(rows)), createPngChunk("IEND", Buffer.alloc(0))]);
}

//==============================================================================
// GLB 짓기. ({ plates, materials, images, textures, samplers, extensions, extensionsUsed, isSkinned, node, isSplit })
// - plates 의 원소는 { center: [x, y], size, normal, material, color, isBox } 다. color 를 주면 네 점에 같은 COLOR_0 을 담는다. isBox 면 그 크기의 정육면체다. (바깥선은 닫힌 모양이라야 보인다)
// - images 의 원소는 { width, height, pixels } 다.
//   정육면체에 morph 를 주면 위쪽 점을 그만큼 옮기고 모든 점의 노멀을 +Z 로 더하는 모프 타깃 "raise" 를 담는다.
// - isSkinned 면 위치를 100 배로 담고 0.01 배의 본 root 에 묶는다. 정육면체의 위쪽 점은 그 자식 본 bend 에 묶는다.
// - node 는 메시 노드에 덮을 칸이다. (translation, rotation, scale)
// - isSplit 면 판마다 메시와 노드를 따로 두고 장면에는 거꾸로 늘어놓는다. (노드 번호 차례와 장면 나무의 차례가 다른 GLB, 스킨은 없다)
//==============================================================================
export function createMtoonGlb(source) {
	const pieceList = [];
	const accessors = [];
	const bufferViews = [];
	let byteLength = 0;
	const addBytes = (bytes) => {
		bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length });
		pieceList.push({ offset: byteLength, bytes: bytes });
		byteLength += Math.ceil(bytes.length / 4) * 4;
		return bufferViews.length - 1;
	};
	const addAccessor = (typedArray, componentType, type, size) => {
		const bufferView = addBytes(new Uint8Array(typedArray.buffer));
		accessors.push({ bufferView: bufferView, componentType: componentType, count: typedArray.length / size, type: type });
		return accessors.length - 1;
	};
	const positionScale = source.isSkinned === true ? 100 : 1;
	const primitives = source.plates.map((plate) => {
		const half = plate.size / 2;
		const corners = [[-half, -half], [half, -half], [half, half], [-half, half]];
		if (plate.isBox === true) {
			// 면마다 (오른쪽, 위) 축을 돌려 앞을 보는 네모 여섯을 놓는다.
			const faceList = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[1, 0, 0], [0, 0, 1], [0, -1, 0]]];
			const center = [plate.center[0], plate.center[1], 0];
			const positions = faceList.flatMap(([right, up, normal]) => corners.flatMap(([x, y]) => [0, 1, 2].map((axis) => (center[axis] + right[axis] * x + up[axis] * y + normal[axis] * half) * positionScale)));
			const vertexCount = positions.length / 3;
			const isUpperList = Array.from({ length: vertexCount }, (value, index) => positions[index * 3 + 1] > center[1] * positionScale);
			const boxAttributes = {
				POSITION: addAccessor(new Float32Array(positions), 5126, "VEC3", 3),
				NORMAL: addAccessor(new Float32Array(faceList.flatMap(([right, up, normal]) => corners.flatMap(() => normal))), 5126, "VEC3", 3),
				TEXCOORD_0: addAccessor(new Float32Array(faceList.flatMap(() => [0, 1, 1, 1, 1, 0, 0, 0])), 5126, "VEC2", 2),
			};
			if (plate.color !== undefined) {
				boxAttributes.COLOR_0 = addAccessor(new Float32Array(isUpperList.flatMap(() => plate.color)), 5126, "VEC4", 4);
			}
			if (source.isSkinned === true) {
				boxAttributes.JOINTS_0 = addAccessor(new Uint8Array(isUpperList.flatMap((isUpper) => [isUpper ? 1 : 0, 0, 0, 0])), 5121, "VEC4", 4);
				boxAttributes.WEIGHTS_0 = addAccessor(new Float32Array(isUpperList.flatMap(() => [1, 0, 0, 0])), 5126, "VEC4", 4);
			}
			const boxIndices = faceList.flatMap((face, faceIndex) => [0, 1, 2, 0, 2, 3].map((index) => faceIndex * 4 + index));
			const box = { attributes: boxAttributes, indices: addAccessor(new Uint16Array(boxIndices), 5123, "SCALAR", 1), material: plate.material };
			if (plate.morph !== undefined) {
				box.targets = [{
					POSITION: addAccessor(new Float32Array(isUpperList.flatMap((isUpper) => plate.morph.map((value) => (isUpper ? value * positionScale : 0)))), 5126, "VEC3", 3),
					NORMAL: addAccessor(new Float32Array(isUpperList.flatMap(() => [0, 0, 1])), 5126, "VEC3", 3),
				}];
			}
			return box;
		}
		const attributes = {
			POSITION: addAccessor(new Float32Array(corners.flatMap(([x, y]) => [(plate.center[0] + x) * positionScale, (plate.center[1] + y) * positionScale, 0])), 5126, "VEC3", 3),
			NORMAL: addAccessor(new Float32Array(corners.flatMap(() => plate.normal ?? [0, 0, 1])), 5126, "VEC3", 3),
			TEXCOORD_0: addAccessor(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 5126, "VEC2", 2),
		};
		if (plate.color !== undefined) {
			attributes.COLOR_0 = addAccessor(new Float32Array(corners.flatMap(() => plate.color)), 5126, "VEC4", 4);
		}
		if (source.isSkinned === true) {
			attributes.JOINTS_0 = addAccessor(new Uint8Array(16), 5121, "VEC4", 4);
			attributes.WEIGHTS_0 = addAccessor(new Float32Array(corners.flatMap(() => [1, 0, 0, 0])), 5126, "VEC4", 4);
		}
		return { attributes: attributes, indices: addAccessor(new Uint16Array([0, 1, 2, 0, 2, 3]), 5123, "SCALAR", 1), material: plate.material };
	});
	const json = {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: "plates", mesh: 0, ...source.node }],
		meshes: [{ primitives: primitives, extras: { targetNames: ["raise"] } }],
		materials: source.materials,
	};
	if (source.isSplit === true) {
		json.meshes = primitives.map((primitive) => ({ primitives: [primitive], extras: { targetNames: ["raise"] } }));
		json.nodes = primitives.map((primitive, index) => ({ name: `plate${index}`, mesh: index, ...source.node }));
		json.scenes[0].nodes = primitives.map((primitive, index) => primitives.length - 1 - index);
	}
	if (source.isSkinned === true) {
		json.nodes[0].skin = 0;
		json.nodes.push({ name: "root", scale: [0.01, 0.01, 0.01], children: [2] }, { name: "bend" });
		json.scenes[0].nodes.push(1);
		const identityValues = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
		json.skins = [{ joints: [1, 2], inverseBindMatrices: addAccessor(new Float32Array([...identityValues, ...identityValues]), 5126, "MAT4", 16) }];
	}
	if (source.images !== undefined) {
		json.images = source.images.map((image) => ({ mimeType: "image/png", bufferView: addBytes(createPng(image.width, image.height, image.pixels)) }));
		json.textures = source.textures ?? source.images.map((image, imageIndex) => ({ source: imageIndex }));
	}
	for (const name of ["samplers", "extensions", "extensionsUsed"]) {
		if (source[name] !== undefined) {
			json[name] = source[name];
		}
	}
	json.accessors = accessors;
	json.bufferViews = bufferViews;
	json.buffers = [{ byteLength: byteLength }];
	const jsonText = JSON.stringify(json);
	const jsonBytes = Buffer.from(jsonText + " ".repeat((4 - Buffer.byteLength(jsonText) % 4) % 4));
	const bytes = Buffer.alloc(12 + 8 + jsonBytes.length + 8 + byteLength);
	bytes.writeUInt32LE(0x46546c67, 0);
	bytes.writeUInt32LE(2, 4);
	bytes.writeUInt32LE(bytes.length, 8);
	bytes.writeUInt32LE(jsonBytes.length, 12);
	bytes.writeUInt32LE(0x4e4f534a, 16);
	jsonBytes.copy(bytes, 20);
	bytes.writeUInt32LE(byteLength, 20 + jsonBytes.length);
	bytes.writeUInt32LE(0x004e4942, 24 + jsonBytes.length);
	for (const piece of pieceList) {
		bytes.set(piece.bytes, 28 + jsonBytes.length + piece.offset);
	}
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
}

//==============================================================================
// VRMC_materials_mtoon 을 단 재질.
//==============================================================================
export function createMtoonMaterial(extension, material = {}) {
	return { ...material, extensions: { ...material.extensions, VRMC_materials_mtoon: { specVersion: "1.0", ...extension } } };
}
